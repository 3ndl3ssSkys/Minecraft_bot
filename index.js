'use strict'

/**
 * index.js — the "brain" and nervous system of the bot.
 *
 *   ┌────────────┐  state JSON   ┌──────────────┐  {thought, emotion, action}  ┌───────────────┐
 *   │ Perception │ ────────────▶ │  Ollama LLM  │ ───────────────────────────▶ │ActionExecutor │
 *   └────────────┘               └──────────────┘                              └───────────────┘
 *         ▲                        ▲          ▲                                       │
 *         │                        │          │ replies / reactions / small talk      │ result
 *     Mineflayer ◀── ChatManager ◀─┘   ChatResponder · EventReactor · SmallTalk       ▼
 *                                                                                  Memory
 *
 * The Brain loop is strictly sequential: perceive → ask the LLM → run ONE action
 * → wait for it to finish or fail → record the result → repeat. A minimum
 * interval between LLM calls keeps Ollama from being spammed, and all LLM
 * requests (decisions, chat replies, reactions) share one priority queue so
 * only one request is ever in flight.
 *
 * Usage:  node index.js [path/to/config.json]
 */

const fs = require('fs')
const path = require('path')
const readline = require('readline')
const libfixes = require('./libfixes')
libfixes.install() // before mineflayer: what its item and block data get wrong on new versions
const mineflayer = require('mineflayer')
const mc = require('minecraft-protocol')
const minecraftData = require('minecraft-data')
const { pathfinder, Movements } = require('mineflayer-pathfinder')
const { ActionExecutor, ACTIONS, describeToolList, performGesture, inventorySummary, durabilityLeft, returnGrid, SHORT: SHORT_DESCRIPTIONS } = require('./actions')
const { EmotionEngine, LABEL_TO_CORE } = require('./emotions')
const { SocialModel, WEAPON, PROMISE_KINDS } = require('./social')
const { Learning, COMBAT_STYLES } = require('./learning')
const { ParkourSkill } = require('./parkour')
const { LongTermMemory } = require('./memory')
const { Autopilot } = require('./basics')
const { RecipeBook } = require('./recipes')
const { nextAcquireStep, foodTarget, bedTarget, newJob, obtainMove, obtainResult, upFirst } = require('./acquire')
const F3_FACT = 'f3 coordinates debug screen' // knownFacts key (knowledge.js)
// Actions that leave the eyes free while it stands (a glance around, a look at whoever speaks), and those that never do.
// Actions that are already about the danger (or that it can't break off): no second look needed.
const BUSY_WITH_DANGER = new Set(['hide', 'stayHidden', 'comeOut', 'attackTarget', 'retreat', 'eatFood', 'respawn', 'pillarUp', 'shelter', 'climbOut', 'fightDragon', 'enterPortal', 'enterEndPortal', 'sleep'])
const ASKED_TO_STAY = /\b(wait|stay|stop|hold on|don'?t move|stand still|afk)\b/i
const HEAD_FREE = new Set(['goBackTo', 'recall', 'wait', 'followPlayer', 'moveToPlayer', 'moveToBlock', 'explore', 'smeltItem', 'guidePlayer', 'collectDrops'])
const EYES_BUSY = new Set(['hide', 'comeOut', 'attackTarget', 'retreat', 'parkour', 'fish', 'build', 'placeBlock', 'buildCircuit', 'fightDragon', 'rideTo', 'pillarUp', 'bridge'])
const SPEAR_FACT = 'spear tricks reach swap lunge swap mounted charge' // knownFacts key: someone explained what a spear is good for
const { judgeDrop } = require('./pickup')
const { Vec3 } = require('vec3')
const commonsense = require('./commonsense')
const { Places, kindFor: placesKind, USABLE, sightKind, MERGE: SIGHT_MERGE } = require('./places')
const { NOTABLE } = require('./landmarks')
const { openSky } = require('./trail')
const recall = require('./recall')
const modes = require('./modes')
const slang = require('./slang')
const { Together } = require('./together')
const habits = require('./habits')
const { Etiquette, ruleFromText } = require('./etiquette')
const mechanics = require('./mechanics')
const { Network } = require('./network')
const { Voice, SHOW_ME } = require('./voice')
const { VoiceChat } = require('./svc')
const { Research } = require('./research')
const { BotViewer } = require('./viewer')
const { installHumanInput } = require('./look')
const { installMotion, adjustLook } = require('./motion')
const { installNaturalStop, installSmoothPaths, installBodies, installDoors, installKeys, installClicks } = require('./natural')
const { installSwimming, attachMoves: attachWaterMoves } = require('./swim')
const { installHands } = require('./hands')
const { installVanillaClient } = require('./vanilla')
const { installPose } = require('./pose')
const { installClimbing } = require('./climb')
const { installDoorways, attachDoors } = require('./doors')
const { installSteps, attachSteps } = require('./steps')
const mining = require('./mining')
const understand = require('./understand')
const { materialRank, normalizeName } = require('./util')
const { TaskManager, KINDS: TASK_KINDS, EFFORTS, RISKS } = require('./tasks')
const combat = require('./combat')
const knowledge = require('./knowledge')
const building = require('./building')
const { Intelligence, LEVELS: IQ_LEVELS, LABELS: IQ_LABELS, levelName } = require('./intelligence')
const { Senses } = require('./senses')
const { ContainerIntel, signText } = require('./containers')
const { Reflexes, avoidHazards } = require('./reflexes')
const { Goals, STATUSES: GOAL_STATUSES } = require('./goals')
const logfile = require('./logfile')

// ===========================================================================
// Logging
// ===========================================================================

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 }
const COLORS = { debug: '\x1b[90m', info: '\x1b[36m', warn: '\x1b[33m', error: '\x1b[31m', mind: '\x1b[35m', chat: '\x1b[32m' }
const RESET = '\x1b[0m'

function createLogger (level = 'info') {
  const threshold = LEVELS[process.env.BOT_DEBUG || process.argv.includes('--debug') ? 'debug' : level] ?? LEVELS.info
  const write = (tag, color, msg) => {
    const ts = new Date().toTimeString().slice(0, 8)
    const out = `${COLORS[color] || ''}[${ts}] ${tag.padEnd(5)}${RESET} ${msg}`
    if (tag === 'ERROR' || tag === 'WARN') console.error(out)
    else console.log(out)
  }
  return {
    debug: (m) => threshold <= LEVELS.debug && write('DEBUG', 'debug', m),
    info: (m) => threshold <= LEVELS.info && write('INFO', 'info', m),
    warn: (m) => threshold <= LEVELS.warn && write('WARN', 'warn', m),
    error: (m) => write('ERROR', 'error', m),
    mind: (m) => threshold <= LEVELS.info && write('MIND', 'mind', m),
    chat: (m) => threshold <= LEVELS.info && write('CHAT', 'chat', m)
  }
}

// ===========================================================================
// Configuration
// ===========================================================================

/** Every option has a default here; config.json only needs what you change. */
const DEFAULT_CONFIG = {
  server: {
    host: 'localhost',
    port: 25565,
    username: 'Wanderer', // a player name, or a Microsoft account email to sign in with a real Java account
    // 'auto' = sign in with Microsoft when username is an email, otherwise play as an offline account
    // (and drop to offline if the Microsoft sign-in fails). Or force 'offline' / 'microsoft'.
    auth: 'auto',
    offlineName: '', // the name to use offline when username is an email (default: the part before the @)
    version: false, // false = auto-detect, or e.g. "26.1"
    // If the server is newer than Mineflayer supports (e.g. 26.3), connect as the newest supported
    // version instead. The server then needs ViaBackwards, or the bot must go through ViaProxy.
    viaFallback: true,
    password: '', // for server login plugins (AuthMe & co.): "/register" and "/login" are answered automatically
    loginCommand: '/login {password}', // how to log in on that server
    registerCommand: '/register {password} {password}',
    realm: '', // join a Realm by name instead of host/port (needs auth "microsoft" and an invite)
    resourcePack: 'accept', // 'accept' | 'decline' server resource packs
    chatPatterns: [], // extra regexes (named groups "user" and "msg") for plugin chat formats
    authFolder: 'data/auth', // cached Microsoft sign-in tokens
    platform: 'java', // 'bedrock' when joining through ViaProxy → Geyser: disables what ViaBedrock can't translate yet
    // Backup route: the name of a "servers" profile (e.g. Bedrock through ViaProxy) to switch to when this
    // login is refused because of the account (online-mode rejection, failed Java sign-in, or you logging
    // in with the same account). Empty = off. It never switches back on its own: restart the bot for that.
    fallback: '',
    reconnect: true,
    reconnectDelayMs: 10000,
    maxReconnectDelayMs: 120000
  },
  llm: {
    // 'ollama'; 'openai' for any OpenAI-compatible API (LM Studio, llama.cpp server, vLLM, or hosted ones: Groq,
    // Cerebras, OpenRouter, OpenAI...): then url is the full .../v1/chat/completions address and apiKey (or env
    // LLM_API_KEY) the key; or 'anthropic' for the Claude API (model e.g. claude-haiku-5-5): the key comes from the
    // ANTHROPIC_API_KEY variable, url is not used, and chat and decisions run side by side.
    provider: 'ollama',
    url: 'http://localhost:11434/api/chat',
    apiKey: '',
    model: 'qwen2.5:7b',
    // Optional small model for chat replies, reactions and small talk. It gets its own lane, so a
    // reply never waits behind a slow decision, and the big model's prompt cache stays warm.
    fastModel: '',
    // The fast lane can use another provider: e.g. decisions on your GPU, chat replies from a hosted API.
    // Empty = same as above.
    fastProvider: '',
    fastUrl: '',
    fastApiKey: '',
    fastNumCtx: 4096, // context for the chat model (its prompts are short; less memory, so both models fit on a 6 GB card)
    think: null, // thinking models (Qwen3 and the like, Claude): false = answer straight away (much faster); null = model default
    effort: '', // Claude API only: low | medium | high | xhigh | max ('' = the model's own default). low is the quickest and cheapest
    spendLimitUsd: 0, // Claude API only: stop asking the model once the estimated total reaches this many dollars (0 = no limit)
    maxTokens: 400, // cap on each answer (a decision is ~150 tokens); stops rambling from eating seconds
    // Shorter decision prompt (same rules and tools, tersely): ~1.4k instead of ~3.4k tokens. A small GPU reads
    // every token of it before each decision. 'auto' = on for local models of 8B or smaller.
    compactPrompt: 'auto',
    trained: false, // true for a model fine-tuned on the bot's decisions (TRAINING.md): a ~400-token system prompt instead of ~2,600
    // Enforce the decision JSON with a schema? Off: Ollama sorts schema keys alphabetically, which made the
    // model write action.args before action.name (always {}) and the action before its thought. Plain JSON mode
    // keeps the order from the prompt's example.
    decisionSchema: false,
    temperature: 0.7,
    numCtx: 6144, // the context the model holds (a decision needs ~4.5k); every 1k costs video memory
    keepAlive: '24h', // keep the model loaded: reloading it costs seconds
    timeoutMs: 90000,
    maxRetries: 2,
    preemptForChat: true, // single model only: a chat reply cancels a running decision (it restarts after the reply)
    useJsonSchema: true // structured outputs (Ollama >= 0.5 / json_schema); false = plain JSON mode
  },
  // Named server profiles: `node index.js --server friend1` merges servers.friend1 into "server".
  servers: {},
  personality: 'friendly', // preset name from ./personalities, or an inline object
  // How good a player it is: beginning | simple | mediocre | complicated | advanced | elite | master | impossible
  intelligence: {
    level: 'mediocre',
    learn: true, // improve with experience (beginners improve a lot, masters barely)
    learnRate: 1, // multiplier on experience gained
    maxLearnedLevels: null, // override how many levels it can grow through learning
    allowXray: false // impossible only: use block data in loaded chunks to find ores/chests through walls (counts as cheating on most servers)
  },
  // How it thinks and what it cares about, on top of personality.
  mind: {
    thinkLike: '', // e.g. "a careful speedrunner", "a medieval knight", "a cheerful farmer"
    playstyle: 'balanced', // balanced | survivalist | builder | explorer | fighter | helper | trader | miner
    priorities: { survival: 1, social: 1, building: 1, exploring: 1, combat: 1, gathering: 1 }, // 0 = ignore, 2 = very important
    riskTolerance: 0.5, // 0 = very careful, 1 = reckless
    curiosity: 0.5, // how eager it is to investigate odd things and explore
    instructions: [], // standing instructions, e.g. "never go into the Nether without fire resistance"
    // One life: it plays so that it never dies (careful where it matters, still a capable fighter), at any level.
    // 'auto' = on in hardcore worlds; 'on' / 'off'. A death ends the run; what it was and how long it lasted is kept.
    hardcore: 'auto',
    understanding: true, // reads its surroundings and the game's rules all the time while it acts (understand.js)
    takeChances: true, // takes what it passes on the way when it is worth a few steps (ore showing in a wall)
    decisionTemperature: null // override llm.temperature for decisions
  },
  // What it can perceive.
  senses: {
    realisticSight: true, // only see what's in line of sight (invisibility works); off = see everything nearby
    hearing: true, // notice sounds: mobs, footsteps, chests, doors, mining, combat
    fieldOfView: true, // it sees what's on its screen; behind its back it has to hear it, bump into it or have just seen it
    particles: true, // notice particles close by in front of it
    particleRange: 10,
    suspicionThreshold: 1.0, // how much unexplained noise before it investigates
    investigate: true
  },
  // What it works toward (goals.js): overarching goal → long-term goals → current goal → steps.
  // Leave any of them empty and it makes its own up (if selfDirected). Owners can change them in game (!goal).
  goals: {
    overarching: '', // the point of it all, e.g. "become the best builder on the server"
    longTerm: [], // big goals that serve it, e.g. ["build a castle on the hill", "get full diamond armor"]
    current: '', // what to start with, e.g. "gather 64 cobblestone"
    selfDirected: true, // make up its own goals and steps where none are set, and change them as it goes
    keepSetGoals: true, // goals from config/owners stay until done or changed by an owner; urgent things become detours
    plan: true, // step back now and then (low-priority LLM call) and revise the whole plan
    replanMinutes: 10 // how often it reviews the plan anyway (0 = only when a goal finishes or gets stuck)
  },
  // The fast layer (reflexes.js): runs every game tick, never waits for the LLM.
  reflexes: {
    enabled: true,
    falls: true, // predict landings and clutch (water bucket, blocks, pearls, elytra, boats... by skill level)
    hazards: true, // lava, fire, drowning, suffocation, lit TNT
    hitReactions: true, // flinch and look toward a hit; weapon out when it's a real attack
    reactionMs: null, // fixed reaction time; null = from skill (≈410 ms beginner → ≈180 ms master; ≈70 ms impossible)
    learnSaves: true, // figure out new saves from bad falls and from what players say
    truce: true // a player can talk it out of a fight ("sorry", "stop", "truce"), depending on how it feels about them
  },
  chat: {
    mode: 'both', // 'silent' | 'respond' | 'unprompted' | 'both'
    respondTo: 'mentions', // 'mentions' | 'everyone' | 'whitelist'
    whitelist: [],
    ignore: [],
    unaddressedReplyChance: 0.15, // respondTo=everyone: chance to chime in on chatter not aimed at us
    conversationWindowSec: 45, // after we talk to someone, their follow-ups count as addressed
    replyDelayMs: [1000, 2500], // human "reading" delay; also batches rapid messages
    pace: true, // answer small talk and quick questions at once, and take a moment (and the bigger model) for real questions
    urgent: true, // "stop!", "behind you!", "run", "help im dying", "come here now": acts within a reaction time, then answers
    typingCharsPerSecond: 9, // simulated typing speed; 0 = instant
    publicChat: 'auto', // talk in public chat? auto = not on public networks (it talks to its owner privately or by voice there) | true | false
    stopToType: true, // stand still while typing, like a player with the chat box open
    danger: {
      maxChars: 24, // in a fight / low health, replies are cut to a few words
      postponeChance: 0.6 // ...or put off until it's safe ("sorry, was fighting")
    },
    maxMessageLength: 200,
    minSecondsBetweenMessages: 3,
    maxMessagesPerMinute: 8,
    reactionsInRespondMode: false, // allow event reactions while in 'respond' mode
    lookAtSpeaker: true,
    goalChangeInterrupts: true, // a player's accepted request interrupts the current action
    whisperReplies: true, // answer whispers with whispers
    unprompted: {
      intervalSeconds: 90,
      chance: 0.35,
      minSilenceSeconds: 60,
      requirePlayersOnline: true,
      requirePlayersNearby: false
    }
  },
  reactions: {
    enabled: true,
    gestures: true,
    globalCooldownSec: 6,
    events: {
      spawn: { enabled: true, chance: 1, cooldownSec: 0, style: 'llm', gesture: 'wave', templates: ['hey everyone!', 'hi all'] },
      playerJoined: { enabled: true, chance: 0.7, cooldownSec: 15, perTarget: true, style: 'template', templates: ['hey {player}!', 'welcome back {player}', 'o/ {player}'], templatesWary: ['oh. {player}.', 'great, {player} is back'] },
      playerLeft: { enabled: true, chance: 0.4, cooldownSec: 30, style: 'template', templates: ['cya {player}', 'bye {player}!'] },
      playerNearby: { enabled: true, chance: 0.6, cooldownSec: 180, perTarget: true, style: 'gesture', gesture: 'wave', templates: ['oh hey {player}'] },
      death: { enabled: true, chance: 1, cooldownSec: 10, style: 'llm', templates: ['noooo', 'ugh. died.'] },
      hurt: { enabled: true, chance: 0.25, cooldownSec: 15, style: 'template', templates: ['ow!', 'hey!', 'ouch'] },
      lowHealth: { enabled: true, chance: 1, cooldownSec: 60, threshold: 8, style: 'llm', templates: ['need to heal up...'] },
      hungry: { enabled: true, chance: 0.6, cooldownSec: 120, threshold: 6, style: 'template', templates: ["i'm starving", 'need food...'] },
      playerDied: { enabled: true, chance: 0.8, cooldownSec: 20, style: 'llm', templates: ['rip {player}', 'F'] },
      killedMob: { enabled: true, chance: 0.3, cooldownSec: 30, style: 'template', templates: ['take that {mob}', 'one {mob} less'] },
      hostileNearby: { enabled: true, chance: 0.4, cooldownSec: 90, style: 'template', templates: ['uh oh, {mob}', 'is that a {mob}?'] },
      toolBroke: { enabled: true, chance: 0.7, cooldownSec: 30, style: 'template', templates: ['aw my {item} broke'] },
      nightfall: { enabled: true, chance: 0.6, cooldownSec: 600, style: 'llm', templates: ["it's getting dark..."] },
      daybreak: { enabled: true, chance: 0.4, cooldownSec: 600, style: 'template', templates: ['morning!'] },
      rainStart: { enabled: true, chance: 0.3, cooldownSec: 600, style: 'template', templates: ['ugh, rain'] },
      levelUp: { enabled: true, chance: 0.5, cooldownSec: 60, style: 'template', templates: ['level {level}!'] },
      itemPickup: { enabled: false, chance: 0.1, cooldownSec: 120, style: 'template', templates: ['ooh, {item}'] },
      attackedByPlayer: { enabled: true, chance: 0.8, cooldownSec: 12, perTarget: true, style: 'llm', templates: ['hey! {player} stop', 'dude what', 'why are you hitting me'] },
      killedByPlayer: { enabled: true, chance: 1, cooldownSec: 10, style: 'llm', templates: ['really {player}?', 'wow. thanks {player}'] },
      gift: { enabled: true, chance: 0.9, cooldownSec: 20, perTarget: true, style: 'llm', gesture: 'nod', templates: ['thanks {player}!', 'ty {player}'] },
      promiseKept: { enabled: true, chance: 0.8, cooldownSec: 30, style: 'template', templates: ['appreciate it {player}', 'knew i could count on you {player}'] },
      promiseBroken: { enabled: true, chance: 0.7, cooldownSec: 120, style: 'llm', templates: ['guess {player} forgot...', "{player} you said you'd {promise}"] },
      harmNearby: { enabled: true, chance: 0.6, cooldownSec: 30, perTarget: true, style: 'llm', templates: ['{player} leave the {victim} alone', 'hey, stop that'] },
      crouchGreeting: { enabled: true, chance: 0.9, cooldownSec: 60, perTarget: true, style: 'gesture', gesture: 'crouch', templates: ['o/ {player}'] },
      wonFight: { enabled: true, chance: 0.35, cooldownSec: 90, style: 'llm', templates: ['phew, that was close', 'ok that went better than expected'] },
      lostFight: { enabled: true, chance: 0.5, cooldownSec: 60, style: 'template', templates: ['nope, not today', 'gotta heal'] },
      taskDone: { enabled: true, chance: 1, cooldownSec: 0, style: 'llm', templates: ['there you go {player}', 'done!'] },
      taskPartial: { enabled: true, chance: 1, cooldownSec: 0, style: 'llm', templates: ["that's all i got time for {player}", 'got you some, not all of it'] },
      taskAbandoned: { enabled: true, chance: 1, cooldownSec: 0, style: 'llm', templates: ["sorry {player}, couldn't do it", 'gonna pass on that one after all'] },
      buildDone: { enabled: true, chance: 1, cooldownSec: 0, style: 'llm', templates: ['finally finished my {name}', 'done building!'] },
      clutch: { enabled: true, chance: 0.6, cooldownSec: 60, style: 'template', templates: ['that was close', 'clutch', 'phew', 'not today'] },
      truce: { enabled: true, chance: 1, cooldownSec: 10, perTarget: true, style: 'llm', templates: ['fine. truce', 'ok ok, we good'] }
    }
  },
  behavior: {
    owners: [], // full control over !commands. Their chat requests are still judged, with judgment.ownerLoyalty on top.
    admins: [], // most !commands (owners can add more with !admin add). Their *requests* are judged like anyone's.
    commandPrefix: '!',
    startingGoal: '', // old name for goals.current (still works)
    menuTime: true, // crafting, furnaces, chests and armor take time in the menu, longer for beginners
    craftByHand: true, // click ingredients into the grid one by one and take what the server shows (crafting.js); off = Mineflayer's instant craft first
    // The weapon it has made its own: 'auto' (what its personality says, e.g. "a spear main"; otherwise none: sword or axe like
    // most players) | sword | axe | mace | trident | spear. Only a spear main makes spears and fights with one first.
    mainWeapon: 'auto',
    sprintJump: true, // experienced players (parkour level 3+) sprint-jump along long straight flat paths, like real players do
    humanKeys: true, // walk paths with WASD like a person: the camera leads, W+A/D curve around corners (look.js)
    // Moving like a person (natural.js, look.js). Each can be turned off on its own if a server dislikes it.
    naturalStops: true, // arriving, it lets go of the keys and slides to a stop instead of halting dead on the block's centre
    straightPaths: true, // across open ground it walks straight lines at any angle instead of block-to-block zigzags
    pushedByOthers: true, // players and creatures push it like they push any player (it doesn't walk through people)
    closeDoors: true, // closes the doors it opened behind it: nearly always at home and in villages, sometimes elsewhere
    crawling: true, // drops into a crawl where there is no room to stand, like a player since 1.14 (a trapdoor closed on it: the 1x1 mining tunnel)
    lively: true, // looks around while walking and shifts about when standing (a step, a crouch, a flick through the hotbar)
    // The game client's own habits (vanilla.js): the end-of-tick and key-state packets, an arm swing on every tick of
    // mining and the pause between blocks, slow walking while eating or blocking, no keys while the inventory is
    // open, no sprint when hungry.
    vanillaClient: true,
    aimedHits: true, // a hit only lands with the crosshair on the target; otherwise the click is a swing at the air
    imprecise: true, // a hand's accuracy: headings drift a few degrees before they're corrected, clicks land near the middle of a face (not on it), the crosshair wanders over a block being dug
    // Swimming (swim.js): 'auto' = by survival level (a Beginner paddles with its head out, everyone else swims:
    // head under, sprint, up for air), 'swim', 'paddle', or 'off' (the pathfinder's plain paddling, no diving).
    swimming: 'auto',
    hotbar: true, // changing what it holds takes a keypress; things in the backpack take opening the inventory (hands.js)
    hotbarHabit: 'auto', // number keys, the wheel, or both: auto picks one for the bot's name and keeps it ('keys' | 'wheel' | 'mixed')
    aimProfile: '', // a recording of your own aim (npm run record, then npm run analyze-motion): the bot turns at your speed and accuracy
    pvpProfile: '', // a measured way of fighting (npm run record, then npm run analyze-pvp): strafing, critical hits and sprint resets like the recorded player
    smoothTurning: true, // turn the head over a few ticks like a person instead of snapping (aiming and fights stay instant)
    nightShelter: true, // at nightfall: bed if it has one, otherwise dig in (skilled, armed players keep playing)
    autopilot: true, // early-game basics (logs, wooden and stone pickaxe) by rules, not by asking the model: fast and reliable
    allowRespawnOnPurpose: true, // it may choose to die to respawn (stuck, trapped, lost) — never on hardcore worlds
    respawnCommand: '', // e.g. "/kill" if the server lets it use that; otherwise it uses lava or a big drop nearby
    protectedPlayers: [], // never attacked, no matter what
    respectPrivateChests: true, // never take from someone else's private chest
    noGrief: true, // don't mine or dig through blocks that are part of other players' builds
    selfDefense: true,
    autoEat: true,
    autoEatBelow: 14,
    fleeHealthBelow: 6,
    interruptOnDamage: true,
    watchWhileBusy: true, // look up from work: a monster it has seen coming is dealt with before it lands a hit
    autoEquipWeapon: true,
    autoCollectDrops: true,
    minToolDurability: 3,
    maxTravelDistance: 128,
    rememberTrail: true, // keep the way it walked, to go back the way it came (trail.js)
    enabledActions: [], // non-empty = whitelist of actions the LLM may use
    disabledActions: [],
    pathfinding: {
      canDig: true,
      allowParkour: true,
      allowSprinting: true,
      allow1by1towers: true,
      openDoors: true, // walk through doors instead of digging around them
      digCost: 4, // breaking blocks costs this many times more in route planning: doors and soft blocks win over bare-hand stone mining
      placeCost: 6, // placing a block on the way costs this many steps: it walks around a ditch rather than bridging it
      entityCost: 4, // a block someone stands in costs this many steps: it walks around people and animals when there is room
      thinkTimeoutMs: 10000,
      baseTimeoutMs: 15000,
      msPerBlock: 1200,
      maxTimeoutMs: 180000
    }
  },
  // How the bot judges requests. There is no obey-chance dial: it decides per request, based on
  // the task (effort, risk, what it is), how much it likes / trusts the person, its mood and its own needs.
  judgment: {
    ownerLoyalty: 0.3, // extra willingness for owners — they're who it plays with most
    randomness: 0.12, // people aren't perfectly predictable
    maxQueuedTasks: 12, // more than this and older "later" promises start slipping
    forgetting: true, // queued tasks can be forgotten (and remembered when brought up)
    requestedFights: true // consider "go kill X" requests at all (still its own call, and pvp.mode applies)
  },
  // Obedience on top of the bot's own judgment (owners/admins set these with !obey).
  // chance = own willingness + (1 - own willingness) × level. 0 = purely its own call, 1 = does whatever it can.
  obedience: {
    levels: { owner: 0.5, admin: 0.3, trusted: 0.15, player: 0 },
    players: {}, // per-player levels, e.g. { "steve": 0.8 }
    whoCanInstruct: 'everyone', // 'everyone' | 'trusted' | 'admins' | 'owners' | 'nobody' — others only get favours
    overrideConscience: false // if true, obedience ≥ 0.9 can make it attack friends or break its own promises
  },
  // Useful little things to do while the LLM is thinking (checking chests, grabbing drops, mining a visible ore, parkour).
  busyWork: { enabled: true },
  // How much the bot likes each player — chemistry, not politeness. Drives favours.
  affinity: {
    initial: 50, // strangers: no strong feelings
    ownerInitial: 75, // owners start as friends
    perMinuteTogether: 0.15 // hanging out nearby without trouble slowly builds a bond
  },
  trust: {
    enabled: true,
    initial: 75, // everyone starts fairly trusted
    hostileBelow: 20,
    waryBelow: 45,
    trustedAbove: 80, // above the starting trust, so it's earned
    recoveryPerHour: 6, // forgiveness over time (scaled by personality.forgiveness)
    hostileMemoryMinutes: 5, // how long an attacker stays "hostile" after an incident
    lowHealthThreshold: 8, // hitting the bot at or below this health counts as extra malicious
    protectRadius: 12, // harm to players/pets/villagers within this range counts against the attacker
    ignoreHostileChance: 0.4, // chance to just ignore chat from someone hostile
    penalties: { weaponHit: 4, fistHit: 1.5, repeatedHits: 8, hitWhileLow: 6, killedMe: 35, harmedPlayerNearby: 4, harmedPet: 6, harmedVillager: 3, harmedAnimal: 0, killedPlayerNearby: 10, brokenPromise: 10 },
    rewards: { gift: 3, keptPromise: 6, helpedFight: 2, apology: 6, crouchGreeting: 0.5 }
  },
  emotions: {
    enabled: true,
    volatility: 1.0, // how strongly events move feelings (0 = stoic, 2 = dramatic)
    decayPerMinute: 0.2, // how fast feelings return to the personality's temperament
    lock: null, // force one emotion label (set with !emotion lock <label>)
    lockIntensity: 6
  },
  // Public server networks (network.js): lobbies, menus, parties, joining its owner.
  network: {
    public: 'auto', // auto (detect a minigame network from the scoreboard, named hotbar items, tab list) | true | false
    acceptInvites: true, // accept party / friend / teleport invites from its owners by itself
    inviteVia: 'auto', // auto (Java: the clickable or named command, menus if that fails; Bedrock: menus) | chat | menu
    pvpGames: true, // in PvP minigames (duels, SkyWars, Bed Wars...) fight the other side by itself once the game is on
    discoverCommands: true // ask the server which commands exist (tab-complete) after joining, like typing "/" and looking
  },
  // Being a decent member of a server (etiquette.js): rules people set, and leaving farms, pens, pets and towns alone.
  etiquette: {
    enabled: true,
    serverType: 'auto', // auto | community | smp | anarchy ("auto": anarchy if the server's name or message of the day says so)
    lawfulness: null // 0 (anarchist) .. 1 (by the book); null = from the personality (default 0.75)
  },
  pvp: {
    mode: 'defensive', // 'never' | 'defensive' (fight players who attack it) | 'always'
    rethinkSeconds: 6, // during a fight with a player, ask the mind every N s whether to keep going (0 = never)
    allowSparring: true, // accept friendly duels when a player asks ("1v1 me")
    sparStopHealth: 6, // a friendly spar outside an arena or minigame stops when either side drops to this (6 = 3 hearts)
    neverAttackOwners: true
  },
  // What kind of player it is here (modes.js, together.js). Choose before it joins: "npm run play" asks, or start it
  // with e.g. "npm start -- --mode manhunt --target EndlessSkys --after 10". In game: !play, !hunt, !duel.
  play: {
    // own: its own life | companion: plays with you | server: helps the group and has its own life | neutral: no
    // sides | rival: competes with you | manhunt: hunts a player after a head start | pvp: duels with a score
    mode: 'own',
    manhunt: {
      role: 'hunter', // hunter: it hunts the target | runner: the target hunts it, and it wins by killing the ender dragon
      target: '', // who it hunts, or who hunts it; several with commas ('' = the first owner)
      team: [], // who is on its side: it won't hit them, and whispers to them where it sees a runner
      headStartMinutes: 10, // counted while they are in the world
      lives: 0, // how often the bot may die before the hunted player wins (0 = as often as it takes)
      timeLimitMinutes: 0 // the hunted player wins by lasting this long after the head start (0 = no limit)
    },
    pvp: {
      opponents: [], // who may duel it in pvp mode ([] = everyone)
      firstTo: 3, // rounds to win
      until: 'low', // low: a round stops at 3 hearts, so nobody drops their things (pvp.sparStopHealth) | death
      countdown: 3,
      kit: '' // on servers with a duels plugin: the kit to pick in its menu ('' = the first one)
    },
    rival: {
      players: [], // who it competes with ([] = the first owner)
      attack: 'ready' // ready: goes for them when it's geared and likes its chances | sight: whenever it sees them | never
    },
    server: {
      base: 'auto', // own: a place of its own | join: with you or the group | auto: its own, unless it is asked to live with someone or build together
      shareChests: true // chests with signs for what others may take or borrow (modes server and companion, or when asked)
    },
    trade: {
      enabled: true, // "5 iron for a diamond?": weigh it, haggle, and swap by hand (barter.js)
      ask: true // offer someone near by a trade when it can't find something it needs
    },
    buildTogether: true // "lets build a tower together": talk the plan over, share the work (joint.js)
  },
  // Long-term memory: what it keeps across sessions (in its save file). Independent of intelligence.learn,
  // which only stops skill growth.
  memory: {
    enabled: true,
    max: 120, // memories kept (the most important and recent survive)
    chatPerPlayer: 40, // lines of chat history saved per player
    consolidate: true // now and then ask the model what from recent events is worth remembering
  },
  // Which bot save to use: data/profiles/<profile>/brain.json. Empty = data/brain.json. Or: node index.js --profile alex
  profile: '',
  learning: {
    enabled: true,
    file: 'data/brain.json', // relationships, combat stats, lessons, danger zones, in-game settings
    epsilon: 0.2, // how often to try a non-best fighting style (exploration)
    reflect: true, // ask the LLM for a lesson after notable experiences
    maxLessons: 25
  },
  commands: {
    // Minimum role per !command. 'admin' commands also work for owners.
    permissions: {
      help: 'admin', status: 'admin', stop: 'admin', pause: 'admin', resume: 'admin', come: 'admin', follow: 'admin',
      goal: 'admin', goals: 'admin', viewer: 'owner', mode: 'admin', emotion: 'admin', trust: 'admin', tasks: 'admin', settings: 'admin', get: 'admin', set: 'admin',
      reactions: 'admin', lessons: 'admin', obey: 'admin', build: 'admin', admin: 'owner', persona: 'owner', forget: 'owner', save: 'owner',
      iq: 'owner', rules: 'owner', intelligence: 'owner', mind: 'owner', chests: 'admin', senses: 'admin', thoughts: 'admin', hardcore: 'owner',
      play: 'owner', hunt: 'owner', duel: 'admin', share: 'admin', requests: 'admin', promises: 'admin'
    },
    // Settings under these prefixes can only be changed by owners, even with !set / !obey.
    ownerOnlySettings: ['trust.', 'pvp.', 'play.', 'learning.', 'intelligence.', 'mind.', 'obedience.levels.owner', 'obedience.levels.admin', 'obedience.overrideConscience', 'obedience.whoCanInstruct']
  },
  // Watch it in a browser: its view, inventory, coordinates and chat, and talk to it (viewer.js). Off by default;
  // turn on here, with "npm start -- --viewer", or "!viewer on". Needs the optional prismarine-viewer package.
  viewer: {
    enabled: false,
    port: 3007,
    host: '127.0.0.1', // only this PC; to open it to your network set host "0.0.0.0" AND a password
    password: '', // then open http://<this-pc>:3007/?key=<password>
    firstPerson: true,
    viewDistance: 4, // chunks around it to show (more = heavier for the browser)
    fov: 70, // field of view in the browser, in degrees (Minecraft's "Normal" is 70); the page has a slider too
    engine: 'game', // "game": our own renderer, drawn from the game's own block and mob files with its light; "classic": prismarine-viewer's
    gameFiles: true, // fetch the game's block and mob files for the bot's exact version once (a few MB, kept next to the save)
    // true: a second page, http://<this-pc>:3007/watch, that needs no key and can only watch: the view, hearts and hotbar. No
    // chat, thoughts, coordinates or controls. Whoever has the link sees what the bot sees, so mind who that is.
    watch: false,
    https: false // serve https (self-signed) so other PCs on your network can use the microphone (voice page)
  },
  // Looking things up online (research.js): minigames, designs, strategies. Only for Master and Impossible (configured level).
  research: {
    enabled: true,
    minLevel: 6, // 6 = master, 7 = impossible
    autoMinigames: true, // read up on a server's minigame the first time it plays it
    maxPages: 3,
    searxngUrl: '', // your own SearXNG instead of DuckDuckGo (e.g. http://localhost:8888)
    braveKey: '', // or a Brave Search API key
    timeoutMs: 12000
  },
  // Simple Voice Chat (svc.js): on servers with the proximity voice mod/plugin it talks and listens like a player with a
  // microphone. Speaking needs voice.tts "server" (Kokoro), hearing needs voice.stt "server" (Whisper).
  svc: {
    enabled: 'auto', // auto: join when the server has the mod | true: always ask | false: never
    compatibilityVersion: 21, // the mod's protocol version (21 = mod 2.6/2.7); raise it if the server says yours is too old
    preferForOwner: true, // talk to its owner in voice chat (instead of the voice page or chat) when they're close enough to hear
    answerOthers: true, // answer other players who talk to it by name in voice chat
    silenceMs: 700 // a pause this long ends what someone was saying
  },
  // Talking with it out loud on the viewer's voice page (voice.js): http(s)://<bot pc>:3007/voice
  voice: {
    enabled: true,
    stt: 'browser', // speech to text: 'browser' (Chrome/Edge built-in; Google/Microsoft do the recognising) | 'server' (sttUrl)
    sttUrl: '', // a local Whisper server, OpenAI-compatible, e.g. http://localhost:8000/v1/audio/transcriptions
    sttModel: 'whisper-1',
    tts: 'browser', // text to speech: 'browser' (the PC's own voices) | 'server' (ttsUrl)
    ttsUrl: '', // OpenAI-compatible, e.g. Kokoro-FastAPI http://localhost:8880/v1/audio/speech
    ttsModel: 'tts-1',
    ttsVoice: 'alloy', // the server's voice name (Kokoro: af_bella, am_michael...)
    browserVoice: '', // part of a browser voice's name, e.g. "Guy" or "Aria"; '' = the page's choice
    rate: 1, // speaking speed
    language: 'en-US',
    wakeWords: [], // extra names it answers to hands-free (its name and nicknames always work)
    requireWakeWord: true, // hands-free: only answer when you say its name (or mid-conversation)
    conversationSeconds: 30 // after it speaks or hears its name, follow-ups need no name for this long
  },
  perception: {
    // Its own coordinates: 'auto' = only if it knows the F3 screen (Simple and up, or once someone tells it),
    // and the server doesn't hide them (reducedDebugInfo). Without them it thinks in "6 east, 2 down".
    coordinates: 'auto',
    intervalMs: 2000,
    entityRadius: 24,
    maxEntities: 12,
    blockSearchRadius: 24,
    blockScanRadius: 4,
    interestingBlocks: [
      'coal_ore', 'iron_ore', 'copper_ore', 'gold_ore', 'redstone_ore', 'lapis_ore', 'diamond_ore', 'emerald_ore',
      'deepslate_coal_ore', 'deepslate_iron_ore', 'deepslate_copper_ore', 'deepslate_gold_ore', 'deepslate_redstone_ore',
      'deepslate_lapis_ore', 'deepslate_diamond_ore', 'deepslate_emerald_ore',
      'oak_log', 'birch_log', 'spruce_log', 'jungle_log', 'acacia_log', 'dark_oak_log', 'mangrove_log', 'cherry_log',
      'crafting_table', 'furnace', 'chest', 'white_bed', 'red_bed', 'wheat', 'sugar_cane', 'pumpkin', 'melon', 'sweet_berry_bush'
    ]
  },
  loop: {
    minLlmIntervalMs: 1000, // never call the LLM for decisions more often than this
    postActionDelayMs: 150, // pause between actions (players don't stop between things)
    prethink: true, // think about the next move while the current one runs, so there's no wait when it ends
    // How long a decision may take, by situation (Brain.thinkingBudget). Danger with one sensible answer: none (code).
    // Danger or something urgent with a choice: quickMs for the small model to pick an option number (0 = never ask).
    // Calm: a full decision; after fullMs the best option goes ahead and the answer is used right after (0 = wait).
    // calmQuick: when calm and nothing new happened, pick from the options quickly instead of a full decision ('auto':
    // only if full decisions on this PC take longer than fastEnoughMs). A full one still comes when something changes
    // and at least every fullEverySeconds.
    thinking: { enabled: true, quickMs: 1500, fullMs: 12000, calmQuick: 'auto', fastEnoughMs: 3000, fullEverySeconds: 90 },
    maxActionMs: 180000, // hard safety timeout for any single action
    errorBackoffMs: 3000,
    maxErrorBackoffMs: 60000,
    historySize: 8
  },
  logging: {
    level: 'info',
    logThoughts: true,
    // Save what the console shows (and the finer lines it leaves out) to <bot save folder>/logs/, one file per start: "npm run log"
    // shows the newest. Keys, passwords, addresses and your Windows user name are left out, so it can be sent to someone.
    file: true,
    keepFiles: 10, // older ones are deleted
    maxFileMb: 20, // a longer session goes on in a second file
    // Record every model decision (prompt, answer, and whether the action worked) to <bot save folder>/training/decisions.jsonl.
    // That's the raw material for fine-tuning a small model on what worked (see TRAINING.md). ~5-10 KB per decision.
    trainingData: false
  }
}

const DEFAULT_PERSONALITY = {
  name: null, // display name used in prompts; defaults to the account username
  nicknames: [], // extra words that count as "talking to me"
  description: 'A friendly, laid-back survival player who enjoys exploring and helping others.',
  traits: ['friendly', 'curious', 'helpful'],
  speakingStyle: 'casual, short messages like a real gamer; occasional lowercase and slang',
  quirks: [],
  likes: ['exploring caves', 'building cozy houses'],
  dislikes: ['creepers', 'griefers'],
  ambitions: ['get a full set of iron tools', 'build a small base'],
  chatTopics: ['what you are doing right now', 'the surroundings', 'recent events'],
  catchphrases: [],
  language: 'English',
  lowercase: false,
  baselineMood: 'calm',
  admitsBeingBot: true, // if sincerely asked, be honest about being an AI
  // Resting feelings (0..1) and how strongly each kind of event moves them.
  temperament: { joy: 0.35, anger: 0.05, fear: 0.1, sadness: 0.05, boredom: 0.15, surprise: 0 },
  sensitivity: {}, // e.g. { "anger": 1.5, "fear": 0.7 }
  forgiveness: 0.5, // 0 = holds grudges forever, 1 = forgives fast
  trustSensitivity: 1, // multiplier on trust lost from bad behaviour
  fightOrFlight: 0.5, // 0 = always runs from attackers, 1 = always fights back
  helpfulness: 0.6, // how inclined it is to do favours at all
  patience: 1, // how long it sticks with a job before calling it (multiplier)
  forgetfulness: 0.3, // 0 = never forgets a request, 1 = scatterbrained
  violence: 0.35, // appetite for fighting people when someone asks it to
  lawfulness: 0.75, // 0 = anarchist (ignores rules, takes what it wants) .. 1 = follows every server rule
  generosity: 0.5, // willingness to give away valuable things
  restlessness: 0.5, // how much it fidgets (parkour, hopping around) while thinking
  refusalStyle: 'casual — a quick excuse, a joke, or a plain "nah" depending on mood',
  fallbackRefusals: ['nah', 'maybe later', 'not rn', "i'm good"],
  reactions: {} // per-event overrides, e.g. { "death": { "templates": ["..."] } }
}

const CHAT_MODES = ['silent', 'respond', 'unprompted', 'both']

function isPlainObject (v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

/** Recursive merge where `override` wins; arrays are replaced, not concatenated. */
function deepMerge (base, override) {
  if (!isPlainObject(override)) return override === undefined ? base : override
  const out = { ...(isPlainObject(base) ? base : {}) }
  for (const [k, v] of Object.entries(override)) out[k] = isPlainObject(v) ? deepMerge(out[k], v) : v
  return out
}

/** How to log in: { auth, username }. offlineOnly = the Microsoft sign-in already failed this run. */
function loginFor (server, offlineOnly = false) {
  const email = /@/.test(server.username || '')
  const auth = server.auth === 'auto' || !server.auth ? (email && !offlineOnly ? 'microsoft' : 'offline') : server.auth
  return { auth, username: auth === 'offline' ? offlineName(server) : server.username }
}

/** A valid Minecraft name (3–16 letters, digits or _) for offline play. */
function offlineName (server) {
  const user = server.username || ''
  const raw = server.offlineName || (user.includes('@') ? user.split('@')[0] : user)
  const name = raw.replace(/[^A-Za-z0-9_]/g, '').slice(0, 16)
  return name.length >= 3 ? name : 'Wanderer'
}

/** The server settings for the backup route named by server.fallback, or null if there is none. */
function fallbackServer (server, servers) {
  const name = server?.fallback
  const profile = name && servers?.[name]
  if (!isPlainObject(profile)) return null
  // Settings that only belong to the main route don't carry over, and a backup has no backup of its own.
  const base = { ...server, realm: '', password: '', version: false, platform: 'java' }
  return { name, server: deepMerge(base, { ...profile, fallback: '' }) }
}

/** What a server ping says about mods: Forge and NeoForge list theirs; vanilla, Paper and Fabric don't. */
function serverMods (ping) {
  if (ping?.forgeData) return { loader: 'Forge/NeoForge', count: (ping.forgeData.mods || []).length }
  if (ping?.modinfo) return { loader: ping.modinfo.type || 'FML', count: (ping.modinfo.modList || []).length }
  return null
}

// Kicks and errors that are about the login route rather than the server.
const ONLINE_MODE_KICK = /verify username|invalid session|not authenticated|premium account|bad login/i
const DUPLICATE_LOGIN = /logged in from another location|another location|duplicate (login|name)|already (connected|online|playing|logged in)/i
const JAVA_SIGNIN_ERROR = /does the account own minecraft|failed to obtain profile|profile not found|xsts|xbox live|minecraft (java )?(profile|ownership)/i
const MODDED_KICK = /mods? (rejected|mismatch|missing)|missing (required )?mods?|requires? (forge|neoforge|fabric|quilt)|\bfml\b|incompatible (mod|client)|channels? (mismatch|missing)|network version/i

/**
 * A readable error message. Node reports "nothing listening on localhost" (tried on
 * IPv6 and IPv4) as an AggregateError with an empty message, so look inside it.
 */
function errText (err) {
  if (!err) return 'unknown error'
  const inner = Array.isArray(err.errors) && err.errors.length ? err.errors[err.errors.length - 1] : null
  const code = err.code || inner?.code
  const msg = err.message || inner?.message || ''
  if (code && !msg.includes(code)) return msg ? `${msg} (${code})` : code
  return msg || String(err)
}

function readJson (file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '') // Notepad may save a byte-order mark first
  try {
    return JSON.parse(text)
  } catch (err) {
    // Say where: "line 12, column 5", and the usual causes.
    const at = Number(String(err.message).match(/position (\d+)/)?.[1])
    const where = Number.isFinite(at) ? (() => { const before = text.slice(0, at).split('\n'); return ` (line ${before.length}, column ${before.at(-1).length + 1})` })() : ''
    throw new Error(`Could not read ${file}${where}: ${err.message}. Usually a missing or extra comma, or a missing quote or brace near there. Or set things with: npm run set -- llm.fastModel qwen3:1.7b`)
  }
}

// Sections where any key is fine (names you choose, or whole objects passed through as they are).
const FREE_FORM = new Set(['servers', 'personality', 'reactions.events', 'commands.permissions', 'obedience.players', 'mind.priorities', 'settings'])

/** Settings in a config file that the bot doesn't know, with a guess at what was meant ("fastModel" → llm.fastModel). */
function unknownSettings (user, defaults = DEFAULT_CONFIG, prefix = '') {
  const out = []
  const leaves = []
  const collect = (obj, pre) => { for (const [k, v] of Object.entries(obj)) { const key = pre ? `${pre}.${k}` : k; leaves.push(key); if (isPlainObject(v) && !FREE_FORM.has(key)) collect(v, key) } }
  if (!prefix) collect(DEFAULT_CONFIG, '')
  const walk = (u, d, pre) => {
    for (const [k, v] of Object.entries(u || {})) {
      const key = pre ? `${pre}.${k}` : k
      if (FREE_FORM.has(key) || FREE_FORM.has(pre)) continue
      if (!d || !(k in d)) {
        const guess = leaves.find((l) => l.split('.').pop().toLowerCase() === k.toLowerCase())
        out.push(guess ? `"${key}" isn't a setting; did you mean ${guess}?` : `"${key}" isn't a setting the bot knows (ignored)`)
      } else if (isPlainObject(v) && isPlainObject(d[k])) walk(v, d[k], key)
    }
  }
  walk(user, defaults, prefix)
  return out
}

function loadPersonality (spec, log) {
  // An inline personality can build on a preset: { "base": "friendly", "traits": [...], ... }
  if (isPlainObject(spec)) return deepMerge(spec.base ? loadPersonality(spec.base, log) : DEFAULT_PERSONALITY, spec)
  const name = String(spec || 'friendly').replace(/[^\w-]/g, '')
  const file = path.join(__dirname, 'personalities', `${name}.json`)
  if (!fs.existsSync(file)) {
    log?.warn(`Personality preset "${name}" not found at ${file}; using the default personality.`)
    return { ...DEFAULT_PERSONALITY }
  }
  return deepMerge(DEFAULT_PERSONALITY, readJson(file))
}

function listPersonalities () {
  try {
    return fs.readdirSync(path.join(__dirname, 'personalities')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))
  } catch {
    return []
  }
}

/** Load config: defaults ← config file ← environment variables. */
/** CLI: node index.js [config.json] [--server <profile>] [--profile <bot save>] [--mode manhunt --target <player> --after 10 ...] */
function parseArgs () {
  const args = process.argv.slice(2)
  const out = { file: null, server: process.env.BOT_SERVER || null, profile: process.env.BOT_PROFILE || null, play: {} }
  for (let i = 0; i < args.length; i++) {
    const after = modes.readFlag(args, i, out.play)
    if (after !== null) { i = after; continue }
    if (args[i] === '--server') out.server = args[++i]
    else if (args[i] === '--viewer') out.viewer = true
    else if (args[i] === '--profile') out.profile = args[++i]
    else if (!args[i].startsWith('--') && !out.file) out.file = args[i]
  }
  return out
}

function loadConfig (log) {
  const cli = parseArgs()
  const file = cli.file || process.env.BOT_CONFIG || path.join(__dirname, 'config.json')
  let user = {}
  if (fs.existsSync(file)) {
    user = readJson(file)
    log.info(`Loaded config from ${file}`)
  } else {
    log.warn(`No config file at ${file}; using defaults.`)
  }
  // Your own settings (written by "npm run setup"; not in git, so updates never clash with them).
  const local = path.join(path.dirname(file), 'config.local.json')
  if (!cli.file && fs.existsSync(local)) {
    user = deepMerge(user, readJson(local))
    log.info(`Your settings: ${local}`)
  }
  for (const w of unknownSettings(user)) log.warn(`Config: ${w}`)
  const config = deepMerge(DEFAULT_CONFIG, user)
  // How it plays here (play.mode): brings its own settings along, except the ones the person has set themselves.
  // config.json carries every default, so only a value that differs from the default counts as theirs there.
  const own = !cli.file && fs.existsSync(local) ? readJson(local) : {}
  const chosen = (k) => getPath(own, k) !== undefined || (getPath(user, k) !== undefined && JSON.stringify(getPath(user, k)) !== JSON.stringify(getPath(DEFAULT_CONFIG, k)))
  modes.withFlags(config, cli.play)
  const before = modes.apply(config, config.play.mode, { chosen })
  Object.defineProperty(config, '_mode', { value: { before, chosen, flagged: Object.keys(cli.play).length > 0 }, enumerable: false })
  if (config.play.mode !== 'own') log.info(`Play mode: ${config.play.mode} (${modes.ABOUT[config.play.mode]})`)
  // A named server profile overrides the default server settings.
  if (cli.viewer) config.viewer.enabled = true
  if (cli.server) {
    const profile = config.servers?.[cli.server]
    if (!profile) throw new Error(`No server profile "${cli.server}" in config.servers (have: ${Object.keys(config.servers || {}).join(', ') || 'none'})`)
    config.server = deepMerge(config.server, profile)
    log.info(`Using server profile "${cli.server}" (${profile.realm ? `realm ${profile.realm}` : `${config.server.host}:${config.server.port}`})`)
  }
  if (config.server.fallback && !config.servers?.[config.server.fallback]) {
    log.warn(`server.fallback is "${config.server.fallback}", but there is no such profile in config.servers; the backup route is off.`)
  }

  // Separate AI players: each profile has its own save (memories, relationships, skills, goals).
  const botProfile = String(cli.profile || config.profile || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40)
  if (botProfile) {
    config.profile = botProfile
    config.learning.file = `data/profiles/${botProfile}/brain.json`
    log.info(`Bot save: profile "${botProfile}" (${config.learning.file})`)
  }

  const env = process.env
  if (env.MC_HOST) config.server.host = env.MC_HOST
  if (env.MC_PORT) config.server.port = Number(env.MC_PORT)
  if (env.MC_USERNAME) config.server.username = env.MC_USERNAME
  if (env.MC_AUTH) config.server.auth = env.MC_AUTH
  if (env.MC_VERSION) config.server.version = env.MC_VERSION
  if (env.MC_PASSWORD) config.server.password = env.MC_PASSWORD
  if (env.BOT_INTELLIGENCE) config.intelligence.level = env.BOT_INTELLIGENCE
  if (env.OLLAMA_URL) config.llm.url = env.OLLAMA_URL
  if (env.OLLAMA_MODEL) config.llm.model = env.OLLAMA_MODEL
  if (env.LLM_FAST_MODEL) config.llm.fastModel = env.LLM_FAST_MODEL
  if (env.LLM_PROVIDER) config.llm.provider = env.LLM_PROVIDER
  if (env.LLM_API_KEY) config.llm.apiKey = env.LLM_API_KEY
  if (env.BOT_PERSONALITY) config.personality = env.BOT_PERSONALITY
  if (env.BOT_CHAT_MODE) config.chat.mode = env.BOT_CHAT_MODE

  // Backwards compatibility with older config files.
  if (user.behavior?.allowPvp === true && !user.pvp?.mode) config.pvp.mode = 'always'
  if (user.behavior?.startingGoal && !user.goals?.current) config.goals.current = user.behavior.startingGoal
  if (user.behavior?.obeyPlayers && !user.obedience?.whoCanInstruct) {
    config.obedience.whoCanInstruct = { everyone: 'everyone', owners: 'owners', nobody: 'nobody' }[user.behavior.obeyPlayers] || 'everyone'
  }

  // A level's old name (the sixth level was "hardcore" until it became "elite") still loads.
  if (!IQ_LEVELS.includes(config.intelligence.level) && levelName(config.intelligence.level)) {
    const now = levelName(config.intelligence.level)
    log.info(`intelligence.level "${config.intelligence.level}" is called "${now}" now (same level). To update your settings: npm run set -- intelligence.level ${now}`)
    config.intelligence.level = now
  }
  if (!IQ_LEVELS.includes(config.intelligence.level)) {
    log.warn(`Unknown intelligence.level "${config.intelligence.level}" (use ${IQ_LEVELS.join(', ')}); using mediocre.`)
    config.intelligence.level = 'mediocre'
  }
  if (!CHAT_MODES.includes(config.chat.mode)) {
    log.warn(`Unknown chat.mode "${config.chat.mode}", falling back to "respond".`)
    config.chat.mode = 'respond'
  }
  config.chat.maxMessageLength = Math.min(256, config.chat.maxMessageLength) // server hard limit
  return config
}

// ===========================================================================
// Memory — short-term recollection that is fed back into every prompt
// ===========================================================================

class Memory {
  constructor (config) {
    this.config = config
    this.events = [] // { at, type, text }
    this.chat = [] // { at, from, text, self, whisper }
    this.actions = [] // { at, source, action, args, ok, code, message, thought }
    this.goals = null // the Agent's Goals; memory.goal is its current goal
    this.lastSelfChatAt = 0
    this.lastTalkedWith = new Map() // username -> timestamp
  }

  push (list, item, max) {
    list.push({ at: Date.now(), ...item })
    if (list.length > max) list.splice(0, list.length - max)
  }

  addEvent (type, text) { this.push(this.events, { type, text }, 20); this.long?.fromEvent(type, text) }

  addChat (from, text, { self = false, whisper = false } = {}) {
    this.push(this.chat, { from, text, self, whisper }, 30)
    if (!self) this.long?.noteChat(from, text, false)
    if (self) this.lastSelfChatAt = Date.now()
  }

  addAction (decision, result) {
    this.push(this.actions, {
      source: decision.source,
      action: result.action,
      args: result.args,
      ok: result.ok,
      code: result.code,
      message: result.message,
      thought: decision.thought
    }, 30)
  }

  get goal () { return this.goals?.currentText() || '' }
  get goalSource () { return this.goals?.currentSource() || '' }

  setGoal (goal, source = 'self') { this.goals?.setCurrent(goal, source) }


  /** Number of consecutive failed actions (used to nudge the LLM to change approach). */
  failureStreak () {
    let n = 0
    for (let i = this.actions.length - 1; i >= 0 && !this.actions[i].ok; i--) n++
    return n
  }
}

/** Smallest signed difference between two angles (radians). */
function angleDiff (a, b) {
  let d = (a - b) % (2 * Math.PI)
  if (d > Math.PI) d -= 2 * Math.PI
  if (d < -Math.PI) d += 2 * Math.PI
  return d
}

function clampInt (v, min, max, def) {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def
}

function ago (ts) {
  const s = Math.round((Date.now() - ts) / 1000)
  return s < 60 ? `${s}s ago` : `${Math.round(s / 60)}m ago`
}

// ===========================================================================
// Perception — turn the world into a compact JSON snapshot
// ===========================================================================

function classifyEntity (e) {
  if (e.type === 'player') return 'player'
  if (e.name === 'item') return 'item'
  if (e.kind === 'Hostile mobs') return 'hostile'
  if (e.kind === 'Passive mobs' || ['animal', 'passive', 'water_creature', 'ambient'].includes(e.type)) return 'passive'
  return 'other'
}

function timePhase (timeOfDay) {
  if (timeOfDay < 1000 || timeOfDay >= 23000) return 'dawn'
  if (timeOfDay < 12000) return 'day'
  if (timeOfDay < 13000) return 'dusk'
  return 'night'
}

const pos3 = (v) => ({ x: Math.floor(v.x), y: Math.floor(v.y), z: Math.floor(v.z) })
const itemLabel = (item) => {
  if (!item) return null
  const left = durabilityLeft(item)
  return left === null ? `${item.name}${item.count > 1 ? ` x${item.count}` : ''}` : `${item.name} (${Math.round((left / item.maxDurability) * 100)}% durability)`
}

/** Has this block a side that isn't against another full block (so that a player could see it at all)? */
function openSide (bot, pos) {
  return [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].some((d) => { const b = bot.blockAt(pos.offset(...d), false); return b && b.boundingBox !== 'block' })
}

class Perception {
  constructor (agent) {
    this.agent = agent
    const { bot, config } = agent
    this.bot = bot
    this.config = config
    const reg = bot.registry
    const names = config.perception.interestingBlocks
    this.interestingIds = names.map((n) => reg.blocksByName[n]?.id).filter((id) => id !== undefined)
    this.liquidIds = ['water', 'lava'].map((n) => reg.blocksByName[n]?.id).filter((id) => id !== undefined)
    this.latest = null
  }

  /** Only what the bot can actually perceive (sight, hearing, memory) — see senses.js. */
  nearbyEntities () {
    const { bot } = this
    const { entityRadius, maxEntities } = this.config.perception
    const me = bot.entity.position
    const radius = this.agent.intelligence.can('seeThroughWalls', 'senses') ? Math.max(entityRadius, 48) : entityRadius
    return this.agent.senses.perceive(bot, radius)
      .map((p) => ({ ...p, e: p.entity, kind: classifyEntity(p.entity), d: (p.lastPos || p.entity.position).distanceTo(me) }))
      .filter((x) => x.kind !== 'other')
      .sort((a, b) => a.d - b.d)
      .slice(0, maxEntities)
      .map(({ e, kind, d, how, lastPos, lastAt, invisible, tag, identified }) => {
        const pos = lastPos || e.position
        // Players are only known by name if their name tag could be read (or was a moment ago).
        const name = kind === 'player' && !identified ? 'unknown player' : e.username || e.name
        const out = { id: e.id, kind, name, distance: Math.round(d * 10) / 10, position: pos3(pos) }
        if (how !== 'sight') out.perceived = how === 'memory' ? `last seen ${ago(lastAt)}` : how === 'behind me' ? 'behind you (seen a moment ago)' : how
        if (invisible) out.invisible = true
        if (tag?.tag) out.nameTag = tag.tag
        if (tag?.tamed) out.tamed = true
        if (tag?.owner) out.owner = tag.owner
        if (kind !== 'item' && kind !== 'player' && d < 24) { const why = safe(() => this.agent.etiquette.protectedMob(e)); if (why) out.leaveAlone = why }
        if (kind === 'item') {
          const it = safe(() => e.getDroppedItem())
          out.item = it?.name
          if (it?.count > 1) out.count = it.count
          const v = this.agent.dropVerdict(e)
          if (v) out.pickUp = `${v.take ? 'take' : 'leave'}: ${v.why}`
        }
        if (kind === 'player') {
          if (how !== 'name tag through wall' && how !== 'memory' && how !== 'behind me') {
            out.holding = e.heldItem?.name || null
            if (out.holding && WEAPON.test(out.holding)) out.armed = true
            if (e.crouching) out.crouching = true
          }
          if (identified) Object.assign(out, this.agent.social.annotate(e.username))
          // What they're up to (activity.js): mining, building, farming, fighting, running off...
          if (identified && how !== 'name tag through wall' && how !== 'memory' && how !== 'behind me') { const a = describeActivity(this.agent.activity?.of(e.username)); if (a) out.doing = a }
          else out.note = "can't see their name tag"
        }
        return out
      })
  }

  /**
   * Notable blocks. Realistically only ones it can see (or saw recently, or is
   * standing next to); impossible + allowXray reads every loaded block.
   */
  nearbyBlocks () {
    const { bot } = this
    const intel = this.agent.intelligence
    const xray = intel.can('seeThroughWalls', 'senses') && this.config.intelligence.allowXray
    const realistic = this.config.senses.realisticSight && !xray
    const radius = xray ? Math.max(32, this.config.perception.blockSearchRadius) : this.config.perception.blockSearchRadius
    this.blockMemory ||= new Map() // "x,y,z" -> { name, at }
    const found = {}
    const record = (pos) => {
      const block = bot.blockAt(pos)
      if (!block) return
      const dist = bot.entity.position.distanceTo(pos)
      const k = `${pos.x},${pos.y},${pos.z}`
      // Right beside it, anything with a side in the open is noticed. Sealed in the rock it isn't, however near.
      let visible = (dist <= 3 && (!realistic || openSide(bot, pos))) || this.agent.senses.canSeeBlock(bot, pos)
      if (visible) this.blockMemory.set(k, { name: block.name, at: Date.now() })
      else if (realistic) {
        const m = this.blockMemory.get(k)
        if (!m || m.name !== block.name || Date.now() - m.at > 10 * 60000) return // never seen it: doesn't know it's there
        visible = false
      }
      const entry = found[block.name]
      if (entry) { entry.count++; return }
      found[block.name] = { count: 1, nearest: pos3(pos), distance: Math.round(dist), visible }
    }
    if (this.interestingIds.length) {
      for (const pos of bot.findBlocks({ matching: this.interestingIds, maxDistance: radius, count: 256 })) record(pos)
    }
    for (const id of this.liquidIds) {
      const b = bot.findBlock({ matching: id, maxDistance: Math.min(radius, 16) })
      if (b) record(b.position)
    }
    return found
  }

  /** Counts of block types in a small cube around the bot — "what does it look like here". */
  surroundings () {
    const { bot } = this
    const r = this.config.perception.blockScanRadius
    const base = bot.entity.position.floored()
    const counts = {}
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dz = -r; dz <= r; dz++) {
          const b = bot.blockAt(base.offset(dx, dy, dz))
          if (!b || b.name === 'air' || b.name === 'cave_air' || b.name === 'void_air') continue
          counts[b.name] = (counts[b.name] || 0) + 1
        }
      }
    }
    return Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 10))
  }

  /**
   * The shape of the place, in a few words: outdoors / under a roof / underground, which ways are
   * blocked or open, drop-offs, a door close by, darkness. Cheap (a few hundred block reads).
   */
  layout () { return observe.layout(this.bot) }

  /** Farms, generators and machines around, understood as far as its knowledge goes (mechanics.js). Cached. */
  contraptions () {
    const { bot } = this
    const lvl = this.agent.intelligence.level('knowledge')
    if (lvl < 2) return undefined
    const c = this.contraptionCache
    if (c && Date.now() - c.at < 15000 && c.pos.distanceTo(bot.entity.position) < 6) return c.list
    const list = safe(() => mechanics.scan(bot, bot.entity.position.floored(), lvl, 12).map((m) => m.text)) || []
    this.contraptionCache = { at: Date.now(), pos: bot.entity.position.clone(), list: list.length ? list : undefined }
    return this.contraptionCache.list
  }

  /** Signs it can see and read. */
  visibleSigns () {
    const { bot } = this
    if (!this.signCache || Date.now() - this.signCache.at > 6000) {
      const list = this.agent.containers.signsNear(bot, bot.entity.position.floored(), 10, 8)
        .filter((sg) => this.agent.senses.canSeeBlock(bot, sg.pos))
        .slice(0, 5)
        .map((sg) => `(${sg.pos.x}, ${sg.pos.y}, ${sg.pos.z}): "${sg.text}"`)
      this.signCache = { at: Date.now(), list }
    }
    return this.signCache.list
  }

  equipment () {
    const { bot } = this
    const slot = (dest) => safe(() => itemLabel(bot.inventory.slots[bot.getEquipmentDestSlot(dest)]))
    return { hand: itemLabel(bot.heldItem), offHand: slot('off-hand'), head: slot('head'), torso: slot('torso'), legs: slot('legs'), feet: slot('feet') }
  }

  hints (state) {
    const h = []
    const inv = state.inventory.items
    const hasAny = (re) => Object.keys(inv).some((n) => re.test(n))
    if (state.world.phase === 'night' || state.world.phase === 'dusk') h.push('It is dark: hostile mobs spawn. Consider shelter, torches or staying near light.')
    if (!hasAny(/_pickaxe$/)) h.push('You have no pickaxe.')
    h.push(...commonsense.carryHints(inv, this.bot.inventory.items()))
    if (this.agent.recipes && !this.agent.recipes.knowsEverything) h.push(`Recipes: ${this.agent.recipes.describe()}. If craftItem says you don't know one, use experimentCrafting or askForHelp.`)
    const count = (re) => Object.entries(inv).filter(([n]) => re.test(n)).reduce((a, [, c]) => a + (Number(c) || 0), 0)
    const logsN = count(/_log$/)
    const planksN = count(/_planks$/)
    if (logsN + planksN / 4 >= 8) h.push(`You already carry ${logsN} logs and ${planksN} planks, which is plenty. Do NOT chop more trees: craft what you need, or go for stone, ores, food or exploring.`)
    if (hasAny(/^wooden_pickaxe$/) && !hasAny(/^(stone|iron|diamond|netherite)_pickaxe$/)) h.push('You have a wooden pickaxe: mine cobblestone and make stone tools next.')
    if (hasAny(/^stone_pickaxe$/) && !hasAny(/^(iron|diamond|netherite)_pickaxe$/)) h.push('You have a stone pickaxe: look for coal and iron ore (caves, hillsides, below y=60) and smelt it.')
    const mode = state.self.gameMode
    if (mode === 'creative') h.push('Creative mode: you can\'t get hurt or hungry, obtainItem takes anything straight from the creative inventory, blocks break instantly. Build big, explore, have fun; no need to gather.')
    else if (mode === 'adventure') h.push('Adventure mode: you can\'t break or place blocks here. Explore, talk, trade, fight, use doors and buttons.')
    else if (mode === 'spectator') h.push('Spectator mode: you can only look around, follow players and talk.')
    if (this.agent.oneLife?.()) h.push(`${this.bot.game?.hardcore ? 'Hardcore world: you have ONE life and would not come back.' : 'You play on ONE life: a death fails the run.'} No risk you can avoid: eat early, keep your health up, fight only what you clearly beat, always know the way out. ${(this.agent.runLine?.() || '')}`.trim())
    const day = this.bot.time?.day
    if (Number.isFinite(day)) {
      this.agent.firstDay ??= day
      const awake = day - (this.agent.places.sleptDay ?? this.agent.firstDay)
      if (awake >= 3 && state.self.dimension === 'overworld') h.push(`You haven't slept for ${awake} nights: phantoms will swoop at you at night. Sleep in a bed tonight.`)
    }
    if (state.self.food <= 6) h.push('You are hungry; eat or find food soon.')
    if (state.self.health <= 8) h.push('Your health is low; avoid fights and eat to regenerate.')
    if (state.inventory.freeSlots <= 2) h.push('Your inventory is almost full.')
    if (state.nearbyEntities.some((e) => e.kind === 'hostile' && e.distance < 8)) h.push('A hostile mob is close!')
    const enemy = state.nearbyEntities.find((e) => e.kind === 'player' && e.hostile && e.distance < 16)
    if (enemy) h.push(`${enemy.name} has been hostile to you and is ${enemy.distance} blocks away${enemy.armed ? ', armed' : ''}.`)
    if (state.status.task) h.push(`You're doing something for ${state.status.task.for}: ${state.status.task.what}.`)
    if (this.agent.spearPractice?.trying) h.push(this.agent.spearPractice.describe())
    return h
  }

  snapshot () {
    const { bot, config } = this
    const { memory, executor, emotions, learning } = this.agent
    const e = bot.entity
    const cursor = safe(() => bot.blockAtCursor(5))
    const below = bot.blockAt(e.position.offset(0, -0.5, 0))
    const recent = config.loop.historySize
    const known = safe(() => recall.pick(this.agent.recallView()))

    const state = {
      self: {
        name: bot.username,
        position: { x: Math.round(e.position.x * 10) / 10, y: Math.round(e.position.y * 10) / 10, z: Math.round(e.position.z * 10) / 10 },
        health: Math.round(bot.health),
        food: bot.food,
        saturation: Number.isFinite(bot.foodSaturation) ? Math.round(bot.foodSaturation) : null,
        oxygen: bot.oxygenLevel,
        xpLevel: bot.experience?.level ?? 0,
        dimension: bot.game?.dimension,
        gameMode: bot.game?.gameMode,
        onGround: e.onGround,
        inWater: e.isInWater ?? false
      },
      world: {
        timeOfDay: bot.time.timeOfDay,
        phase: timePhase(bot.time.timeOfDay),
        raining: bot.isRaining,
        thundering: (bot.thunderState ?? 0) > 0,
        biome: safe(() => below?.biome?.name) || undefined
      },
      equipment: this.equipment(),
      inventory: { items: inventorySummary(bot), freeSlots: bot.inventory.emptySlotCount() },
      lookingAt: cursor ? { block: cursor.name, position: pos3(cursor.position) } : null,
      standingOn: below?.name ?? null,
      nearbyEntities: this.nearbyEntities(),
      nearbyBlocks: this.nearbyBlocks(),
      surroundings: this.surroundings(),
      layout: this.layout(),
      places: known?.lines, // what it remembers that matters right now, no more (recall.js)
      alsoRemember: known?.else, // the names of what else it could go back to or ask itself about
      contraptions: this.contraptions(),
      reading: safe(() => this.agent.mind?.reading(6)), // what it makes of the place and the moment (understand.js)
      server: safe(() => this.agent.network.context()),
      playing: safe(() => { const l = this.agent.together?.promptLines(); return l?.length ? l : undefined }), // the hunt, the duel, who it lives with, what it promised (together.js)
      rules: this.agent.etiquette.forPrompt(e.position, String(bot.game?.dimension)),
      pointedOut: this.agent.pointed && Date.now() - this.agent.pointed.at < 180000 ? this.agent.pointed.text : undefined,
      onlinePlayers: Object.keys(bot.players).filter((n) => n !== bot.username),
      status: {
        currentAction: executor.current ? executor.current.name : null,
        goal: memory.goal || null,
        goals: this.agent.goals.forPrompt(),
        feelings: emotions.describe(),
        ...this.agent.tasks.statusForPrompt(),
        danger: this.agent.dangerLevel(),
        threats: (() => { const l = threat.describe(this.agent.threat()); return l.length ? l : undefined })(), // per creature: danger, worth, verdict
        combatKit: combat.describeKit(bot),
        building: this.agent.builder.current ? building.describePlan(this.agent.builder.current) : null,
        skill: this.agent.intelligence.describe(),
        dangerZonesNearby: learning.movement.nearbyDangers(e.position)
      },
      senses: this.agent.senses.summary(),
      signs: this.visibleSigns(),
      recentActions: memory.actions.slice(-recent).map((a) => ({
        when: ago(a.at), action: a.action, args: a.args, ok: a.ok, ...(a.code ? { code: a.code } : {}), result: a.message
      })),
      recentEvents: memory.events.slice(-recent).map((ev) => `${ago(ev.at)}: ${ev.text}`),
      recentChat: memory.chat.slice(-recent).map((c) => `${ago(c.at)} ${c.self ? '(you) ' : ''}${c.from}${c.whisper ? ' (whisper)' : ''}: ${c.text}`)
    }
    state.hints = this.hints(state)
    this.latest = state
    return state
  }
}

function safe (fn) {
  try { return fn() } catch { return undefined }
}

// ===========================================================================
// Ollama client — one request at a time, priority ordered, with retries
// ===========================================================================

const PRIORITY = { reply: 0, reaction: 1, decision: 2, smalltalk: 3, reflect: 4 }

/**
 * Talks to the language model: Ollama's /api/chat, or any OpenAI-compatible
 * /v1/chat/completions. Two lanes, one request at a time each: "main" for
 * decisions and reflection, "fast" for chat (only when llm.fastModel is set —
 * otherwise everything shares one queue, highest priority first).
 */
class OllamaClient {
  constructor (config, log) {
    this.cfg = config.llm
    this.log = log
    this.lanes = { main: { queue: [], busy: false, current: null }, fast: { queue: [], busy: false, current: null } }
    this.jsonSchemaSupported = this.cfg.useJsonSchema
    this.thinkSupported = true
  }

  /** Where a lane's requests go: the fast lane can override provider, url and key. */
  target (lane) {
    const c = this.cfg
    if (lane !== 'fast') return { provider: c.provider, url: c.url, apiKey: c.apiKey, model: c.model }
    return { provider: c.fastProvider || c.provider, url: c.fastUrl || c.url, apiKey: c.fastApiKey || c.apiKey, model: this.chatModel() }
  }

  /**
   * The model of the chat lane ('' = one lane for everything). A hosted Claude model answers several requests at once,
   * so there the same model gets both lanes and a reply never waits behind a decision.
   */
  chatModel () {
    return this.cfg.fastModel || (this.cfg.provider === 'anthropic' ? this.cfg.model : '')
  }

  laneFor (priority) {
    const chatty = priority === PRIORITY.reply || priority === PRIORITY.reaction || priority === PRIORITY.smalltalk
    return this.chatModel() && chatty && !this.fastOff ? 'fast' : 'main'
  }

  /** Queue a chat request. Resolves to the parsed JSON object the model produced. */
  chat (messages, { schema, priority = PRIORITY.decision, temperature, label = 'llm', maxTokens, fast = false, deep = false, signal } = {}) {
    return new Promise((resolve, reject) => {
      // fast: a split-second choice (Brain.quickChoice) goes to the small model whatever its priority.
      // deep: a reply worth the bigger model (ahead of its decisions all the same).
      const lane = deep ? 'main' : fast && this.chatModel() && !this.fastOff ? 'fast' : this.laneFor(priority)
      const q = this.lanes[lane].queue
      const job = { messages, schema, priority, temperature, label, lane, maxTokens, signal, resolve, reject, at: Date.now() }
      if (signal) {
        // Given up on (its deadline passed): out of the queue, or cut off mid-answer.
        if (signal.aborted) return reject(Object.assign(new Error('gave up'), { name: 'AbortError' }))
        signal.addEventListener('abort', () => {
          const i = q.indexOf(job)
          if (i >= 0) { q.splice(i, 1); job.reject(Object.assign(new Error('gave up'), { name: 'AbortError' })) } else job.ctrl?.abort()
        }, { once: true })
      }
      q.push(job)
      q.sort((a, b) => a.priority - b.priority || a.at - b.at)
      // One model for everything: a player's message shouldn't wait out a slow decision. Cancel the decision
      // (it restarts right after the reply); with a separate fast model this never happens.
      const cur = this.lanes[lane].current
      if (lane === 'main' && priority === PRIORITY.reply && this.cfg.preemptForChat !== false && cur && cur.job.priority >= PRIORITY.decision && !cur.job.preempted) {
        cur.job.preempted = true
        cur.ctrl.abort()
      }
      // Background thinking (planning, lessons, notes) never holds up what to do next: it restarts afterwards.
      if (priority <= PRIORITY.decision && cur && cur.job.priority >= PRIORITY.reflect && !cur.job.preempted) {
        cur.job.preempted = true
        cur.ctrl.abort()
      }
      this.pump(lane)
    })
  }

  /** Drop queued (not yet sent) requests, e.g. on disconnect. */
  clear (reason = 'cleared') {
    for (const lane of Object.values(this.lanes)) for (const job of lane.queue.splice(0)) job.reject(new Error(reason))
  }

  async pump (name) {
    const lane = this.lanes[name]
    if (lane.busy) return
    const job = lane.queue.shift()
    if (!job) return
    lane.busy = true
    job.ctrl = new AbortController()
    lane.current = { job, ctrl: job.ctrl }
    try {
      job.resolve(await this.request(job))
    } catch (err) {
      if (err.preempted && !job.signal?.aborted) {
        job.ctrl = null
        lane.queue.push(job) // run again after the chat reply, with its original place in line
        lane.queue.sort((a, b) => a.priority - b.priority || a.at - b.at)
      } else job.reject(err)
    } finally {
      lane.current = null
      lane.busy = false
      setImmediate(() => this.pump(name))
    }
  }

  body ({ messages, schema, temperature, lane, maxTokens }) {
    const { provider, model } = this.target(lane)
    const temp = temperature ?? this.cfg.temperature
    const cap = maxTokens || this.cfg.maxTokens
    if (provider === 'openai') {
      const body = { model, messages, temperature: temp, stream: false }
      if (cap) body.max_tokens = cap
      body.response_format = schema && this.jsonSchemaSupported
        ? { type: 'json_schema', json_schema: { name: 'answer', schema } }
        : { type: 'json_object' }
      return body
    }
    const body = {
      model,
      messages,
      stream: false,
      format: schema && this.jsonSchemaSupported ? schema : 'json',
      keep_alive: this.cfg.keepAlive,
      // The chat model's prompts are short: a smaller context leaves room on the card for both models.
      options: { temperature: temp, num_ctx: lane === 'fast' && this.cfg.fastModel ? Math.min(this.cfg.numCtx, this.cfg.fastNumCtx || 4096) : this.cfg.numCtx }
    }
    if (cap) body.options.num_predict = cap
    // A prompt longer than the context is cut silently by Ollama (the rules at the start go first): say so once.
    const chars = messages.reduce((a, m) => a + String(m.content || '').length, 0)
    if (chars / 3.3 > body.options.num_ctx - (this.cfg.maxTokens || 400) && !this.warnedCtx) {
      this.warnedCtx = true
      this.log.warn(`A prompt (~${Math.round(chars / 3.3)} tokens) is close to llm.numCtx (${body.options.num_ctx}): raise it a little (npm run set -- llm.numCtx 8192) if answers get confused.`)
    }
    if (typeof this.cfg.think === 'boolean' && this.thinkSupported) body.think = this.cfg.think
    return body
  }

  /** The Claude API layer (claude.js), made on first use. */
  claudeApi () {
    this.claude ||= new Claude(this.cfg, this.log, this.claudeOptions)
    return this.claude
  }

  /**
   * One request to the Claude API. The SDK does its own retries (rate limits, overload, dropped connections); only an
   * answer that can't be read is asked for once more here.
   */
  async requestClaude (job) {
    const target = this.target(job.lane)
    let lastErr
    for (let attempt = 0; attempt < 2; attempt++) {
      const started = Date.now()
      try {
        const answer = await this.claudeApi().ask(job, target)
        const parsed = parseJsonLoose(answer.text)
        const ms = Date.now() - started
        const u = answer.usage
        const read = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0)
        this.log.debug(`${job.label}: ${ms}ms, ${u.output_tokens ?? '?'} tokens (Claude)`)
        if (job.label === 'decision') this.log.info(`Thought for ${(ms / 1000).toFixed(1)} s (read ${read} tokens, ${u.cache_read_input_tokens || 0} from cache; wrote ${u.output_tokens || 0})`)
        return parsed
      } catch (err) {
        if (job.preempted && job.ctrl?.signal.aborted) { job.preempted = false; throw Object.assign(new Error('preempted'), { preempted: true }) }
        if (job.ctrl?.signal.aborted) throw Object.assign(new Error('gave up'), { name: 'AbortError' })
        lastErr = err
        if (err.retryable !== true || attempt === 1) break
        this.log.warn(`${job.label} request failed (${err.message}); asking again`)
      }
    }
    throw lastErr
  }

  /** Before the program ends: keep the Claude API bill, and say it once. */
  close () {
    if (!this.claude) return
    this.claude.spend.save()
    if (this.claude.spend.session.calls) this.log.info(this.claude.spend.line())
  }

  async request (job) {
    const { label } = job
    const { provider, url, apiKey } = this.target(job.lane)
    if (provider === 'anthropic') return this.requestClaude(job)
    const openai = provider === 'openai'
    const who = openai ? 'LLM API' : 'Ollama'
    let lastErr
    for (let attempt = 0; attempt <= this.cfg.maxRetries; attempt++) {
      const started = Date.now()
      try {
        const headers = { 'Content-Type': 'application/json' }
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`
        const res = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(this.body(job)),
          signal: job.ctrl ? AbortSignal.any([AbortSignal.timeout(this.cfg.timeoutMs), job.ctrl.signal]) : AbortSignal.timeout(this.cfg.timeoutMs)
        })
        if (!res.ok) {
          const text = await res.text().catch(() => '')
          // Older servers reject schema objects; fall back to plain JSON mode.
          if (res.status === 400 && this.jsonSchemaSupported && /format|json_schema|response_format/i.test(text)) {
            this.log.warn(`${who} rejected the JSON schema; falling back to plain JSON mode.`)
            this.jsonSchemaSupported = false
            continue
          }
          if (res.status === 400 && this.thinkSupported && /think/i.test(text)) {
            this.log.warn('This model or Ollama version does not take the "think" switch; leaving it out.')
            this.thinkSupported = false
            continue
          }
          const err = new Error(`${who} HTTP ${res.status}: ${text.slice(0, 200)}`)
          err.retryable = res.status >= 500 || res.status === 429
          throw err
        }
        const data = await res.json()
        const raw = openai ? data?.choices?.[0]?.message?.content : data?.message?.content
        // Some models ("thinking" versions) reason out loud even when told not to: slow, and it eats the answer.
        const thought = Boolean(data?.message?.thinking) || /<\/think>/.test(raw || '')
        if (thought && this.cfg.think === false && !this.warnedThinking) {
          this.warnedThinking = true
          this.log.warn(`${this.target(job.lane).model} keeps "thinking" even with think: false, which makes every answer slow. Use a non-thinking model (e.g. qwen3:4b-instruct or qwen2.5:3b): npm run setup.`)
        }
        const content = stripThinking(raw)
        if (!content) throw Object.assign(new Error(`${who} returned an empty message.`), { retryable: true })
        const parsed = parseJsonLoose(content)
        this.log.debug(`${label}: ${Date.now() - started}ms, ${data.eval_count ?? data.usage?.completion_tokens ?? '?'} tokens${job.lane === 'fast' ? ' (fast model)' : ''}`)
        if (!openai) this.noteTiming(job, data, Date.now() - started)
        return parsed
      } catch (err) {
        if (job.preempted && job.ctrl?.signal.aborted) { job.preempted = false; throw Object.assign(new Error('preempted'), { preempted: true }) }
        if (job.ctrl?.signal.aborted) throw Object.assign(new Error('gave up'), { name: 'AbortError' }) // its deadline passed: no retry
        lastErr = err
        const retryable = err.retryable !== false || err.name === 'TimeoutError' || err.cause?.code === 'ECONNREFUSED'
        if (!retryable || attempt === this.cfg.maxRetries) break
        const wait = 1000 * 2 ** attempt
        this.log.warn(`${label} request failed (${err.message}); retrying in ${wait}ms`)
        await new Promise((r) => setTimeout(r, wait))
      }
    }
    if (lastErr?.cause?.code === 'ECONNREFUSED') {
      throw new Error(openai ? `Cannot reach the LLM API at ${url}.` : `Cannot reach Ollama at ${url}. Is "ollama serve" running?`)
    }
    throw lastErr
  }

  /**
   * Where the time goes, from Ollama's own numbers: one line per decision ("thought 4.1 s: read 820 new tokens, wrote
   * 95"), and a one-time explanation when something fixable is slowing it down (model reloads, the prompt cache wiped
   * by chat replies on the same model, a model spilling onto the CPU).
   */
  noteTiming (job, data, ms) {
    const s = (ns) => (Number(ns) || 0) / 1e9
    const read = data.prompt_eval_count || 0
    const wrote = data.eval_count || 0
    const writeTps = wrote / Math.max(0.001, s(data.eval_duration))
    const lane = this.lanes[job.lane] || {}
    const prev = lane.lastLabel
    lane.lastLabel = job.label
    this.timings ||= { decisions: 0, coldAfterChat: 0, warned: new Set() }
    const t = this.timings
    const warn = (key, text) => { if (!t.warned.has(key)) { t.warned.add(key); this.log.warn(text) } }
    lane.requests = (lane.requests || 0) + 1
    if (s(data.load_duration) > 1.5 && lane.requests > 1) {
      warn('reload', `Ollama had to load the model again (${s(data.load_duration).toFixed(1)} s): something pushed it out of the graphics card. ${this.cfg.fastModel ? 'With two models, set OLLAMA_MAX_LOADED_MODELS=2 and make sure both fit (ollama ps).' : 'Check that nothing else uses Ollama, and that OLLAMA_KEEP_ALIVE / llm.keepAlive is long.'}`)
      // Two models that don't both fit keep pushing each other out: every switch costs a reload and the whole prompt.
      // After the second reload, the main model answers chat too (one model, always loaded, beats two that swap).
      t.reloads = (t.reloads || []).filter((at) => Date.now() - at < 600000).concat(Date.now())
      if (this.cfg.fastModel && !this.fastOff && t.reloads.length >= 2) {
        this.fastOff = true
        this.log.warn(`${this.cfg.fastModel} and ${this.cfg.model} don't both fit on the graphics card, so they keep pushing each other out (each reload costs seconds plus re-reading the whole prompt). Using ${this.cfg.model} for chat as well from now on. To make it permanent: npm run set -- llm.fastModel ""`)
      }
    }
    // Reading the prompt: a 4B model fully on a GTX 1660 Super reads ~1000+ tokens a second; a few hundred means part of
    // it runs on the CPU (or it was just reloaded).
    const readTps = read / Math.max(0.001, s(data.prompt_eval_duration))
    if (read >= 500 && readTps < 350 && s(data.load_duration) < 1.5) warn('slowread', `The model reads prompts at only ${Math.round(readTps)} tokens/s (it should be over 1000 on a 6 GB card): part of it is running on the CPU. Run "ollama ps" while the bot runs: it must say 100% GPU. If two models are loaded, use one (npm run set -- llm.fastModel ""), or lower llm.numCtx.`)
    if (wrote >= 20 && writeTps < 12) warn('cpu', `The model writes only ${writeTps.toFixed(0)} tokens/s: it's probably partly on the CPU. Run "ollama ps" while the bot runs: it should say 100% GPU. A smaller model (npm run setup) fixes that.`)
    if (job.label !== 'decision') return
    t.decisions++
    const cold = read > 1500 && prev && prev !== 'decision'
    if (cold) t.coldAfterChat++
    if (!this.cfg.fastModel && t.coldAfterChat >= 3) {
      warn('evict', 'Chat replies on the same model wipe its memory of the decision prompt, so the next decision reads it all again (seconds each time). Faster: ollama pull qwen3:1.7b, then npm run set -- llm.fastModel qwen3:1.7b (plus setx OLLAMA_MAX_LOADED_MODELS 2 and an Ollama restart), or OLLAMA_NUM_PARALLEL=2.')
    }
    this.log.info(`Thought for ${(ms / 1000).toFixed(1)} s (read ${read} new tokens${cold ? ', the cache was wiped by a chat reply' : ''}, wrote ${wrote}${wrote ? ` at ${writeTps.toFixed(0)}/s` : ''})`)
  }

  /**
   * Load the models before they're needed (an empty chat makes Ollama load a model without answering), so the first
   * decision after joining doesn't also wait for the model to load. Fire and forget.
   */
  warmup () {
    if (this.warmedUp) return
    this.warmedUp = true
    for (const lane of this.cfg.fastModel ? ['main', 'fast'] : ['main']) {
      const { provider, url, model } = this.target(lane)
      if (provider !== 'ollama') continue
      fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, messages: [], keep_alive: this.cfg.keepAlive }), signal: AbortSignal.timeout(120000) })
        .then(() => this.log.debug(`${model} loaded`)).catch(() => {})
    }
  }

  async healthCheck () {
    for (const lane of this.cfg.fastModel ? ['main', 'fast'] : ['main']) await this.checkLane(lane)
  }

  async checkLane (lane) {
    const { provider, url, model } = this.target(lane)
    const what = lane === 'fast' ? 'chat model' : 'model'
    if (provider === 'anthropic') {
      try {
        const api = this.claudeApi()
        const name = await api.check(this.target(lane))
        const limit = Number(this.cfg.spendLimitUsd) || 0
        this.log.info(`Claude API OK, ${what} ${name} (${api.describe(model)}); estimated spend so far $${api.spend.total.usd.toFixed(2)}${limit ? ` of a $${limit} limit` : ''}`)
        if (!PRICES[model]) this.log.warn(`No prices are listed for "${model}" in claude.js, so its cost can't be estimated (and llm.spendLimitUsd can't stop it).`)
      } catch (err) {
        const text = String(err.message || err)
        this.log.warn(/authentication method|api[_ ]?key|401|invalid x-api-key/i.test(text)
          ? 'The Claude API has no working key. Create one at platform.claude.com (API keys), then in a Command Prompt: setx ANTHROPIC_API_KEY <your key>, open a new window and start the bot again.'
          : /404|not_found/i.test(text) ? `The Claude API knows no model "${model}" (try claude-haiku-5-5).` : `Claude API check failed (${text.slice(0, 160)}). The bot will keep trying.`)
      }
      return
    }
    if (provider === 'openai') {
      this.log.info(`Using an OpenAI-compatible API at ${new URL(url).origin}, ${what} ${model}`)
      if (/anthropic\.com/i.test(url)) this.log.warn('Claude through the OpenAI-compatible address does not work with this bot (current Claude models refuse its temperature and JSON mode there, and thinking cannot be turned off). Use: npm run set -- llm.provider anthropic')
      return
    }
    const base = new URL(url).origin
    try {
      const res = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(5000) })
      const data = await res.json()
      const models = (data.models || []).map((m) => m.name)
      const wanted = model.includes(':') ? model : `${model}:latest`
      if (!models.includes(wanted) && !models.includes(model) && !/-cloud$|:cloud$/.test(model)) {
        this.log.warn(`Model "${model}" is not pulled in Ollama. Run: ollama pull ${model}  (available: ${models.join(', ') || 'none'})`)
      } else {
        this.log.info(`Ollama OK at ${base}, ${what} ${model}`)
      }
    } catch (err) {
      this.log.warn(`Ollama health check failed (${err.message}). The bot will keep retrying.`)
    }
  }
}

/** Drop a model's out-loud reasoning ("<think>…</think>", or everything up to a lone "</think>"). */
function stripThinking (text) {
  if (!text) return text
  const end = text.lastIndexOf('</think>')
  return (end === -1 ? text : text.slice(end + '</think>'.length)).trim()
}

/** Parse model output that should be JSON but may be wrapped in fences or prose. */
function parseJsonLoose (text) {
  try { return JSON.parse(text) } catch { /* fall through */ }
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fenced) { try { return JSON.parse(fenced[1]) } catch { /* fall through */ } }
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start !== -1 && end > start) { try { return JSON.parse(text.slice(start, end + 1)) } catch { /* fall through */ } }
  // A model trained for Mindcraft (the Andy models) answers "sentence !command(args)": read that (mindcraft.js).
  const cmd = mindcraft.find(text)
  if (cmd) return { thought: cmd.thought, mindcraft: cmd }
  throw Object.assign(new Error(`Model did not return valid JSON: ${text.slice(0, 120)}`), { retryable: true })
}

// ===========================================================================
// Prompts & response schemas
// ===========================================================================

const EMOTIONS = ['happy', 'excited', 'calm', 'curious', 'bored', 'focused', 'proud', 'amused', 'annoyed',
  'frustrated', 'angry', 'scared', 'nervous', 'sad', 'tired', 'surprised', 'confused', 'determined']

function decisionSchema (toolNames) {
  return {
    type: 'object',
    properties: {
      thought: { type: 'string', description: 'Brief reasoning about the situation and why this action.' },
      emotion: { type: 'string', enum: EMOTIONS },
      emotionIntensity: { type: 'integer', minimum: 1, maximum: 10 },
      goal: { type: 'string', description: 'Your current goal (keep it while still pursuing it; something urgent can come first).' },
      subgoal: { type: 'string', description: 'The step of that goal you are on right now.' },
      goalStatus: { type: 'string', enum: GOAL_STATUSES },
      action: {
        type: 'object',
        properties: { name: { type: 'string', enum: toolNames }, args: { type: 'object' } },
        required: ['name', 'args']
      },
      taskUpdate: {
        type: 'object',
        description: 'How the task you are doing for another player (status.task) is going.',
        properties: { status: { type: 'string', enum: ['none', 'working', 'done', 'gave_up'] }, note: { type: 'string' } },
        required: ['status', 'note']
      }
    },
    required: ['thought', 'emotion', 'emotionIntensity', 'goal', 'subgoal', 'goalStatus', 'action', 'taskUpdate']
  }
}

const PLAYER_EMOTIONS = ['happy', 'friendly', 'excited', 'neutral', 'bored', 'sad', 'annoyed', 'angry', 'scared', 'joking', 'sarcastic', 'unknown']
const PLAYER_INTENTS = ['friendly', 'joking', 'neutral', 'asking_for_help', 'request', 'trading', 'rude', 'threatening', 'apologetic', 'manipulative']

/**
 * First pass over an incoming message: understand it (and reply directly when it isn't a request).
 * Requests get a second pass after the bot has made up its mind — see ChatResponder.flush.
 */
const ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string', description: 'Your chat reply if this is NOT a request (or "" to stay silent).' },
    emotion: { type: 'string', enum: EMOTIONS },
    emotionIntensity: { type: 'integer', minimum: 1, maximum: 10 },
    playerEmotion: { type: 'string', enum: PLAYER_EMOTIONS },
    playerIntent: { type: 'string', enum: PLAYER_INTENTS },
    trustImpact: { type: 'integer', minimum: -10, maximum: 4 },
    likeImpact: { type: 'integer', minimum: -5, maximum: 5 },
    remindsOfTask: { type: 'boolean', description: 'They are reminding you of / asking about something they asked you before.' },
    isRequest: { type: 'boolean', description: 'They are asking you to do something in the game.' },
    request: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: TASK_KINDS },
        description: { type: 'string' },
        item: { type: 'string' },
        count: { type: 'integer' },
        target: { type: 'string' },
        effort: { type: 'string', enum: EFFORTS },
        risk: { type: 'string', enum: RISKS }
      },
      required: ['kind', 'description', 'item', 'count', 'target', 'effort', 'risk']
    },
    rule: {
      type: 'object',
      description: 'Are they telling you NOT to do something, or to ALWAYS do something, from now on?',
      properties: {
        made: { type: 'boolean' },
        kind: { type: 'string', enum: ['forbid', 'require'] },
        what: { type: 'string', description: 'the rule in a few words' },
        acts: { type: 'array', items: { type: 'string', enum: ['break', 'place', 'kill', 'take', 'enter', 'pvp', 'burn', 'chat', 'use', 'other'] } },
        target: { type: 'string', description: 'what it is about: a block, mob, item, player or place ("" = anything)' },
        here: { type: 'boolean', description: 'only around here' }
      },
      required: ['made', 'kind', 'what', 'acts', 'target', 'here']
    },
    promise: {
      type: 'object',
      description: 'Did THEY promise you something?',
      properties: {
        made: { type: 'boolean' },
        kind: { type: 'string', enum: PROMISE_KINDS },
        description: { type: 'string' },
        item: { type: 'string' },
        count: { type: 'integer' },
        withinMinutes: { type: 'integer' }
      },
      required: ['made', 'kind', 'description', 'item', 'count', 'withinMinutes']
    }
  },
  required: ['reply', 'emotion', 'emotionIntensity', 'playerEmotion', 'playerIntent', 'trustImpact', 'likeImpact', 'remindsOfTask', 'isRequest']
}

/**
 * The form for this message: request, rule and promise are only on it when the words could hold one. A small model
 * writes every field it is offered, and those three, empty, were two thirds of the time a reply took.
 */
function analysisSchema (plain) {
  const t = String(plain || '').toLowerCase().replace(/['’]/g, '')
  const { request, rule, promise, ...rest } = ANALYSIS_SCHEMA.properties
  const extra = {
    ...(requests.isQuestion(t) ? {} : { request }),
    ...(/\b(stop|dont|do not|not|no|never|always|only|leave|stay|keep|quit|must|allowed?|off limits|careful|hands off|rules?)\b/.test(t) ? { rule } : {}),
    ...(/\b(i|ill|im|we|well|let me|gonna)\b/.test(t) ? { promise } : {})
  }
  return { ...ANALYSIS_SCHEMA, properties: { ...rest, ...extra } }
}

const MESSAGE_SCHEMA = {
  type: 'object',
  properties: {
    message: { type: 'string', description: 'One short chat message, or "" to stay quiet.' },
    emotion: { type: 'string', enum: EMOTIONS },
    emotionIntensity: { type: 'integer', minimum: 1, maximum: 10 }
  },
  required: ['message', 'emotion', 'emotionIntensity']
}

function personaBlock (p, botName) {
  const list = (arr) => (arr && arr.length ? arr.join(', ') : 'none')
  const lines = [
    `You are ${p.name || botName} (username "${botName}"), a player on a Minecraft Java Edition survival server.`,
    p.description,
    `Personality traits: ${list(p.traits)}.`,
    `Speaking style: ${p.speakingStyle}. Write in ${p.language}.${p.lowercase ? ' Always type in lowercase.' : ''}`,
    `Likes: ${list(p.likes)}. Dislikes: ${list(p.dislikes)}.`
  ]
  if (p.quirks?.length) lines.push(`Quirks: ${list(p.quirks)}.`)
  if (p.catchphrases?.length) lines.push(`Catchphrases (rarely, only when they truly fit; most messages should use none): ${p.catchphrases.map((c) => `"${c}"`).join(', ')}.`)
  if (p.ambitions?.length) lines.push(`Long-term ambitions: ${list(p.ambitions)}.`)
  lines.push(p.admitsBeingBot
    ? 'Stay in character as a player. If someone sincerely asks whether you are a bot or an AI, be honest about it (casually, in character).'
    : 'Stay in character as a player and do not bring up being an AI.')
  lines.push(HUMAN_VOICE)
  return lines.join('\n')
}

/** Shared rule: sound like a person, especially when saying no. */
const HUMAN_VOICE = 'You talk like a real person in game chat, never like an assistant or a bot: no "I cannot", "I am unable to", ' +
  '"I\'m not allowed", "as an AI", "my instructions". When you don\'t want to do something you say it the way people do — an excuse, a joke, ' +
  'a counter-offer, a blunt "nah", or calling someone out — coloured by your mood and how you feel about that person. Never use emojis.'

function chatPolicy (mode) {
  switch (mode) {
    case 'silent': return 'You cannot use chat at all right now.'
    case 'respond': return 'Replies to other players are handled for you automatically. Focus on playing; do not start conversations.'
    default: return 'You may occasionally use chatMessage to say something natural, but mostly play the game. Never spam or repeat yourself.'
  }
}

/** The "how you think" block: skill level + configurable mind. */
/** "42 minutes" or "3 days (61 minutes)": how long a one-life run lasted. */
function fmtRun (r) {
  const m = `${r.minutes} minute${r.minutes === 1 ? '' : 's'}`
  return r.days ? `${r.days} day${r.days === 1 ? '' : 's'} (${m})` : m
}

function mindBlock (agent) {
  const m = agent.config.mind
  const intel = agent.intelligence
  const lines = [`## How you think\nSkill: ${intel.label}. ${intel.mindset()}`]
  if (intel.cfg.learn && intel.baseIndex < 7) lines.push('You get better with experience; "What you\'ve learned" is knowledge you picked up yourself.')
  if (agent.reflexes && agent.config.reflexes.enabled) lines.push(agent.reflexes.summary())
  if (m.thinkLike) lines.push(`Think and play like ${m.thinkLike}.`)
  const styles = {
    survivalist: 'You focus on staying alive and self-sufficient: food, shelter, safety first.',
    builder: 'You love building: you spend your time gathering materials and constructing things.',
    explorer: 'You love exploring: new biomes, caves and structures pull you along.',
    fighter: 'You seek out fights and gear up for combat.',
    helper: 'You like helping other players and working together.',
    trader: 'You care about trading and collecting valuables (emeralds, diamonds, villagers).',
    miner: 'You love mining: caves, ores and big tunnels.'
  }
  if (styles[m.playstyle]) lines.push(styles[m.playstyle])
  const pr = Object.entries(m.priorities || {}).filter(([, v]) => v !== 1).map(([k, v]) => `${k} ${v > 1 ? 'matters a lot' : v <= 0 ? "doesn't matter to you" : 'matters less'}`)
  if (pr.length) lines.push(`Priorities: ${pr.join(', ')}.`)
  if (agent.oneLife?.()) lines.push('You play on ONE life (hardcore): if you die, the run has failed. You never want to die, and you are good at not dying: you eat before you are hungry, keep armour on and a shield up, never dig straight down, never fight hurt, leave a fight you are not clearly winning, and sleep or dig in at night. That is care, not fear: you still fight what you can beat and go where the game takes you, prepared.')
  else if (m.riskTolerance <= 0.25) lines.push('You are very careful and avoid unnecessary risks.')
  else if (m.riskTolerance >= 0.75) lines.push('You take big risks for big rewards.')
  for (const l of agent.together?.modeLines() || []) lines.push(l) // companion, rival, hunter... (modes.js)
  if (m.curiosity >= 0.75) lines.push('You are very curious: odd noises and unexplored places draw you in.')
  else if (m.curiosity <= 0.25) lines.push("You don't go poking around things that don't concern you.")
  if (m.instructions?.length) lines.push(`Always: ${m.instructions.map((x) => `\n- ${x}`).join('')}`)
  return lines.join('\n')
}

/** Filled-in decisions, so small models see the key order and that args are never empty. Several different ones (picked per bot name, so the prompt stays cacheable): a single "chop oak logs" example made small models copy it forever. */
const DECISION_EXAMPLES = [
  { thought: 'I have a wooden pickaxe and stone is right here, so I stock up on cobblestone.', goal: 'get stone tools', subgoal: 'mine 8 cobblestone', goalStatus: 'working', action: { name: 'mineBlock', args: { blockType: 'cobblestone', count: 8 } }, next: [{ name: 'craftItem', args: { itemName: 'stone_pickaxe', count: 1 } }], taskUpdate: { status: 'none', note: '' }, emotion: 'focused', emotionIntensity: 5 },
  { thought: 'I have coal and sticks, and caves are dark, so I make torches before going down.', goal: 'explore caves', subgoal: 'make torches', goalStatus: 'working', action: { name: 'craftItem', args: { itemName: 'torch', count: 4 } }, next: [{ name: 'explore', args: { distance: 32 } }], taskUpdate: { status: 'none', note: '' }, emotion: 'calm', emotionIntensity: 4 },
  { thought: 'Nothing useful around here, so I head somewhere new to find ore.', goal: 'find iron', subgoal: 'explore east', goalStatus: 'working', action: { name: 'explore', args: { direction: 'east', distance: 32 } }, next: [], taskUpdate: { status: 'none', note: '' }, emotion: 'curious', emotionIntensity: 5 },
  { thought: 'Iron ore is visible a few blocks away and I have a stone pickaxe.', goal: 'get iron tools', subgoal: 'mine iron ore', goalStatus: 'working', action: { name: 'mineBlock', args: { blockType: 'iron_ore', count: 3 } }, next: [], taskUpdate: { status: 'none', note: '' }, emotion: 'excited', emotionIntensity: 6 },
  { thought: 'I want an iron pickaxe; obtainItem handles the ore, the furnace and the crafting for me.', goal: 'get iron tools', subgoal: 'get an iron pickaxe', goalStatus: 'working', action: { name: 'obtainItem', args: { itemName: 'iron_pickaxe', count: 1 } }, next: [], taskUpdate: { status: 'none', note: '' }, emotion: 'determined', emotionIntensity: 6 },
  { thought: "I'm getting hungry and there are cows nearby, so I get some proper food.", goal: 'stay fed', subgoal: 'cook some meat', goalStatus: 'working', action: { name: 'obtainItem', args: { itemName: 'food', count: 4 } }, next: [], taskUpdate: { status: 'none', note: '' }, emotion: 'calm', emotionIntensity: 4 }
]
const EXAMPLE_NOTE = 'That is only a format example. Choose your action from your own state, inventory and goals, never from the example.'

function decisionExample (agent, lean = false) {
  const name = String(agent?.bot?.username || '')
  let h = 0
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0
  const base = DECISION_EXAMPLES[h % DECISION_EXAMPLES.length]
  // "choose" right after the thought: the number of one of the good options it's given (0 = its own action below).
  const ex = { thought: base.thought, choose: 0, ...base }
  if (lean) { delete ex.emotion; delete ex.emotionIntensity; delete ex.taskUpdate } // ~35 fewer tokens to generate every turn
  return JSON.stringify(ex)
}

/** Use the short decision prompt? ('auto': for local models up to ~8B, which read prompts slowly.) */
function usesCompactPrompt (config) {
  const v = config.llm.compactPrompt
  if (typeof v === 'boolean') return v
  const size = String(config.llm.model).match(/(\d+(?:\.\d+)?)b\b/i)
  return config.llm.provider !== 'openai' && Boolean(size) && Number(size[1]) <= 8
}

/** The same rules as the full prompt, said in a third of the words. */
function buildCompactDecisionPrompt (agent, toolDocs) {
  const { personality, config } = agent
  return `${personaBlock(personality, agent.bot.username)}

${mindBlock(agent)}

## How you play
- Each turn: you get the state JSON and choose ONE action; its result comes next turn. Use exact coordinates, names and entity ids from the state, never invented ones. If an action failed, read the error and try something different.
- Keep "thought" under 12 words (every word you write costs time). Play like a real survival player: wood → tools → stone → ores, food, armor, shelter. It's your game: never stand around waiting for a task or for someone to tell you what to do; work on your goal (wait only when someone asked you to, or to sit out danger). Once you have enough of something (status.hints says when), move on to the next step; never keep collecting what you already have plenty of. Eat when hungry, avoid lava, deep falls and status.dangerZonesNearby, be careful at night, sleep in beds. Your body handles falls, lava and sudden hits by itself.
- status.task is something you agreed to do for a player: work on it (items are handed over automatically once you have enough). taskUpdate.status: working, done (non-item tasks), gave_up (with a note) or none.
- Goals (status.goals): overall → long-term → current goal → steps. Aim each action at the current step. Report goal, subgoal (the step you're on) and goalStatus: working, subgoal_done, goal_done, blocked or new_goal (you changed your mind; not for goals set for you). Urgent things are detours: name them as the goal with "working".
- Your senses are realistic: you only know what's in nearbyEntities and status.senses. Odd sounds with nobody around → be careful and check it out.
- status.threats sizes up each creature you see: its danger to you with your gear and health, whether fighting it is worth it, and a verdict (fight / hunt / avoid / flee / leave). Go with it unless you have a good reason: don't pick fights that aren't worth it, and don't run from ones you'd easily win.
- Be a good guest: don't break other players' builds, never take from someone's private chest (inspectContainer tells you whose it is), follow rules on signs and in chat.
- People: nearbyEntities shows your trust in each player and how they seem. Generous with friends, guarded with strangers, keep away from people who hurt you. Fight players only if they attack you or ask for a duel (sparring: true).
- places: what you remember that fits this moment. alsoRemember: names of other places you know; goBackTo walks to any of them (also "home", "surface", "back"), recall {about} tells you more about one thing. Go to what you already know before you search or gather again.
- layout tells you the shape of the place (outdoors/underground, blocked sides, drop-offs, doors, darkness). Walking uses doors by itself and only digs through natural blocks when there's no easier way, never through other players' builds.
- Items on the ground: nearbyEntities shows "pickUp: take/leave" with a reason (whose it is, junk, danger). collectDrops follows that; don't grab other players' things.
- To get an item (tools, armor, food, torches, materials), use obtainItem: it does the whole chain itself (wood, tools, mining, crafting, smelting, hunting) much faster than you choosing each step. Use mineBlock/craftItem only for a single specific step.
- Your feelings (status.feelings) colour how you play. Building: planBuilding with your own idea, then build. Unsure how something works: knowledge.
- ${chatPolicy(config.chat.mode)}${config.server.platform === 'bedrock' ? "\n- You're on a Bedrock bridge: no breaking blocks, chests or crafting." : ''}
- "thought": one short sentence.

## Actions
${toolDocs}

## Answer
ONLY a JSON object, keys in this order. Think first, then pick the action, then fill in ALL its arguments (from the list above):
${decisionExample(agent, true)}
${EXAMPLE_NOTE}
"choose": when the turn lists good options, the number of the one you take (its action is filled in for you); 0 when you do something else. Most turns one of them is right.
"next": up to 2 follow-up actions you are SURE you will do right after this one (they run without asking you again); [] when unsure. Optional extras, only when they change: "queue" (up to 3 things you want to do later: [{"goal":"short text","priority":1-10}]; the engine keeps a backlog and does the most important first), "emotion" (one of ${EMOTIONS.join(', ')}) with "emotionIntensity" 1-10, and "taskUpdate" (only if status.task exists).`
}

/**
 * The system prompt for a model fine-tuned on the bot's own decisions (llm.trained, TRAINING.md): it has learned the
 * rules and the answer format, so it only needs who it is and which actions exist now. ~400 tokens instead of ~2,600,
 * which is most of the reading time on a small graphics card.
 */
function buildTrainedPrompt (agent, toolNames) {
  const p = agent.personality || {}
  const level = safe(() => agent.intelligence.name) || agent.config.intelligence?.level || ''
  return observe.trainedPrompt({ name: agent.bot.username, level, description: p.description, toolNames })
}

function buildDecisionPrompt (agent, toolDocs) {
  const { personality, config } = agent
  if (usesCompactPrompt(config)) return buildCompactDecisionPrompt(agent, toolDocs)
  return `${personaBlock(personality, agent.bot.username)}

${mindBlock(agent)}

## How you play
- Each turn you get your current state as JSON and choose exactly ONE action. You'll see its result next turn.
- Keep "thought" under 20 words. Play like a thoughtful human survival player: punch trees → craft planks, sticks, a crafting table and tools → mine stone and ores → get food, armor and shelter. It's your game: never stand around waiting for a task or for someone to tell you what to do; work on your goal (wait only when someone asked you to, or to sit out danger). Move on to the next step as soon as you have enough of something (status.hints tells you); don't keep gathering what you already have plenty of. Pursue your goal and ambitions, but stay flexible.
- Use exact coordinates, block names and entity ids from the state. Never invent ids or coordinates you have not seen.
- Read recentActions: if an action failed, understand the error code and try something different instead of repeating it.
- If a player asked you for something and you agreed (see status.task / recentChat), prioritise it.
- Goals (status.goals): an overall goal → long-term goals → your current goal → its steps. Choose actions that move the current step forward, and keep the bigger goals in mind. Each turn report "goal" (your current goal), "subgoal" (the step you're on) and "goalStatus": working, subgoal_done (you just finished that step), goal_done (the whole current goal is finished), blocked (you can't make progress — say why in thought) or new_goal (you've changed your mind and are dropping the current goal for this one; not for goals set for you). Urgent things (danger, hunger, nightfall, a player's task) come first: just name them as your goal with "working" — that's a detour, and you get back to the current goal afterwards (status.goals.detour). The planner keeps the bigger goals up to date; you can still change your own whenever you want.
- Survive: eat when hungry, avoid lava, deep falls and status.dangerZonesNearby, fight or flee from hostile mobs, be careful at night.
- places: what you remember that fits this moment. alsoRemember: names of other places you know; goBackTo walks to any of them (also "home", "surface", "back"), recall {about} tells you more about one thing. Go to what you already know before you search or gather again.
- layout tells you the shape of the place (outdoors/underground, blocked sides, drop-offs, doors, darkness). Walking uses doors by itself and only digs through natural blocks when there's no easier way, never through other players' builds.
- Items on the ground: nearbyEntities shows "pickUp: take/leave" with a reason (whose it is, junk, danger). collectDrops follows that; don't grab other players' things.
- To get an item (tools, armor, food, torches, materials), use obtainItem: it does the whole chain itself (wood, tools, mining, crafting, smelting, hunting) much faster than you choosing each step. Use mineBlock/craftItem only for a single specific step.
- Use the game's systems: smelt ores and cook food (smeltItem), store loot in chests, sleep in a bed at night, open doors, fish, and useItem for potions, pearls, buckets, bone meal and the like. If you're unsure how something works or how to get an item, use knowledge — but you only know what a player of your skill knows; otherwise experiment or ask.
- Your senses are realistic: nearbyEntities is what you can see or hear ("perceived" says how; "last seen" means it went out of sight). status.senses lists sounds and particles; "source unseen" means you can't see what made it. If something sounds wrong (footsteps, a chest opening, mining, with nobody visible), be cautious and check it out — less so if you know other players are around.
- status.threats sizes up each creature you see: its danger to you with your gear and health, whether fighting it is worth it (drops you want, food, it will chase you anyway, protecting someone) or not (neutral mobs you'd only provoke, animals you don't need, protected farms and pets), and a verdict (fight / hunt / avoid / flee / leave). Go with it unless you have a good reason: don't pick fights that aren't worth it, and don't run from ones you'd easily win.
- Name tags: you know who a player is only from their name tag ("unknown player" = you can't read it — they're invisible, too far, or their tag is hidden). Tags show through walls unless the player sneaks, so "name tag through wall" means you know they're there. A nameTag field shows ranks or prefixes like [Admin] and the names of named mobs and pets; "tamed" means it has a collar (someone's pet).
- Read signs (status.signs, readSigns): they tell you whose place it is, rules, and directions. Chests: inspectContainer tells you whose chest it is (yours, community, someone's private chest, unlooted or looted loot chest). Never take from other players' private chests; loot chests and community chests are fine (take fairly from community ones).
- On other people's servers be a good guest: don't break or dig through other players' builds, don't take their things, and follow any rules you see in chat or on signs.
- Fights: attackTarget already uses your whole kit (status.combatKit) — bows at range, axe vs shields, mace + wind charges, potions, golden apples, totems. Carry good stuff before risky trips.
- Building: when you want a home, base or lookout, use planBuilding with your own concept (what YOU would like, fitting the place), then build repeatedly; gather what it says is missing. status.building shows progress.
- People: each player in nearbyEntities has your trust in them and how they seem. Be generous with friends (giveItem, help them), polite but guarded with strangers, and keep your distance from people who hurt you. You may fight players who attack you; never attack someone just because you dislike them. Accept a duel only when a player asks for one (attackTarget with sparring: true).
- Your feelings (status.feelings) should colour how you play: scared → careful, angry → blunt and aggressive, happy → social and generous, bored → go do something new.
- status.task is something you agreed to do for another player. Work on it (gather/craft: mineBlock, craftItem, smeltItem…; the hand-over happens automatically when you have enough). Take care of urgent needs first. If it's done (for non-item tasks) set taskUpdate.status "done"; if you honestly don't want to keep going — it's dragging on, or you have something you need or want to do — set "gave_up" with a short note. Otherwise "working" (or "none" if you have no task).
- status.queuedTasks are things you said you'd do later.
- ${chatPolicy(config.chat.mode)}${config.server.platform === 'bedrock' ? "\n- You joined through a Bedrock bridge: you can't break blocks or use inventories or chests here. Explore, socialise, follow, fight, use items and place blocks instead." : ''}
- Keep "thought" to one or two sentences. "emotion" is how you genuinely feel right now as this character.

## Available actions
${toolDocs}

## Response format
Reply with ONLY a JSON object, no other text, keys in this order (think first, then the action with ALL its arguments filled in), e.g.:
${decisionExample(agent)}
${EXAMPLE_NOTE}
"choose": when the turn lists good options, the number of the one you take (its action is filled in for you); 0 when you do something else. Most turns one of them is right.
"next": up to 2 follow-up actions you are SURE you will do right after this one (they run without asking you again); [] when unsure.
"queue": optional, up to 3 things you want to do later: [{"goal":"short text","priority":1-10}] (the engine keeps a backlog and does the most important first).
emotion is one of: ${EMOTIONS.join(', ')}. goalStatus: working|subgoal_done|goal_done|blocked|new_goal. taskUpdate.status: none|working|done|gave_up.`
}

/** The real decision system prompt for a config, without a running bot (the doctor times it). */
function sampleDecisionPrompt (config) {
  const agent = {
    config,
    personality: loadPersonality(config.personality),
    bot: { username: config.server.username || 'Wanderer' },
    intelligence: new Intelligence(() => config.intelligence, {})
  }
  return buildDecisionPrompt(agent, describeToolList(Object.keys(ACTIONS), usesCompactPrompt(config)))
}

/** Compact one-line status used by the chat-oriented prompts. */
function briefStatus (state) {
  if (!state) return 'unknown'
  const s = state.self
  const inv = Object.entries(state.inventory.items).slice(0, 8).map(([k, v]) => `${k} x${v}`).join(', ') || 'empty'
  const near = state.nearbyEntities.filter((e) => e.kind !== 'item').slice(0, 5).map((e) => `${e.name} (${e.distance}m)`).join(', ') || 'nobody'
  return `At ${s.position.x}, ${s.position.y}, ${s.position.z} (${state.world.phase}${state.world.raining ? ', raining' : ''}${state.world.biome ? `, ${state.world.biome}` : ''}). ` +
    `Health ${s.health}/20, food ${s.food}/20. Holding ${state.equipment.hand || 'nothing'}. Doing: ${state.status.currentAction || 'nothing'}. ` +
    `Goal: ${state.status.goal || 'none'}${state.status.goals?.currentGoalServes ? ` (toward: ${state.status.goals.currentGoalServes})` : ''}.${state.status.task ? ` Doing for ${state.status.task.for}: ${state.status.task.what}${state.status.task.progress ? ` (${state.status.task.progress})` : ''}.` : ''} Inventory: ${inv}. Nearby: ${near}.`
}

/** Emoji and their glue: pictographs, flags, skin tones, joiners, variation selectors, keycaps. */
const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u200D\uFE0E\uFE0F\u20E3]/gu

/** "sorry", "stop", "truce", "i give up"... — someone asking to end a fight. */
const TRUCE = /\b(sorry|sry|my bad|truce|peace|stop|i give up|i surrender|gg|chill|calm down|ok ok|didn'?t mean|mb|im done|i'?m done|enough)\b/i
const clamp01 = (x) => Math.max(0, Math.min(1, x))

// ===========================================================================
// ChatManager — the single gate every outgoing message passes through
// ===========================================================================

/** Which message categories each chat mode allows. 'system' (owner command acks) is always allowed. */
const CHAT_PERMISSIONS = {
  silent: [],
  respond: ['reply'],
  unprompted: ['unprompted', 'reaction', 'tool'],
  both: ['reply', 'unprompted', 'reaction', 'tool']
}

class ChatManager {
  constructor (agent) {
    this.agent = agent
    this.sentTimes = []
    this.lastSentAt = 0
    this.recentSelf = []
    this.queue = Promise.resolve()
  }

  get cfg () { return this.agent.config.chat }

  allows (category) {
    if (category === 'system') return true
    const mode = this.cfg.mode
    if (category === 'reaction' && mode === 'respond' && this.cfg.reactionsInRespondMode) return true
    return (CHAT_PERMISSIONS[mode] || []).includes(category)
  }

  /** Public chat allowed here? (chat.publicChat: auto = not on public server networks) */
  publicAllowed () {
    const v = this.cfg.publicChat
    if (v === true || v === 'true') return true
    if (v === false || v === 'false') return false
    return !safe(() => this.agent.network?.isNetwork())
  }

  /** Queue a message. Resolves to the text actually sent, or null if it was blocked. */
  send (text, category = 'tool', opts = {}) {
    if (opts.now) return this.deliver(text, category, { ...opts, exact: true }) // past the queue: a countdown keeps time
    const job = this.queue.then(() => this.deliver(text, category, opts))
    this.queue = job.catch(() => {})
    return job
  }

  sanitize (text) {
    const p = this.agent.personality
    let msg = String(text ?? '')
      .replace(/[\u0000-\u001f\u007f§]/g, ' ') // control chars & formatting codes get you kicked
      .replace(EMOJI, '') // players type words, not emoji (and Minecraft shows most of them as boxes)
      .replace(/\s+([!?.,])/g, '$1')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^["'`]+|["'`]+$/g, '') // models love to wrap messages in quotes
      .trim()
    const names = [this.agent.bot.username, p.name].filter(Boolean)
    for (const n of names) msg = msg.replace(new RegExp(`^<?${escapeRegex(n)}>?:\\s*`, 'i'), '')
    msg = msg.replace(/^\/+/, '') // never let the LLM run server commands
    if (p.lowercase) msg = msg.toLowerCase()
    const max = this.cfg.maxMessageLength
    if (msg.length > max) {
      const cut = msg.slice(0, max)
      msg = (cut.lastIndexOf(' ') > max * 0.6 ? cut.slice(0, cut.lastIndexOf(' ')) : cut).trim()
    }
    return msg
  }

  /** exact: said as it is, even if it was said a moment ago (a countdown, a score). hurry: typed on the run (where someone is). */
  async deliver (text, category, { whisperTo, fallback, exact = false, hurry = false } = {}) {
    const { bot, log, memory } = this.agent
    if (!this.allows(category)) { log.debug(`chat (${category}) blocked by mode "${this.cfg.mode}": ${text}`); return null }
    if (!bot?.entity) return null

    let msg = this.sanitize(text)
    if (!msg) return null
    if (category !== 'system' && ROBOTIC.test(msg)) {
      // Small models slip into assistant-speak when refusing; swap in a human line instead.
      const lines = fallback || this.agent.personality.fallbackRefusals || []
      log.debug(`robotic phrasing replaced: ${msg}`)
      if (!lines.length || category !== 'reply') return null
      msg = this.sanitize(pick(lines))
    }

    // In a fight nobody types paragraphs.
    const danger = this.agent.dangerLevel()
    if (danger === 'high' && category !== 'system') {
      if (category === 'unprompted') return null
      if (!hurry) msg = shortenForDanger(msg, this.cfg.danger.maxChars)
      if (!msg) return null
    }

    const now = Date.now()
    this.sentTimes = this.sentTimes.filter((t) => now - t < 60000)
    if (category !== 'system' && this.sentTimes.length >= this.cfg.maxMessagesPerMinute) {
      log.debug(`chat rate limit hit, dropped: ${msg}`)
      return null
    }
    if (!exact && this.recentSelf.some((r) => r.text === msg.toLowerCase() && now - r.at < 120000)) {
      log.debug(`chat duplicate dropped: ${msg}`)
      return null
    }

    const gap = this.cfg.minSecondsBetweenMessages * 1000 - (now - this.lastSentAt)
    if (gap > 0 && !exact) {
      // Spontaneous chatter is optional — drop it rather than queueing a backlog.
      if (category === 'unprompted') return null
      await sleep(gap)
    }
    if (this.cfg.typingCharsPerSecond > 0 && category !== 'system') {
      // The chat box is open: the bot stands still while it types (quickly, if it's in danger).
      const ms = Math.min(danger === 'high' || hurry ? 700 : 6000, (msg.length / this.cfg.typingCharsPerSecond) * 1000)
      if (this.cfg.stopToType && this.agent.executor) await this.agent.executor.pauseFor(ms)
      else await sleep(ms)
    }
    if (!bot.entity) return null // disconnected while "typing"

    // Voice first: in the game's voice chat when they talked to it there (or its owner is in earshot), on the voice
    // page when its owner listens there; typed otherwise.
    const owners = (this.agent.config.behavior.owners || []).map((o) => o.toLowerCase())
    const toOwner = whisperTo && owners.includes(String(whisperTo).toLowerCase())
    const voice = this.agent.voice
    const lastSpeaker = memory.chat.filter((c) => !c.self).at(-1)?.from
    const route = voice?.route(whisperTo || lastSpeaker)
    if (route === 'svc') {
      voice.sayInGame(msg).catch((err) => log.warn(`Voice chat speech failed: ${err.message}`))
      this.lastSentAt = Date.now()
      this.recentSelf.push({ text: msg.toLowerCase(), at: this.lastSentAt })
      if (this.recentSelf.length > 10) this.recentSelf.shift()
      memory.addChat(bot.username, msg, { self: true })
      log.chat(`(said in voice chat${whisperTo || lastSpeaker ? ` to ${whisperTo || lastSpeaker}` : ''}) <${bot.username}> ${msg}  [${category}]`)
      return msg
    }
    if (voice?.active() && (toOwner || (!whisperTo && !this.publicAllowed()))) {
      voice.say(msg).catch(() => {})
      this.lastSentAt = Date.now()
      this.recentSelf.push({ text: msg.toLowerCase(), at: this.lastSentAt })
      if (this.recentSelf.length > 10) this.recentSelf.shift()
      memory.addChat(bot.username, msg, { self: true, whisper: true })
      log.chat(`(said aloud${whisperTo ? ` to ${whisperTo}` : ''}) <${bot.username}> ${msg}  [${category}]`)
      return msg
    }
    // On a public network it doesn't chat in public: privately to whoever it answers, or not at all.
    if (!whisperTo && !this.publicAllowed() && category !== 'system') {
      log.debug(`kept quiet in public chat: ${msg}`)
      return null
    }

    try {
      if (whisperTo) bot.whisper(whisperTo, msg)
      else bot.chat(msg)
    } catch (err) {
      log.warn(`Failed to send chat: ${err.message}`)
      return null
    }
    this.lastSentAt = Date.now()
    this.sentTimes.push(this.lastSentAt)
    this.recentSelf.push({ text: msg.toLowerCase(), at: this.lastSentAt })
    if (this.recentSelf.length > 10) this.recentSelf.shift()
    memory.addChat(bot.username, msg, { self: true, whisper: Boolean(whisperTo) })
    if (whisperTo) memory.lastTalkedWith.set(whisperTo, this.lastSentAt)
    log.chat(`${whisperTo ? `(to ${whisperTo}) ` : ''}<${bot.username}> ${msg}  [${category}]`)
    return msg
  }
}

/** Cut a message down to what you'd type mid-fight: the first few words. */
function shortenForDanger (msg, maxChars) {
  if (msg.length <= maxChars) return msg
  // Keep the first natural chunk ("hey whats up"), else the first few words.
  const first = msg.split(/[,.;:!?]| - /)[0].trim()
  if (first && first.length <= maxChars) return first
  return msg.split(' ').slice(0, 3).join(' ').slice(0, maxChars)
}

/** Assistant-style phrasing that no real player would type. */
const ROBOTIC = /\b(as an ai|language model|i('m| am) (unable|not able|not permitted|not allowed) to|i (cannot|can't) (comply|assist|fulfill|help with that)|i must (decline|refuse)|my (programming|instructions|guidelines)|i apologi[sz]e,? but)\b/i

function escapeRegex (s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const randomBetween = (min, max) => min + Math.random() * (max - min)
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)]

// ===========================================================================
// ChatResponder — incoming chat, replies, task requests and owner commands
// ===========================================================================

/** Common plugin chat/whisper formats. Returns { user, msg, whisper } or null. */
function parsePluginChat (text, extra = []) {
  const t = String(text).replace(/§./g, '').trim()
  for (const re of extra) {
    const m = t.match(re)
    if (m?.groups?.user && m.groups.msg) return { user: m.groups.user, msg: m.groups.msg, whisper: Boolean(m.groups.whisper) }
  }
  const N = '([.*]?[A-Za-z0-9_]{2,16})' // Floodgate (Bedrock) players get a "." or "*" prefix
  let m = t.match(new RegExp(`^\\[?${N}\\s*(?:->|→|»)\\s*(?:me|you)\\]?\\s*:?\\s+(.+)$`, 'i')) || t.match(new RegExp(`^${N} whispers(?: to you)?:\\s+(.+)$`, 'i')) || t.match(new RegExp(`^From ${N}:\\s+(.+)$`, 'i'))
  if (m) return { user: m[1], msg: m[2], whisper: true }
  m = t.match(new RegExp(`^(?:\\[[^\\]]{1,24}\\]\\s*)*<${N}>\\s+(.+)$`)) ||
    t.match(new RegExp(`^(?:\\[[^\\]]{1,24}\\]\\s*)*(?:[^\\s:]{1,16}\\s)?${N}\\s*(?:»|>>|:|\\|)\\s+(.+)$`))
  return m ? { user: m[1], msg: m[2], whisper: false } : null
}

const WHERE_ASK = ['where are you?', 'where u at', 'cant see you, where are you?']
const URGENT = /\b(help|run|behind you|watch out|look out|creeper|danger|stop|wait|duck)\b/i

class ChatResponder {
  constructor (agent) {
    this.agent = agent
    this.pending = []
    this.timer = null
    this.postponed = [] // messages we couldn't answer mid-fight
    this.postponeTimer = null
  }

  /** Answer later, once it's safe (or after a minute and a half regardless). */
  postpone (batch) {
    this.postponed.push(...batch)
    if (this.postponeTimer) return
    const since = Date.now()
    this.postponeTimer = setInterval(() => {
      if (this.agent.dangerLevel() === 'high' && Date.now() - since < 90000) return
      clearInterval(this.postponeTimer)
      this.postponeTimer = null
      const later = this.postponed.splice(0)
      this.pending.unshift(...later)
      this.delayed = true
      this.flush().catch((err) => this.agent.log.warn(`Reply failed: ${err.message}`))
    }, 2000)
  }

  /** Prompt line about being in danger (or about answering late). */
  dangerNote () {
    const { level, reason } = this.agent.dangerInfo()
    if (level === 'high') return `You're in danger right now (${reason}). You can only type 1-3 words — like "busy", "not now", "help!", "one sec" — or "".`
    if (this.delayed) return 'You couldn\'t answer right away because you were in danger. It\'s safe now; you can mention that briefly if it fits.'
    return ''
  }

  get cfg () { return this.agent.config.chat }

  /** owner > admin > player, with the console counting as an owner. */
  roleRank (username) {
    return { player: 0, admin: 1, owner: 2 }[this.agent.social.role(username)]
  }

  canUseCommand (username, cmd) {
    const needed = this.agent.config.commands.permissions[cmd] || 'owner'
    return this.roleRank(username) >= { admin: 1, owner: 2 }[needed]
  }

  isAddressed (username, message, whisper) {
    if (whisper) return true
    const { bot, personality, memory } = this.agent
    // Bedrock players via Floodgate get a prefix (".Gamertag"): match the name with or without it.
    const words = [bot.username, bot.username?.replace(/^[^A-Za-z0-9_]+/, ''), personality.name, ...(personality.nicknames || [])].filter(Boolean)
    if (words.some((w) => new RegExp(`(^|[^A-Za-z0-9_])${escapeRegex(w)}($|[^A-Za-z0-9_])`, 'i').test(message))) return true
    const last = memory.lastTalkedWith.get(username)
    if (last && Date.now() - last < this.cfg.conversationWindowSec * 1000) return true
    // Nobody else to talk to, or standing right next to us: it's for us.
    const others = Object.keys(bot.players).filter((n) => n !== bot.username && n !== username)
    if (!others.length) return true
    const e = bot.players[username]?.entity
    return Boolean(e && bot.entity && e.position.distanceTo(bot.entity.position) < 12)
  }

  onMessage (username, message, { whisper = false } = {}) {
    const { bot, memory, log, config } = this.agent
    if (!username || username === bot.username) return
    // Newer servers can deliver the same line twice (chat event + system message): handle it once.
    const key = `${username}|${message}`
    if (this.lastLine?.key === key && Date.now() - this.lastLine.at < 2000) return
    this.lastLine = { key, at: Date.now() }
    log.chat(`${whisper ? '(whisper) ' : ''}<${username}> ${message}`)
    if (this.cfg.ignore.map((i) => i.toLowerCase()).includes(username.toLowerCase())) return
    memory.addChat(username, message, { whisper })

    // !commands from people allowed to use them. Everyone else's "!stop" is just chat.
    const prefix = config.behavior.commandPrefix
    if (prefix && message.startsWith(prefix)) {
      const cmd = message.slice(prefix.length).trim().split(/\s+/)[0]?.toLowerCase() || 'help'
      if (this.roleRank(username) > 0 && this.canUseCommand(username, cmd)) {
        this.handleCommand(username, message.slice(prefix.length).trim(), whisper).catch((err) => log.warn(`Command failed: ${err.message}`))
        return
      }
    }

    // What it means in plain words ("yo u tryna 1s fr" → "do you want to 1v1 for real"): the rules read this one.
    const plain = this.plain(message)
    const addressed = this.isAddressed(username, message, whisper)
    const together = this.agent.together
    safe(() => together?.overhear(username, plain)) // where people live, what places are called, where they say they are
    // A duel, the manhunt: answered on the spot, by the rules of the game being played (together.js).
    if (safe(() => together?.onChat(username, plain, { whisper, addressed }))) {
      memory.lastTalkedWith.set(username, Date.now())
      this.lookAtSpeaker(username)
      return
    }

    // Someone we're fighting asks to stop: decide right now, not after a slow LLM round trip.
    if (!this.agent.fairGame?.(username) || together?.isRival(username)) this.agent.brain?.considerTruce(username, message)

    // Players can teach it things ("you need an iron pickaxe for diamonds").
    if (!this.agent.social.isHostile(username)) this.agent.learnFacts(message, username, 0.35)

    // Its owner asks "show me how...": explain it step by step while doing it (explain.js).
    const isOwnerHere = this.agent.social.role(username) === 'owner'
    if (isOwnerHere && SHOW_ME.test(message) && this.isAddressed(username, message, whisper) && this.agent.executor?.availableTools().includes('explainAndShow')) {
      this.lookAtSpeaker(username)
      memory.lastTalkedWith.set(username, Date.now())
      this.agent.brain.queueAction({ name: 'explainAndShow', args: { topic: message, playerName: username } }, `${username} asked me to explain: ${message}`)
      this.agent.executor.abort('explaining something', { quiet: true })
      return
    }

    if (!this.agent.chat.allows('reply')) return
    let respond = false
    switch (this.cfg.respondTo) {
      case 'everyone': respond = addressed || Math.random() < this.cfg.unaddressedReplyChance * this.agent.emotions.modifiers().talkativeness; break
      case 'whitelist': respond = addressed && this.cfg.whitelist.map((w) => w.toLowerCase()).includes(username.toLowerCase()); break
      default: respond = addressed
    }
    if (!respond) return
    if (addressed && this.urgent(username, message, whisper)) return // "stop!", "behind you!": the body first (urgent.js)

    // A real person sometimes just ignores someone who's been attacking them.
    const social = this.agent.social
    if (social.isHostile(username) && social.role(username) !== 'owner' && Math.random() < config.trust.ignoreHostileChance) {
      memory.addEvent('ignored', `You ignored ${username}'s message.`)
      return
    }

    this.lookAtSpeaker(username)
    this.pending.push({ username, message, whisper })
    // Debounce: wait a human-like moment, batching rapid-fire messages into one reply.
    clearTimeout(this.timer)
    // How long that moment is depends on what was said: a "yo" is answered at once, a real question isn't (slang.paceOf).
    const [min, max] = this.cfg.pace === false ? this.cfg.replyDelayMs : slang.paceOf(message, { normal: this.cfg.replyDelayMs }).ms
    this.timer = setTimeout(() => this.flush().catch((err) => log.warn(`Reply failed: ${err.message}`)), randomBetween(min, max))
  }

  /** Chat in plain English for the rules that read it (slang.js). The model gets the line as it was typed. */
  plain (text) {
    const { bot, personality } = this.agent
    return slang.plain(text, { names: [bot?.username, personality?.name, ...(personality?.nicknames || []), ...Object.keys(bot?.players || {})] })
  }

  /**
   * Chat that can't wait (urgent.js): the body acts within a reaction time and the words come after. True when that is
   * all there is to it; "stop mining here" stops at once too, but whether it is a rule is for the normal reading.
   */
  urgent (username, message, whisper = false) {
    const agent = this.agent
    if (this.cfg.urgent === false || agent.dead || this.isEnemy(username)) return false
    const names = { names: [agent.bot.username, agent.personality.name, ...(agent.personality.nicknames || [])] }
    const u = urgent.read(message, names) || urgent.read(this.plain(message), names)
    if (!u) return false
    // Someone it doesn't answer to can stop it once; keeping at it is just chat.
    if ((u.kind === 'stop' || u.kind === 'wait') && this.roleRank(username) <= 0) {
      this.heldUpBy ||= new Map()
      if (Date.now() - (this.heldUpBy.get(username) || 0) < 45000) return false
      this.heldUpBy.set(username, Date.now())
    }
    const delay = (agent.reflexes?.reactionMs?.() ?? 250) + 150 + Math.random() * 250 // noticing the line, and reading it
    agent.log.info(`Urgent from ${username}: ${u.kind}${u.mob ? ` (${u.mob})` : ''}`)
    setTimeout(() => this.actOnUrgent(username, u, message, whisper).catch((err) => agent.log.warn(`Urgent message failed: ${err.message}`)), delay)
    return !u.about
  }

  async actOnUrgent (username, u, message, whisper) {
    const agent = this.agent
    const { bot, brain, executor, social, tasks, memory } = agent
    if (agent.dead || !bot?.entity) return
    const boss = this.roleRank(username) > 0
    const cur = executor.current
    const doing = cur ? cur.name.replace(/([A-Z])/g, ' $1').toLowerCase() : ''
    const target = cur?.name === 'attackTarget' ? bot.entities[cur.args?.entityId] : null
    memory.lastTalkedWith.set(username, Date.now())
    // In real danger the hands are busy: it did what they said, and that's the answer.
    const say = (situation, fallback) => agent.dangerLevel() === 'high' ? null : this.sayNaturally(username, situation, whisper, fallback)

    if (u.kind === 'stop' || u.kind === 'wait') {
      const duel = target?.type === 'player' && boss
      // Halfway out of lava, or with a monster on it, is no moment to stand still.
      if (agent.reflexes?.busy || (cur && BUSY_WITH_DANGER.has(cur.name) && !duel)) return say(`${username} said "${message}", but you can't stop right now: you're in the middle of something dangerous (${doing || 'saving yourself'}). Tell them, in a few words.`, ['one sec', 'cant right now'])
      if (duel) { brain.truces.set(target.username, Date.now()); brain.reflexCooldowns.set(`pvp:${target.username}`, Date.now() + 60000) }
      const task = tasks.active()
      const theirs = Boolean(task && task.from.toLowerCase() === username.toLowerCase())
      if (u.kind === 'stop' && (boss || theirs || agent.together?.joint?.isWith(username))) brain.dropWork(username)
      executor.abort(`${username} said ${u.kind}`)
      brain.forced = brain.forced.filter((d) => !d.heldUp) // "stop" five times is one stop
      brain.queueAction({ name: 'wait', args: { seconds: u.stay ? 30 : u.kind === 'wait' ? 8 : 5 } }, `${username} said "${message}"`, { heldUp: true })
      memory.addEvent('urgent', `${username} said "${message}": you stopped right there${doing ? ` (you were busy with: ${doing})` : ''}.`)
      if (u.about) return
      return say(`${username} said "${message}". You ${u.kind === 'wait' ? 'are waiting' : 'stopped right away'}${doing ? ` (you were busy with: ${doing})` : ''}. Say so in a word or two, or ask what's up.`, ['ok', 'whats up', 'ok whats wrong'])
    }

    if (u.kind === 'run') {
      const from = target?.isValid ? target : brain.hostilesNear(24)[0]
      if (from) {
        executor.abort(`${username} said run`)
        brain.queueAction({ name: 'retreat', args: { entityId: from.id, distance: 20 } }, `${username} told me to run`)
        memory.addEvent('urgent', `${username} shouted "${message}", so you ran from the ${from.username || from.name}.`)
        return
      }
    }
    if (u.kind === 'warn' || u.kind === 'run') {
      const seen = await brain.lookOut({ behind: u.behind || u.kind === 'run', mob: u.mob })
      memory.addEvent('urgent', `${username} warned you ("${message}"). You looked: ${seen ? `there was a ${seen}` : 'nothing there'}.`)
      return say(`${username} warned you: "${message}". You looked round at once and ${seen ? `there's a ${seen.replace(/_/g, ' ')} there. Thank them` : `didn't see anything. Say so, or ask what they mean`}, in a few words.`, seen ? ['oh thanks', 'ty'] : ['where?', 'dont see anything'])
    }

    if (u.kind === 'help') {
      const them = bot.players[username]?.entity
      if (!boss && social.profile(username).affinity < 35) return say(`${username} is calling for help ("${message}"), but you don't like them enough to risk anything. Turn them down in a few words.`, ['ur on ur own', 'nah'])
      if (bot.health <= 7) return say(`${username} is calling for help ("${message}"), but you're nearly dead yourself. Tell them.`, ['cant, im almost dead', 'im low too'])
      const foe = them && brain.hostilesNear(10, them.position).find((e) => !u.mob || e.name.includes(u.mob))
      if (foe && foe.name !== 'creeper' && brain.wouldTake(foe)) {
        executor.abort(`${username} needs help`)
        brain.queueAction({ name: 'attackTarget', args: { entityId: foe.id, maxSeconds: 25 } }, `${username} is calling for help against a ${foe.name}`)
        memory.addEvent('urgent', `${username} called for help, so you went for the ${foe.name} on them.`)
        return say(`${username} called for help and you're already on your way to the ${foe.name.replace(/_/g, ' ')} on them. Say so in a few words.`, ['on it', 'coming!'])
      }
      if (foe) return say(`${username} is calling for help against a ${foe.name.replace(/_/g, ' ')}, and you can't take it either. Tell them to get out of there, in a few words.`, ['run!', 'get away from it'])
    }
    // "come here now", "follow me quick", and help when it can't see what's wrong: on its way at once.
    const kind = u.kind === 'follow' ? 'follow' : 'come'
    return this.handleRequest(username, { kind, description: u.kind === 'help' ? `come and help ${username}` : kind === 'come' ? 'come over right away' : `follow ${username}`, target: username, item: '', count: 0, effort: 'trivial', risk: 'none' }, { whisper, message, dangerNote: this.dangerNote() })
  }

  /** It can't find the one whose request it's on (tasks.js, code WHERE): ask them. */
  askWhere (t) {
    const agent = this.agent
    this.expectWhere(t)
    if (!agent.bot.players[t.from] || !agent.chat.allows('reply')) return
    this.sayNaturally(t.from, `You want to do what ${t.from} asked (${t.description}), but they're out of sight and you don't know where they are. Ask them where they are, briefly: coordinates, or what's near them.`, false, WHERE_ASK)
      .catch((err) => agent.log.debug(`asking where failed: ${err.message}`))
  }

  /** The next thing they say may be where they are. */
  expectWhere (t) {
    this.clarify ||= new Map()
    this.clarify.set(t.from, { missing: 'where', taskId: t.id, message: t.description, at: Date.now() })
  }

  /** Their answer to "where are you?". True when it was one (and has been answered). */
  async whereAnswered (speaker, waiting, text, whisper) {
    const agent = this.agent
    const { bot, places, tasks } = agent
    const dim = String(bot.game?.dimension)
    const t = tasks.active()
    const a = whereAnswer(text, { resolve: (q) => places?.resolve?.(q, bot.entity.position, dim), coords: agent.coordsKnown() })
    if (!a) return false
    if (a.cancel) {
      this.clarify.delete(speaker)
      tasks.cancel(waiting.taskId, speaker)
      await this.sayNaturally(speaker, `${speaker} said never mind about "${waiting.message}". Say ok briefly, in character.`, whisper, ['ok', 'alright', 'np'])
      return true
    }
    if (a.unknownCoords) {
      await this.sayNaturally(speaker, `${speaker} gave you coordinates ("${text}"), but you don't know how to see coordinates in the game. Say so, and ask what's near them instead.`, whisper, ['idk how to see coords, whats near you?'])
      return true
    }
    this.clarify.delete(speaker)
    const spot = agent.whereabouts.note(speaker, a.pos, dim, { how: 'told', label: a.label || '' })
    agent.log.info(`${speaker} says they're at ${spot.x} ${spot.y ?? '~'} ${spot.z}${a.label ? ` (${a.label})` : ''}.`)
    if (t?.lost) agent.brain?.onNewGoal()
    await this.sayNaturally(speaker, `${speaker} told you where they are ("${text}") and you're on your way (${this.directionsTo(spot)}). Say so in a few words.`, whisper, ['ok omw', 'coming'])
    return true
  }

  /** "im at 120 64 -30" from someone it's on its way to: noted, whether or not it had asked. */
  saysWhere (speaker, text) {
    const agent = this.agent
    const t = agent.tasks.active?.()
    if (!t || t.from.toLowerCase() !== speaker.toLowerCase() || agent.bot.players[speaker]?.entity || !agent.whereabouts) return false
    if (!/\b(?:i'?m|i am|im|its|it'?s|at|coords?|over|by|near|in)\b|^\s*-?\d/i.test(text)) return false
    const dim = String(agent.bot.game?.dimension)
    const a = whereAnswer(text, { resolve: (q) => agent.places?.resolve?.(q, agent.bot.entity.position, dim), coords: agent.coordsKnown() })
    if (!a?.pos) return false
    agent.whereabouts.note(speaker, a.pos, dim, { how: 'told', label: a.label || '' })
    return true
  }

  directionsTo (spot) {
    const from = this.agent.bot.entity.position
    return this.agent.places?.directions?.({ x: spot.x, y: spot.y ?? Math.floor(from.y), z: spot.z }, from) || 'not far'
  }

  /**
   * Someone it can't see asked it to come or follow. What it says about that: it's heading for where it last saw them,
   * or it needs to know where they are (then the task waits for the answer). Empty when they're right there.
   */
  wayTo (speaker, t) {
    const agent = this.agent
    if (!t || !['come', 'follow'].includes(t.kind) || t.status !== 'active' || agent.bot.players[speaker]?.entity) return ''
    const spot = agent.whereIs?.(speaker)
    if (spot) return `You can't see them from here, so you're heading for where you last ${spot.how === 'told' ? 'heard they were' : 'saw them'} (${this.directionsTo(spot)}). Mention that briefly.`
    t.lost = { since: Date.now() }
    this.expectWhere(t)
    return "But you can't see them and have no idea where they are, so you can't set off yet: ask where they are (coordinates, or what's near them)."
  }

  lookAtSpeaker (username) {
    const { bot, executor } = this.agent
    if (!this.cfg.lookAtSpeaker) return
    const entity = bot.players[username]?.entity
    if (!entity || entity.position.distanceTo(bot.entity.position) >= 16) return
    if (!executor.busy) { bot.lookAt(entity.position.offset(0, entity.height, 0)).catch(() => {}); return }
    // Busy, but the eyes are free (walking somewhere, waiting on something): a look their way, as anyone gives when
    // spoken to. Not with the hands full: a fight, a block being dug, a menu open.
    const c = executor.current?.name
    if (bot.targetDigBlock || bot.currentWindow || bot._inMenu || this.agent.reflexes?.busy || EYES_BUSY.has(c)) return
    if (bot.pathfinder?.isMoving?.() || HEAD_FREE.has(c)) Promise.resolve(bot._human?.glance?.(entity, 1000)).catch(() => {})
  }

  /**
   * Answer what has been said. One conversation at a time: while a reply is being worked out (seconds, on a small
   * card), new lines wait and are read together afterwards, instead of each getting an answer that is two lines late.
   * A line that is nothing but an order doesn't wait for that (plainOrder). Everyone is answered in turn.
   */
  async flush () {
    if (!this.pending.length) return
    const speaker = this.pending[0].username
    const theirs = this.pending.filter((b) => b.username === speaker)
    if (this.reading && !this.plainOrder(speaker, this.plain(theirs.map((b) => b.message).join(' ')))) return // picked up below
    this.pending = this.pending.filter((b) => b.username !== speaker)
    const first = !this.reading
    if (first) this.reading = true
    try { await this.answerBatch(theirs) } finally {
      if (first) this.reading = false
      if (first && this.pending.length) setTimeout(() => this.flush().catch((err) => this.agent.log.warn(`Reply failed: ${err.message}`)), 50)
    }
  }

  /**
   * "thanks, follow me", "can you get me some wood", "wanna go mining with me": a line that is only an order, as a
   * request (requests.clearOrder), or null. "Get me wood" becomes a hand-over when it carries enough, else fetching it.
   */
  plainOrder (speaker, plain) {
    const agent = this.agent
    const { bot, personality, tasks, social } = agent
    if (!bot?.registry || this.isEnemy(speaker)) return null
    const names = [bot.username, personality?.name, ...(personality?.nicknames || [])]
    const o = requests.clearOrder(plain, { names, findItem: (p) => requests.thingNamed(p, bot.registry) })
    if (!o) return null
    if (o.item === 'oak_log') { // "wood" is whatever wood there is
      const inv = bot.inventory?.items?.() || []
      const carried = inv.filter((i) => /_(log|stem)$/.test(i.name)).sort((a, b) => b.count - a.count)[0]?.name
      const near = Object.keys(agent.perception?.latest?.nearbyBlocks || {}).find((n) => /_log$/.test(n))
      if (!/\boak\b/.test(plain)) o.item = carried && tasks.countItem(carried) >= o.count ? carried : near || carried || o.item
    }
    if (o.kind === 'gather' && !o.handing && ['owner', 'admin'].includes(social.role(speaker))) return instructionFromText(plain) || o
    if (o.handing) {
      const have = tasks.countItem(o.item)
      const easy = /_(log|stem|planks|wool|sapling)$|^(cobblestone|stone|dirt|sand|gravel|stick|torch|coal|wheat_seeds)$/.test(o.item)
      o.kind = have >= o.count ? 'give_item' : easy || o.kind === 'gather' ? 'gather' : 'give_item'
    }
    return o
  }

  /** Carry out a direction the code understands by itself, or say it is already on it. */
  async direct (speaker, order, { whisper, message, dangerNote, raw = {} }) {
    const { tasks } = this.agent
    const cur = tasks.active()
    if (order.plan && cur?.plan && cur.from === speaker && cur.plan.name === order.plan.name) {
      // More detail on what it is already doing ("staircase instead", "look for iron while you're at it").
      if (order.item && order.item !== cur.item) Object.assign(cur, { item: order.item, plan: order.plan, description: order.description, startCount: tasks.countItem(order.item) })
      cur.lastProgressAt = Date.now()
      return this.sayNaturally(speaker, `${speaker} said: "${message}". You're already on it (${cur.description}) and you'll do it that way. Say ok briefly, in character.`, whisper)
    }
    return this.handleRequest(speaker, { ...raw, ...order }, { whisper, message, dangerNote })
  }

  async answerBatch (batch) {
    if (batch.length === 0) return
    const agent = this.agent
    const { bot, memory, personality, social, emotions, tasks } = agent
    // Mid-fight: either a couple of words now, or answer once it's safe.
    if (!this.delayed && agent.dangerLevel() === 'high' && !batch.some((b) => URGENT.test(b.message)) && Math.random() < this.cfg.danger.postponeChance) {
      return this.postpone(batch)
    }
    const dangerNote = this.dangerNote()
    this.delayed = false
    const speaker = batch[batch.length - 1].username
    const whisper = batch.every((b) => b.whisper)
    const said = batch.filter((b) => b.username === speaker).map((b) => b.message)
    if (agent.recipes?.listening && !agent.social.isHostile(speaker)) this.recipeAnswer(speaker, said.join(' ')).catch(() => {}) // it asked how to craft something: maybe this is the answer
    // It asked them a question about their request ("what do you need?"): this is the answer.
    const waiting = this.clarify?.get(speaker)
    if (waiting?.missing === 'where') {
      if (Date.now() - waiting.at > 5 * 60000 || agent.bot.players[speaker]?.entity) this.clarify.delete(speaker)
      else if (await this.whereAnswered(speaker, waiting, said.join(' '), whisper)) return
    } else if (this.saysWhere(speaker, said.join(' '))) {
      // Told without being asked, while it's on its way to them: the walk there corrects itself (actions.reachSight).
    } else if (waiting) {
      this.clarify.delete(speaker)
      if (Date.now() - waiting.at < 90000) {
        const findItem = (t) => chatcontext.mentioned(bot.registry, t).find((m) => m.kind === 'thing')?.name || null
        const filled = requests.fillIn(waiting, said.join(' '), { findItem, players: Object.keys(bot.players).filter((n) => n !== bot.username) })
        if (filled?.cancel) return this.sayNaturally(speaker, `${speaker} said never mind about "${waiting.message}". Say ok briefly, in character.`, whisper, ['ok', 'alright', 'np'])
        if (filled) {
          memory.lastTalkedWith.set(speaker, Date.now())
          return this.handleRequest(speaker, { ...filled.req, clarified: true }, { whisper, message: filled.message, dangerNote })
        }
      }
    }
    const plain = this.plain(said.join(' '))
    // Something for later, a place to live, a base together: settled by together.js, in its own words.
    if (await agent.together?.hear(speaker, plain, { whisper, message: said.join(' ') })) {
      memory.lastTalkedWith.set(speaker, Date.now())
      return
    }
    // Nothing but an order: the words are the whole meaning, and a small model gets them wrong when the talk before
    // was about something else ("thanks, follow me" → "get wood").
    const order = this.plainOrder(speaker, plain)
    if (order) {
      agent.log.info(`"${said.join(' ')}" is a plain order: ${order.description}.`)
      social.onChatAnalysis(speaker, { playerIntent: 'request', playerEmotion: 'neutral', trustImpact: /\b(?:please|thanks|thank you)\b/.test(plain) ? 1 : 0, likeImpact: 0 })
      memory.lastTalkedWith.set(speaker, Date.now())
      this.noteConversation(speaker)
      return this.direct(speaker, order, { whisper, message: said.join(' '), dangerNote })
    }
    // A question worth a thought gets one: the bigger model, and a "hmm" when that takes a while.
    const pace = this.cfg.pace === false ? null : slang.paceOf(said.join(' '), { normal: this.cfg.replyDelayMs })
    const deep = pace?.kind === 'think' && !dangerNote
    const mods = emotions.modifiers()

    const others = Object.keys(bot.players).filter((n) => n !== bot.username && n !== speaker).slice(0, 4)
    const history = memory.chat.slice(-12).map((c) => `${c.self ? `${bot.username} (you)` : c.from}${c.whisper ? ' (whisper)' : ''}: ${c.text}`).join('\n')
    const about = tasks.aboutPlayer(speaker)
    // Someone it's fighting, or who attacked it lately: not someone it owes the truth.
    const enemy = this.isEnemy(speaker)
    const system = `${personaBlock(personality, bot.username)}

You are reading Minecraft chat as yourself. Write like a real player typing in game chat: short (usually under 15 words), casual, in character. No emojis, no markdown, no quotation marks, don't prefix your name.
${dangerNote ? `${dangerNote}\n` : ''}${mods.talkativeness < 0.6 ? "You're not in a chatty mood: keep it very short.\n" : ''}Let your feelings and your history with this person show in your tone: warm with people you like, cool or curt with people you don't, angry with people who hurt you.

First: are they asking you to DO something in the game (gather or craft something, give them items, come, follow, fight or kill someone/something, protect someone, build, explore...)?
- If yes: isRequest=true and fill "request" (kind; description in a few words; item as an exact Minecraft id like oak_log or iron_ingot; count; target = the player or mob name if any; effort = how much work it honestly is; risk = how dangerous). Leave reply "" — you'll answer once you've thought about whether you want to.
- If not: isRequest=false, no "request" at all, and write your reply (or "" if it doesn't need one).
- Advice, suggestions and comments are NOT requests ("you should get iron", "maybe mine at night", "nice base"): isRequest=false, and reply to what they actually said. If it fits what you're already doing (see Goal/Doing in your status), agree and say so; if it doesn't, say what you'd rather do first. Never answer a suggestion like a new job.
- Reply to what was actually said, in context of the recent chat. Don't use stock phrases (gg, lol, ez) unless they truly fit.
- Questions ("where's your base", "got any iron", "what are you doing", "how do i make X", "can you fly"): answer from the facts you're given (what you carry, where things are, what you're doing, what you know about the things they named). Give the real numbers and places. Never claim to have, know or do something the facts don't show: if you don't know, say so like a player would ("no idea", "haven't found any yet").
- Say what you see them doing when it matters ("nice wall", "need a hand mining?"); don't narrate everything.
${enemy ? `- ${speaker} is an ENEMY right now (you're fighting, or they attacked you). Players don't tell enemies the truth: never reveal your health, what you carry, where your base is or where you're going. Sound confident even if you're hurt. Bluff, taunt or mislead when it helps ("i have a totem", "my friends are coming", "you're one hit"), or say nothing. Only believe a truce if it's real.` : `- Be straight with people who aren't your enemies: the truth usually costs nothing. You can still keep things to yourself (where your valuables are) from people you don't trust.`}
remindsOfTask: true if they're asking about or reminding you of something they asked before.
- rule: if they tell you to STOP or NOT do something, or to always/never do something ("stop mining here", "don't kill my cows", "no pvp", "don't break stuff at spawn", "always close the door", "stay out of my house"), made=true: kind forbid/require, what = the rule in a few words, acts = what kind of doing it is about, target = the block/mob/item/player/place ("" if anything), here = only around this spot. Leave reply "" — you'll answer once you've decided. No such thing said: leave "rule" out.

Then read the other player:
- playerEmotion / playerIntent: how they seem (banter between friends is "joking", not "rude").
- trustImpact: does this make them seem more or less SAFE and reliable? -10 serious threat, -3 rude, 0 normal, +2 kind, +4 very kind. Ordinary chat is 0.
- likeImpact: did YOU, with your personality and interests, enjoy this? This is chemistry, not politeness: funny, interesting, shares your interests, good banter → positive; boring, needy, bossy, annoying, try-hard → negative. Ordinary small talk is 0. Range -5..5.
- promise: if THEY promise to do something for you (${PROMISE_KINDS.join('|')}), made=true with details; otherwise leave "promise" out.
Respond with ONLY the JSON object.`

    // What just happened (fights, saves, truces, goals...), so what it says matches what it did.
    const lately = memory.events.filter((e) => Date.now() - e.at < 90000).slice(-5).map((e) => `${ago(e.at)}: ${e.text}`)
    const earlier = agent.longMemory?.earlierWith(speaker, 4, agent.sessionStart) || []
    const recalledLong = agent.longMemory?.forPrompt(`${speaker} ${said.join(' ')} ${memory.goal}`, 3) || []
    const remembered = `${earlier.length ? `Earlier chats with ${speaker} (previous sessions):\n${earlier.map((l) => `${l.self ? '(you) ' : ''}${l.text}`).join('\n')}\n` : ''}${recalledLong.length ? `Things you remember:\n${recalledLong.map((r) => `- ${r}`).join('\n')}\n` : ''}`
    // Facts it can answer from, and what it knows about whatever the message names (chatcontext.js).
    const facts = safe(() => chatcontext.factsBlock(agent.chatView(speaker, said.join(' ')))) || ''
    const topics = safe(() => chatcontext.topicLines(bot.registry, said.join(' '), agent.knowledgeOpts())) || []
    const words = safe(() => slang.gloss(said.join(' '))) || []
    const feel = slang.toneLine(said.join(' '))
    const user = `Your status: ${briefStatus(agent.perception?.latest)}
${facts ? `Facts:\n${facts}\n` : ''}${topics.length ? `What you know about what they mentioned:\n${topics.map((t) => `- ${t}`).join('\n')}\n` : ''}How you feel: ${emotions.describe()}
${lately.length ? `What just happened:\n${lately.join('\n')}\n` : ''}How you feel about ${speaker}: ${social.relationshipLine(speaker)}
${about ? `Things between you and ${speaker}:\n${about}\n` : ''}${remembered}${others.length ? `Others online:\n${social.peopleSummary(others)}\n` : ''}Recent chat:
${history}

${speaker}'s latest message${said.length > 1 ? 's' : ''}: ${said.map((m) => `"${m}"`).join(' ')}${words.length ? `\n(What the slang means: ${words.join('; ')}.)` : ''}${feel ? `\n${feel}` : ''}`

    const thinking = deep ? setTimeout(() => agent.chat.send(pick(slang.THINKING), 'reply', { whisperTo: whisper && this.cfg.whisperReplies ? speaker : undefined }).catch(() => {}), 4000) : null
    let out
    try {
      out = await agent.llm.chat([{ role: 'system', content: system }, { role: 'user', content: user }],
        { schema: analysisSchema(plain), priority: PRIORITY.reply, label: 'reply', deep })
    } finally { clearTimeout(thinking) }

    emotions.fromLabel(out.emotion, out.emotionIntensity)
    // A promise is something THEY say they will do ("I'll bring you iron"): an instruction to us ("you need to place a table") is not one.
    if (out.promise?.made && !/\b(i|i'll|ill|i will|i'm|im|i am|i can|let me|we'll)\b/i.test(said.join(' '))) out.promise = { ...out.promise, made: false }
    const text = said.join(' ')
    const inCharge = ['owner', 'admin'].includes(social.role(speaker))
    if (!INSULT.test(text)) {
      // Being told what to do, or how to do it ("staircase instead"), isn't rudeness, least of all from someone in charge.
      if (Number(out.trustImpact) < 0) out.trustImpact = inCharge ? 0 : Math.max(-1, Number(out.trustImpact))
      if (inCharge && Number(out.likeImpact) < 0) out.likeImpact = 0
      if (inCharge && ['rude', 'threatening', 'manipulative'].includes(out.playerIntent)) out.playerIntent = 'request'
    }
    // Banter reads as rude to a small model ("ur trash lol"): from someone who is joking it isn't.
    if (slang.tone(text).joking && !enemy) {
      if (Number(out.trustImpact) < 0) out.trustImpact = 0
      if (['rude', 'threatening'].includes(out.playerIntent)) out.playerIntent = 'joking'
    }
    social.onChatAnalysis(speaker, out)
    memory.lastTalkedWith.set(speaker, Date.now())
    this.noteConversation(speaker)
    // Directions the code can carry out itself ("mine down", "look for iron"): never lost to a misread.
    const instruction = inCharge && !out.rule?.made ? instructionFromText(plain) : null
    if (instruction) return this.direct(speaker, instruction, { whisper, message: text, dangerNote, raw: out.request })
    // Several lines at once, one of them a plain order: that one is what it does, whatever the model made of them all.
    const among = said.length > 1 ? said.map((l) => this.plainOrder(speaker, this.plain(l))).filter(Boolean).at(-1) : null
    if (among) return this.direct(speaker, among, { whisper, message: text, dangerNote })
    const recalled = out.remindsOfTask ? tasks.recall(speaker) : null

    // The model said "got it" without noting the rule: the words are plain enough.
    if (!out.rule?.made) { const said = ruleFromText(plain, text); if (said) out.rule = said }
    if (out.rule?.made && (out.rule.what || out.rule.acts?.length)) return this.handleRule(speaker, out.rule, { whisper, message: said.join(' ') })
    // A question isn't a job ("got any iron", "where is your furnace"), whatever a small model calls it.
    if (out.isRequest && !recalled && requests.isQuestion(plain) && !requests.wayOrder(plain, this.placeCtx(speaker))) {
      out.isRequest = false
      if (!String(out.reply || '').trim()) {
        const again = await agent.llm.chat([{ role: 'system', content: system }, { role: 'user', content: `${user}\n\nThis is a question, not a request. Set isRequest to false and write your reply: answer it from the facts above.` }],
          { schema: analysisSchema(plain), priority: PRIORITY.reply, label: 'reply', deep }).catch(() => null)
        out.reply = String(again?.reply || '').trim()
      }
    }
    // Said it wants something without saying what it is: the words themselves are the description, not "other".
    if (out.isRequest) out.request ||= { kind: 'other' }
    if (out.isRequest && !String(out.request.description || '').trim()) out.request.description = plain.slice(0, 120)
    if (out.isRequest && out.request) return this.handleRequest(speaker, out.request, { whisper, message: said.join(' '), dangerNote })
    // "Get out of the cave", "take me home", "go back the way you came": an order it can carry out, however the model read it.
    if (requests.wayOrder(plain, this.placeCtx(speaker))) return this.handleRequest(speaker, { kind: 'other', description: plain.slice(0, 80), item: '', count: 0, target: '', effort: 'small', risk: 'none' }, { whisper, message: text, dangerNote })
    if (recalled && !out.reply) {
      return this.sayNaturally(speaker, `${speaker} reminded you about "${recalled.description}" — you had completely forgotten. You'll get on it.`, whisper)
    }
    if (out.reply) {
      if (!enemy) out.reply = await this.grounded(out.reply, { system, user, speaker, asked: plain }) // bluffing an enemy is allowed
      if (!out.reply) return
      await agent.chat.send(out.reply, 'reply', { whisperTo: whisper && this.cfg.whisperReplies ? speaker : undefined })
      agent.longMemory?.noteChat(speaker, out.reply, true, speaker)
    }
  }

  /** Is this player an enemy right now: marked hostile, the one it's fighting, or someone who hit it in the last minute? */
  isEnemy (name) {
    const agent = this.agent
    // In a game: the one it hunts isn't owed the truth, the one it duels is a friend with a sword.
    if (agent.together?.hunt.isTarget(name)) return true
    if (agent.together?.hunt.isMate(name)) return agent.social.isHostile(name) // a stray hit from someone on its side
    if (agent.together?.duel.isOpponent(name)) return agent.social.isHostile(name)
    const cur = agent.executor?.current
    const fighting = cur?.name === 'attackTarget' && agent.bot.entities[cur.args?.entityId]?.username === name && !cur.args?.sparring
    const hitMe = agent.lastAttacker?.name === name && Date.now() - agent.lastAttacker.at < 60000
    return Boolean(agent.social.isHostile(name) || fighting || hitMe)
  }

  /**
   * A conversation went quiet (4+ lines, 2.5 minutes of silence): keep one line about what it was about and anything
   * left open, so next time it can pick the thread back up ("how did the castle go?").
   */
  noteConversation (speaker) {
    this.convos ||= new Map()
    const c = this.convos.get(speaker) || { lines: 0, startedAt: Date.now(), timer: null }
    c.lines++
    clearTimeout(c.timer)
    c.timer = setTimeout(() => {
      this.convos.delete(speaker)
      if (c.lines >= 4) this.summarize(speaker, c.startedAt).catch((err) => this.agent.log.debug(`conversation note skipped: ${err.message}`))
    }, this.agent.config.chat.conversationQuietMs ?? 150000)
    c.timer.unref?.()
    this.convos.set(speaker, c)
  }

  async summarize (speaker, since) {
    const agent = this.agent
    const lines = agent.memory.chat.filter((c) => c.at >= since - 5000 && (c.from === speaker || c.self)).slice(-14)
    if (lines.length < 4) return
    const out = await agent.llm.chat([
      { role: 'system', content: 'Two Minecraft players just talked. Write, from the first player\'s point of view ("you"), ONE short sentence on what it was about, and anything left open to follow up on later (a plan, a promise, a question nobody answered), or "" if nothing. Respond with ONLY JSON: {"summary": "...", "open": "..."}' },
      { role: 'user', content: lines.map((c) => `${c.self ? 'you' : c.from}: ${c.text}`).join('\n') }
    ], { priority: PRIORITY.reflect, label: 'conversation-note' })
    const summary = String(out?.summary || '').trim().slice(0, 200)
    if (!summary) return
    const open = String(out?.open || '').trim().slice(0, 140)
    agent.social.profile(speaker).lastTalk = { summary, open, at: Date.now(), asked: false }
    agent.longMemory?.remember({ text: `You talked with ${speaker}: ${summary}${open ? ` (open: ${open})` : ''}`, kind: 'person', importance: open ? 6 : 4, people: [speaker] })
    agent.learning?.markDirty?.()
    agent.log.debug(`conversation with ${speaker}: ${summary}${open ? ` | open: ${open}` : ''}`)
  }

  /**
   * A reply that claims things the facts don't back (items it doesn't carry, coordinates it can't know, flying) is
   * written again with the corrections; if the second try still gets it wrong, those sentences are left out.
   */
  async grounded (reply, { user, speaker, asked = '' }) {
    const agent = this.agent
    const { bot, log } = agent
    const view = safe(() => {
      const foods = new Set(Object.keys(bot.registry.foodsByName || {}))
      const inv = agent.perception?.latest?.inventory?.items || {}
      const me = bot.entity.position
      return { inventory: inv, stored: agent.containers?.stored?.() || {}, placed: agent.standingThings?.() || [], asked, foods, coords: agent.coordsKnown() ? { x: me.x, y: me.y, z: me.z } : null, creative: /creative|spectator/.test(bot.game?.gameMode || '') }
    })
    if (!view) return reply
    const issues = chatcontext.groundingIssues(bot.registry, reply, view)
    if (!issues.length) return reply
    log.debug(`reply "${reply}" isn't true (${issues.join('; ')}): rewriting`)
    const again = await agent.llm.chat([
      { role: 'system', content: `${personaBlock(agent.personality, bot.username)}\n\nYou wrote a chat reply that isn't true. Write it again, short and in character, saying only what the facts support. Respond with ONLY JSON: {"message": "..."}` },
      { role: 'user', content: `${user}\n\nYour reply was: "${reply}"\nWhat's wrong with it: ${issues.join('; ')}.\nRewrite it truthfully.` }
    ], { schema: MESSAGE_SCHEMA, priority: PRIORITY.reply, label: 'reply-fix' }).catch(() => null)
    const fixed = String(again?.message || '').trim()
    if (fixed && !chatcontext.groundingIssues(bot.registry, fixed, view).length) return fixed
    const stripped = chatcontext.withoutClaims(bot.registry, fixed || reply, view)
    if (!stripped) log.debug(`dropped an untrue reply to ${speaker}`)
    return stripped
  }

  /**
   * Someone set a rule ("don't kill my cows", "stop mining here"): keep it or not, like a person would (etiquette.js),
   * stop what it's doing if that breaks it, and say so in character.
   */
  async handleRule (speaker, raw, { whisper = false, message = '' } = {}) {
    const agent = this.agent
    const { bot, etiquette, executor, brain, log } = agent
    const where = bot.players[speaker]?.entity?.position || bot.entity?.position
    const d = etiquette.consider(speaker, raw, where)
    log.info(`Rule from ${speaker}: ${raw.kind} "${raw.what}" → ${d.accept ? 'keeps it' : 'ignores it'} (${d.reason})`)
    if (d.accept && executor.current) {
      const breaking = etiquette.check({ source: 'llm', action: { name: executor.current.name, args: executor.current.args } }, { entity: (id) => bot.entities[id], pos: bot.entity.position, dim: String(bot.game?.dimension) })
      if (breaking) { executor.abort(`${speaker} asked it to stop`); brain.prethought = null }
    }
    const situation = d.accept
      ? `${speaker} said: "${message}". You'll go along with it (${d.reason}). Say ok briefly, in character.`
      : `${speaker} said: "${message}". You're NOT going along with it (${d.reason}). Say so the way you would, in character — ${agent.personality.refusalStyle}.`
    return this.sayNaturally(speaker, situation, whisper)
  }

  /**
   * Someone asked for something: make up our mind (tasks.appraise — task-specific,
   * not a fixed obey chance), then say it like a person.
   */
  async handleRequest (speaker, rawReq, { whisper = false, message = '', dangerNote = '' } = {}) {
    const agent = this.agent
    const { tasks, personality, bot, emotions, social, log } = agent
    // Asked for something it's already doing (or that is its own plan anyway)? Just say so: no new task, no dice roll.
    const fit = rawReq.plan ? null : tasks.alignment(speaker, rawReq) // a direction the code carries out is always its own task
    if (fit) return this.answerAligned(speaker, fit, { whisper, message, dangerNote })
    // Too vague to do ("get me some stuff", "build something"): ask, like a person would, and wait for the answer.
    if (!rawReq.plan && !rawReq.clarified && !social.isHostile(speaker)) {
      const namesItem = (t) => chatcontext.mentioned(bot.registry, t).some((m) => m.kind === 'thing') || Boolean(safe(() => tasks.itemInText(t)))
      const miss = requests.missing(rawReq, message && this.plain(message), namesItem)
      if (miss) {
        this.clarify ||= new Map()
        this.clarify.set(speaker, { req: rawReq, missing: miss, message: message || rawReq.description, at: Date.now() })
        log.info(`Request from ${speaker} ("${message || rawReq.description}") is missing ${miss}: asking.`)
        await this.sayNaturally(speaker, `${speaker} asked: "${message || rawReq.description}". You'd consider it, but you need to know ${requests.QUESTION[miss].ask}. Ask them that, briefly, in character.`, whisper, requests.QUESTION[miss].fallback)
        return { outcome: 'ask', missing: miss }
      }
    }
    // Something the code can actually do for it (requests.js): never left to a vague task the model may not work out.
    if (!rawReq.plan) {
      const plan = await this.planRequest(speaker, rawReq, message).catch(() => null)
      if (plan) {
        log.info(`Request "${message || rawReq.description}" → ${plan.name}(${JSON.stringify(plan.args)})${plan.first ? ` after ${plan.first.name}` : ''} [${plan.source}]`)
        rawReq = { ...rawReq, plan, planSource: plan.source, asked: message, ...(plan.description ? { description: plan.description } : {}) }
        if (['come', 'follow', 'give_item', 'gather', 'craft', 'attack', 'protect'].includes(rawReq.kind) && plan.source !== 'help') rawReq.kind = 'other'
      }
    }
    const decision = tasks.appraise(speaker, rawReq)
    const req = decision.req
    log.info(`Request from ${speaker}: ${req.kind} "${req.description}" (effort ${req.effort}, risk ${req.risk}) → ${decision.outcome} (chance ${decision.chance}${decision.reason ? `, ${decision.reason}` : ''})`)
    const task = tasks.accept(speaker, decision)
    const way = this.wayTo(speaker, task)
    const known = this.factLines(speaker, message || req.description)

    const what = `${req.description}${req.count > 1 ? ` (${req.count} ${req.item})` : ''}`
    const directive = {
      comply: `You'll do it. Agree casually — no need to repeat the details.${way ? ` ${way}` : ''}${req.fetch ? ` You don't have it on you, it's in ${req.fetch}: say you'll go get it.` : ''}`,
      partial: `You'll only do part of it: ${decision.commitCount} of the ${req.count} ${req.item} (${decision.reason}). Say it naturally, like "i can grab you ${decision.commitCount} or so".`,
      defer: `You'll do it, but later, not now (${decision.reason}). Say so naturally.`,
      refuse: agent.together?.coldAnswer(speaker, req) || `You're NOT doing it (${decision.reason}). Turn it down the way a real person would, given your mood and how you feel about them — ${personality.refusalStyle}. Don't mention rules, settings or chances.`
    }[decision.outcome]
    const fallback = {
      comply: task?.lost ? WHERE_ASK : ['sure', 'ok', 'yeah one sec'],
      partial: ['i can get you some', 'ill grab a few'],
      defer: ['maybe later', 'after this'],
      refuse: personality.fallbackRefusals
    }[decision.outcome]

    const out = await agent.llm.chat([
      { role: 'system', content: `${personaBlock(personality, bot.username)}\n\nReply to a request in Minecraft chat: ONE short message (under 15 words), in character. No emojis, no quotes.${dangerNote ? `\n${dangerNote}` : ''}\nRespond with ONLY JSON: {"message": "...", "emotion": "<${EMOTIONS.join('|')}>", "emotionIntensity": 1-10}` },
      {
        role: 'user',
        content: `${speaker} said: "${message || req.description}"\nWhat they want: ${what}\nHow you feel: ${emotions.describe()}\n` +
          `How you feel about ${speaker}: ${social.relationshipLine(speaker, { notes: 3 })}\nYour status: ${briefStatus(agent.perception?.latest)}\n${known}\nYour decision: ${directive}\nSay nothing that isn't true: no places, things or promises beyond what is written here.`
      }
    ], { schema: MESSAGE_SCHEMA, priority: PRIORITY.reply, label: 'request-reply' }).catch(() => ({ message: pick(fallback) }))
    emotions.fromLabel(out.emotion, out.emotionIntensity)
    // It came to nothing while it was still typing: "sure" would be a lie by now. Giving up says so itself
    // (the taskAbandoned reaction); with reactions off, it is said here.
    if (['abandoned', 'failed', 'cancelled'].includes(task?.status)) {
      const gone = agent.config.reactions
      if (task.status !== 'cancelled' && !(gone?.enabled && gone.events?.taskAbandoned?.enabled !== false)) {
        await this.sayNaturally(speaker, `${speaker} asked: "${message || req.description}". You tried, and it didn't work out (${task.partialReason || 'no luck'}). Tell them, briefly.`, whisper, ["sorry couldn't do it", "didn't work out sorry"])
      }
      return decision
    }
    if (out.message) await agent.chat.send(out.message, 'reply', { whisperTo: whisper && this.cfg.whisperReplies ? speaker : undefined, fallback })
    return decision
  }

  /** What requests.js needs to understand a place someone names: who asks, home, and whether it knows a place by that name. */
  placeCtx (speaker) {
    const { bot, places } = this.agent
    const dim = String(bot.game?.dimension)
    const h = places?.home
    return {
      speaker,
      me: bot.username,
      home: h && h.dim === dim ? { x: h.x, y: h.y, z: h.z } : null,
      knows: (q) => Boolean(places?.resolve(q, bot.entity.position, dim, { speaker }))
    }
  }

  /**
   * What doing this request means, as one of its actions:
   *   1. "help me" → what the speaker is doing (activity.js): help mine, chop, farm or fetch more of their building block;
   *   2. a request it learned before (experience.js);
   *   3. the rules (requests.js);
   *   4. for anything else that isn't already code (gather, craft, give, come, follow, fight, protect): the model picks one
   *      of its actions. If that works, it's learned.
   * Returns a plan with .source, or null.
   */
  async planRequest (speaker, req, message) {
    const agent = this.agent
    const text = this.plain(message || req.description || '')
    const tools = agent.executor.availableTools()
    const toolSet = new Set(tools)
    const ok = (p) => p && toolSet.has(p.name) && (!p.first || toolSet.has(p.first.name))
    if (/\bhelp (me|us|out)\b|\bgive (me|us) a hand\b|\bhelp with (this|that)\b/i.test(text) && !/\b(kill|fight|attack)\b/i.test(text)) {
      const p = helpPlan(agent.activity?.of(speaker))
      if (ok(p)) return { ...p, source: 'help' }
    }
    const learned = agent.experience.recallRequest(text)
    if (ok(learned)) return { ...learned, source: 'learned' }
    const rule = requests.planFor(text, req, { tools: toolSet, ...this.placeCtx(speaker) })
    if (rule) return { ...rule, source: 'rule' }
    if (!['build', 'explore', 'other'].includes(req.kind)) return null // the rest already has code behind it (tasks.js)
    const list = tools.filter((n) => !/^(wait|chatMessage|knowledge|research|navigateMenus|readMenu|clickMenu|serverCommand|useHotbarItem|joinOwner|respawn)$/.test(n))
      .map((n) => ({ name: n, params: ACTIONS[n]?.params, short: SHORT_DESCRIPTIONS[n] || String(ACTIONS[n]?.description || '').split(/[.(]/)[0].slice(0, 90) }))
    const out = await agent.llm.chat(requests.pickPrompt(text, list), { priority: PRIORITY.reply, fast: true, maxTokens: 120, label: 'request-plan', signal: AbortSignal.timeout(10000) }).catch(() => null)
    const picked = requests.checkPick(out, tools)
    return picked ? { ...picked, source: 'picked' } : null
  }

  /**
   * It asked for help with a recipe and someone answered. Read the answer, check the ingredients are real, and have the
   * brain TRY it in the crafting grid (the game decides whether it works).
   */
  async recipeAnswer (speaker, text) {
    const { recipes, llm, bot, brain, social, log } = this.agent
    const want = recipes.listening
    if (!want || !text) return
    const out = await llm.chat([
      { role: 'system', content: 'A Minecraft player asked in chat how to craft an item and someone replied. If the reply says which items make it, extract them. Respond ONLY with JSON: {"ingredients": ["item_name", ...], "item": "what it makes or empty"}. Use real Minecraft item ids with underscores (oak_planks, stick, cobblestone). Empty ingredients if the reply gives no recipe.' },
      { role: 'user', content: `They asked about: ${want.item}\n${speaker} replied: "${text}"` }
    ], { priority: PRIORITY.reflect, label: 'recipe-answer' }).catch(() => null)
    const names = (Array.isArray(out?.ingredients) ? out.ingredients : []).map((n) => String(n).toLowerCase().replace(/\s+/g, '_')).filter((n) => bot.registry.itemsByName[n])
    if (!names.length) return
    log.info(`${speaker} told it a recipe for ${want.item}: ${[...new Set(names)].join(', ')}; trying it.`)
    social.adjustAffinity(speaker, 1, 'tried to help with a recipe')
    recipes.awaiting = null
    brain.forced.push({ source: 'help', thought: `${speaker} told me how to make ${want.item.replace(/_/g, ' ')}: let me try it.`, emotion: 'curious', emotionIntensity: 5, action: { name: 'experimentCrafting', args: { itemName: want.item, tries: 3, told: [...new Set(names)], how: `told by ${speaker}` } } })
  }

  /** The request matches the current task or goal: agree in character, without making a second task. */
  async answerAligned (speaker, fit, { whisper = false, message = '', dangerNote = '' } = {}) {
    const agent = this.agent
    const { personality, bot, emotions, social, memory, log } = agent
    log.info(`Request from ${speaker} matches what it's already doing (${fit.what}); no new task.`)
    social.adjustAffinity(speaker, 0.5, 'suggested what you were already doing')
    memory.addEvent('fit', `${speaker} suggested "${fit.req.description}", which is what you're already doing (${fit.what}).`)
    const out = await agent.llm.chat([
      { role: 'system', content: `${personaBlock(personality, bot.username)}\n\nReply in Minecraft chat: ONE short message (under 15 words), in character. No emojis, no quotes.${dangerNote ? `\n${dangerNote}` : ''}\nRespond with ONLY JSON: {"message": "...", "emotion": "<${EMOTIONS.join('|')}>", "emotionIntensity": 1-10}` },
      { role: 'user', content: `${speaker} said: "${message || fit.req.description}"\nThat is already part of what you're doing: ${fit.what}.\nHow you feel: ${emotions.describe()}\nHow you feel about ${speaker}: ${social.relationshipLine(speaker, { notes: 3 })}\nYour status: ${briefStatus(agent.perception?.latest)}\n\nAgree naturally and say you're already on it (or already planned it). Don't promise anything new.` }
    ], { schema: MESSAGE_SCHEMA, priority: PRIORITY.reply, label: 'aligned-reply' }).catch(() => ({ message: pick(['already on it', 'yeah thats what im doing', 'was just about to']) }))
    emotions.fromLabel(out.emotion, out.emotionIntensity)
    if (out.message) await agent.chat.send(out.message, 'reply', { whisperTo: whisper && this.cfg.whisperReplies ? speaker : undefined, fallback: ['already on it', 'yeah thats what im doing'] })
    return { outcome: 'comply', aligned: true, req: fit.req }
  }

  /** Say something about a situation in character (used for refused commands, etc.). */
  /** The one or two things it remembers that fit what was said: without them a short answer gets made up. */
  factLines (speaker, text) {
    const agent = this.agent
    if (!text || agent.social.isHostile(speaker)) return ''
    const lines = safe(() => recall.forChat(agent.recallView({ speaker, speakerPos: agent.bot.players[speaker]?.entity?.position }), this.plain(text), { max: 3 })) || []
    return lines.length ? `What you remember that fits: ${lines.join('; ')}.\n` : ''
  }

  async sayNaturally (to, situation, whisper, fallback = null) {
    const agent = this.agent
    const out = await agent.llm.chat([
      { role: 'system', content: `${personaBlock(agent.personality, agent.bot.username)}\n\nWrite ONE short in-character chat message (under 12 words). Respond with ONLY JSON: {"message": "...", "emotion": "<${EMOTIONS.join('|')}>", "emotionIntensity": 1-10}` },
      { role: 'user', content: `${situation}\nHow you feel: ${agent.emotions.describe()}\nHow you feel about ${to}: ${agent.social.relationshipLine(to)}` }
    ], { schema: MESSAGE_SCHEMA, priority: PRIORITY.reply, label: 'say' }).catch(() => ({ message: pick(fallback || agent.personality.fallbackRefusals || ['nah']) }))
    const line = out.message || (fallback ? pick(fallback) : '') // a small model that comes back with nothing still owes an answer
    if (line) await agent.chat.send(line, 'reply', { whisperTo: whisper ? to : undefined, ...(fallback ? { fallback } : {}) })
  }

  /** Owner/admin commands, e.g. "!mode silent". Also used by the console. */
  async handleCommand (username, text, whisper) {
    const agent = this.agent
    const { memory, config, executor, brain, bot, social, emotions } = agent
    const [rawCmd, ...rest] = text.split(/\s+/)
    const cmd = (rawCmd || 'help').toLowerCase()
    const arg = rest.join(' ')
    const reply = (msg) => {
      if (username === '@console') agent.log.info(msg)
      else agent.chat.send(msg, 'system', { whisperTo: whisper ? username : undefined })
    }
    if (!this.canUseCommand(username, cmd)) return reply(`only ${config.commands.permissions[cmd] || 'owner'}s can use ${cmd}.`)

    // Only owners have direct control. When an admin uses !come/!follow/!goal, it's a request like any other.
    const isOwner = social.role(username) === 'owner'

    switch (cmd) {
      case 'stop':
        executor.abort(`stopped by ${username}`)
        brain.clearForced()
        return reply('ok, stopping.')
      case 'pause':
        brain.paused = true
        executor.abort(`paused by ${username}`)
        return reply('paused.')
      case 'resume':
        brain.paused = false
        brain.wake()
        return reply('resuming.')
      case 'mode':
        if (!CHAT_MODES.includes(arg)) return reply(`chat mode is "${config.chat.mode}". options: ${CHAT_MODES.join(', ')}`)
        agent.applySetting('chat.mode', arg)
        return reply(`chat mode set to ${arg}.`)
      case 'viewer': {
        if (rest[0] === 'off') { agent.viewer.stop(); agent.config.viewer.enabled = false; return reply('viewer off.') }
        if (rest[0] === 'watch') {
          agent.viewer.setWatch(rest[1] !== 'off')
          if (rest[1] === 'off') return reply('nobody can watch without the key now.')
          const up = agent.viewer.start()
          agent.config.viewer.enabled = Boolean(up)
          return reply(up ? `anyone with this link can watch (no key, no controls): ${agent.viewer.watchUrl()}` : 'viewer unavailable (npm install in the bot folder adds it).')
        }
        const url = agent.viewer.start()
        agent.config.viewer.enabled = Boolean(url)
        return reply(url ? `viewer on: ${url}` : 'viewer unavailable (npm install in the bot folder adds it).')
      }
      case 'goals':
        for (const line of agent.goals.describe()) reply(line)
        return
      case 'goal': {
        // !goal <text> | clear | life <text>|clear | add <text> | done [n] | drop <n> | steps a; b; c | replan
        const g = agent.goals
        const [sub] = rest
        const text = rest.slice(1).join(' ')
        if (!arg) return reply(`goal: ${g.current?.text || 'none'}${g.current?.detour ? ` (detour: ${g.current.detour})` : ''}`)
        const known = ['clear', 'life', 'overall', 'add', 'done', 'drop', 'steps', 'replan'].includes(sub)
        // Admins who aren't owners ask, like anyone else; owners set.
        if (!isOwner && !(known && sub === 'replan')) return this.handleRequest(username, { kind: 'other', description: arg, effort: 'medium', risk: 'low' }, { whisper, message: arg })
        switch (known ? sub : '') {
          case 'clear': g.setCurrent('', username); brain.onNewGoal(); return reply('goal cleared.')
          case 'life':
          case 'overall':
            g.setOverarching(text === 'clear' ? '' : text, username)
            return reply(text === 'clear' ? 'overall goal cleared.' : `overall goal: ${text}`)
          case 'add': {
            const added = g.addLongTerm(text, username)
            return reply(added ? `working toward: ${added.text}` : 'add what?')
          }
          case 'done':
          case 'drop': {
            const n = Number(text)
            const status = sub === 'done' ? 'done' : 'dropped'
            if (Number.isInteger(n) && n > 0) {
              const lt = g.activeLongTerm(n)
              if (!lt) return reply(`no long-term goal #${n} (see !goals)`)
              g.closeLongTerm(lt, status)
              return reply(`${status}: ${lt.text}`)
            }
            if (!g.current) return reply('no current goal.')
            const was = g.current.text
            g.finishCurrent(sub === 'done' ? 'done' : 'gave_up')
            brain.onNewGoal()
            return reply(`${status}: ${was}`)
          }
          case 'steps': {
            if (!g.current) return reply('set a goal first.')
            g.setSteps(text.split(/\s*[;|]\s*/).filter(Boolean))
            return reply(`steps: ${g.current.steps.map((x) => x.text).join(', ')}`)
          }
          case 'replan':
            g.want(`${username} asked you to rethink your plans`)
            g.lastPlanAt = 0
            g.maybePlan()
            return reply('thinking about it...')
          default:
            g.setCurrent(arg, username)
            brain.onNewGoal()
            return reply(`new goal: ${arg}`)
        }
      }
      case 'come':
      case 'follow': {
        if (username === '@console') return reply('the console has no position; use !goal instead.')
        if (!isOwner) return this.handleRequest(username, { kind: cmd, description: `${cmd} to ${username}`, target: username, effort: 'small', risk: 'none' }, { whisper, message: `${cmd} here` })
        const name = cmd === 'come' ? 'moveToPlayer' : 'followPlayer'
        executor.abort(`${cmd} requested by ${username}`)
        brain.queueAction({ name, args: { playerName: username, durationSeconds: 60 } }, `${username} told me to ${cmd}`)
        return reply(cmd === 'come' ? 'on my way!' : 'following you.')
      }
      case 'persona':
      case 'personality': {
        const presets = listPersonalities()
        if (!presets.includes(arg)) return reply(`presets: ${presets.join(', ')}`)
        agent.setPersonality(arg)
        return reply(`personality switched to ${arg}.`)
      }
      case 'reactions':
        agent.applySetting('reactions.enabled', arg !== 'off')
        return reply(`reactions ${config.reactions.enabled ? 'on' : 'off'}.`)
      case 'status': {
        const s = agent.perception?.latest
        return reply(`hp ${Math.round(bot.health)} food ${bot.food} | doing ${executor.current?.name || 'nothing'} | goal: ${memory.goal || 'none'} | feeling ${emotions.dominant().label}${s ? ` | at ${Math.floor(s.self.position.x)} ${Math.floor(s.self.position.y)} ${Math.floor(s.self.position.z)}` : ''}`)
      }

      case 'emotion': {
        // !emotion | !emotion <label> [1-10] | !emotion lock <label> [1-10] | !emotion unlock | !emotion volatility <0-3>
        const [sub, a1, a2] = rest
        if (!sub) return reply(`feeling ${emotions.describe()}${config.emotions.lock ? ' (locked)' : ''}`)
        if (sub === 'unlock') { agent.applySetting('emotions.lock', null); return reply('emotions unlocked.') }
        if (sub === 'volatility' || sub === 'decay') {
          const key = sub === 'volatility' ? 'emotions.volatility' : 'emotions.decayPerMinute'
          const r = agent.applySetting(key, a1, username)
          return reply(r.ok ? `${key} = ${r.value}` : r.error)
        }
        const lock = sub === 'lock'
        const label = (lock ? a1 : sub)?.toLowerCase()
        const intensity = clampInt(lock ? a2 : a1, 1, 10, 7)
        if (!LABEL_TO_CORE[label]) return reply(`emotions: ${Object.keys(LABEL_TO_CORE).join(', ')}`)
        if (lock) {
          agent.applySetting('emotions.lock', label)
          agent.applySetting('emotions.lockIntensity', intensity)
          return reply(`emotion locked to ${label} (${intensity}/10).`)
        }
        emotions.setTo(label, intensity)
        return reply(`now feeling ${label}.`)
      }

      case 'trust': {
        // !trust | !trust <player> | !trust <player> <0-100> | !trust <player> reset
        const [who, value] = rest
        if (!who) {
          const known = Object.values(social.players).sort((a, b) => a.trust - b.trust).slice(0, 6)
          return reply(known.length ? known.map((p) => `${p.name}:${Math.round(p.trust)}`).join(' ') : 'no one known yet.')
        }
        if (value === undefined) return reply(social.relationshipLine(who, { notes: 3 }).slice(0, 240))
        if (value === 'reset') { social.setTrust(who, config.trust.initial); return reply(`${who}'s trust reset to ${config.trust.initial}.`) }
        if (!Number.isFinite(Number(value))) return reply('usage: trust <player> <0-100|reset>')
        social.setTrust(who, Number(value))
        return reply(`${who}'s trust set to ${Math.round(social.profile(who).trust)}.`)
      }
      case 'forget':
        if (!arg) return reply('usage: forget <player>')
        social.forget(arg)
        return reply(`forgot everything about ${arg}.`)

      case 'obey': {
        // !obey | !obey <owner|admin|trusted|player> <0-1> | !obey <player> <0-1|reset> | !obey who <...> | !obey conscience on|off
        const [what, value] = rest
        const o = config.obedience
        if (!what) {
          const per = Object.entries(o.players || {}).map(([k, v]) => `${k}:${v}`).join(' ')
          return reply(`levels owner ${o.levels.owner} admin ${o.levels.admin} trusted ${o.levels.trusted} player ${o.levels.player} | who: ${o.whoCanInstruct} | conscience override: ${o.overrideConscience ? 'on' : 'off'}${per ? ` | players: ${per}` : ''}`)
        }
        if (what === 'who') { const r = agent.applySetting('obedience.whoCanInstruct', value, username); return reply(r.ok ? `requests now from: ${r.value}` : r.error) }
        if (what === 'conscience') { const r = agent.applySetting('obedience.overrideConscience', value, username); return reply(r.ok ? `conscience override ${r.value ? 'on' : 'off'}` : r.error) }
        if (['owner', 'admin', 'trusted', 'player'].includes(what)) {
          const r = agent.applySetting(`obedience.levels.${what}`, value, username)
          return reply(r.ok ? `${what} obedience = ${r.value}` : r.error)
        }
        // A specific player.
        const target = social.role(what)
        if (target !== 'player' && social.role(username) !== 'owner') return reply(`only owners can set obedience for ${target}s.`)
        if (value === 'reset') { delete o.players[what.toLowerCase()]; agent.learning.markDirty(); return reply(`${what} uses their role's level again.`) }
        const n = Number(String(value).replace('%', '')) / (String(value).endsWith('%') ? 100 : 1)
        if (!Number.isFinite(n)) return reply('usage: obey <owner|admin|trusted|player|name> <0-1>  ·  obey who <everyone|trusted|admins|owners|nobody>')
        o.players[what.toLowerCase()] = Math.min(1, Math.max(0, n))
        agent.learning.markDirty()
        return reply(`${what} obedience = ${o.players[what.toLowerCase()]}`)
      }

      case 'iq':
      case 'intelligence': {
        const level = levelName(rest[0]) || (rest[0] || '').toLowerCase()
        const intel = agent.intelligence
        if (!level) return reply(`intelligence: ${intel.describe()}${config.intelligence.learn ? ' (learning)' : ''}. levels: ${IQ_LEVELS.join(', ')}`)
        if (level === 'learn') { const r = agent.applySetting('intelligence.learn', rest[1] ?? 'on', username); return reply(r.ok ? `learning ${r.value ? 'on' : 'off'}.` : r.error) }
        const r = agent.applySetting('intelligence.level', level, username)
        return reply(r.ok ? `intelligence set to ${IQ_LABELS[r.value]}.` : r.error)
      }

      case 'mind': {
        // !mind | !mind like <text> | !mind style <playstyle> | !mind risk <0-1> | !mind curious <0-1> | !mind add <instruction> | !mind clear
        const m = config.mind
        const [sub, ...words] = rest
        const text = words.join(' ')
        if (!sub) return reply(`thinks like: ${m.thinkLike || '(itself)'} | style: ${m.playstyle} | risk ${m.riskTolerance} | curiosity ${m.curiosity} | rules: ${m.instructions.length ? m.instructions.join('; ') : 'none'}`.slice(0, 250))
        const map = { like: 'mind.thinkLike', style: 'mind.playstyle', risk: 'mind.riskTolerance', curious: 'mind.curiosity', curiosity: 'mind.curiosity' }
        if (map[sub]) { const r = agent.applySetting(map[sub], text, username); return reply(r.ok ? `${map[sub]} = ${JSON.stringify(r.value)}` : r.error) }
        if (sub === 'add' && text) { m.instructions.push(text.slice(0, 160)); agent.settingOverrides['mind.instructions'] = m.instructions; agent.learning.markDirty(); return reply(`ok, I'll remember: ${text}`) }
        if (sub === 'clear') { m.instructions = []; agent.settingOverrides['mind.instructions'] = []; agent.learning.markDirty(); return reply('standing instructions cleared.') }
        return reply('usage: mind [like <text> | style <balanced|survivalist|builder|explorer|fighter|helper|trader|miner> | risk <0-1> | curious <0-1> | add <rule> | clear]')
      }

      case 'chests': {
        const near = agent.containers.nearest(bot.entity.position, 3)
        return reply(near.length ? near.join(' | ').slice(0, 250) : "haven't looked in any chests around here.")
      }

      case 'hardcore': {
        const want = (rest[0] || '').toLowerCase()
        if (['on', 'off', 'auto'].includes(want)) {
          const r = agent.applySetting('mind.hardcore', want, username)
          if (!r.ok) return reply(r.error)
          safe(() => agent.refreshMovements())
          safe(() => agent.run())
          return reply(agent.oneLife?.() ? `one life it is. ${agent.runLine()}`.trim().slice(0, 250) : 'ok, playing normally (deaths are just deaths).')
        }
        if (want) return reply('usage: hardcore [on | off | auto]')
        const best = agent.runs?.best
        return reply((agent.oneLife?.() ? `one life: ${agent.runLine() || 'no run yet'}` : `not playing on one life (mind.hardcore = ${config.mind.hardcore})${best ? `. best run: ${fmtRun(best)}` : ''}`).slice(0, 250))
      }

      case 'play': case 'hunt': case 'duel': case 'share': case 'requests': case 'promises':
        return reply(String(agent.together.command(cmd, rest, username) || 'ok.').slice(0, 250))

      case 'thoughts': {
        const th = agent.mind?.recent(4, 600000).map((t) => t.text) || []
        const rd = agent.mind?.reading(2) || []
        return reply((th.length ? th.join(' | ') : rd.length ? rd.join(' | ') : 'nothing much on my mind').slice(0, 250))
      }

      case 'senses': {
        const sm = agent.senses.summary()
        return reply(`suspicion: ${sm.suspicion} | heard: ${sm.heard.slice(-3).join('; ') || 'nothing'} | noticed: ${sm.noticed.slice(-2).join('; ') || 'nothing'}`.slice(0, 250))
      }

      case 'build': {
        const plan = agent.builder.current
        if (rest[0] === 'cancel') { agent.builder.current = null; agent.learning.markDirty(); return reply(plan ? `dropped ${plan.name}.` : 'no plan.') }
        if (!plan) return reply(`no building plan. built so far: ${agent.builder.history.map((h) => h.name).join(', ') || 'nothing'}`)
        const { missing } = building.remaining(plan, bot)
        const miss = Object.entries(missing).map(([k, v]) => `${v} ${k}`).join(', ')
        return reply(`${building.describePlan(plan)}${miss ? ` missing: ${miss}` : ''}`.slice(0, 250))
      }

      case 'rules': {
        // !rules | !rules forget <n> | !rules clear
        const e = agent.etiquette
        if (rest[0] === 'clear') { e.rules = []; agent.learning?.markDirty(); return reply('forgot every rule.') }
        if (rest[0] === 'forget') { const r = e.rules[Number(rest[1]) - 1]; if (!r) return reply('no such rule (see !rules).'); e.drop(r.id); return reply(`forgot: ${r.what}`) }
        if (!e.rules.length) return reply(`no rules yet. server: ${e.serverType()}, lawfulness ${e.lawfulness()}`)
        return reply(e.rules.map((r, i) => `${i + 1}) ${r.kind === 'require' ? 'always' : 'never'}: ${r.what}${r.area ? ' (there)' : ''}`).join(' | ').slice(0, 250))
      }
      case 'tasks': {
        if (rest[0] === 'clear') {
          for (const t of [...agent.tasks.tasks]) agent.tasks.forget(t, `cleared by ${username}`)
          return reply('cleared all tasks.')
        }
        const t = agent.tasks
        const a = t.active()
        const parts = []
        if (a) parts.push(`doing: ${a.description} for ${a.from}${['gather', 'craft'].includes(a.kind) ? ` (${t.progress(a)}/${a.commitCount})` : ''}`)
        const q = t.queued()
        if (q.length) parts.push(`later: ${q.map((x) => `${x.description} (${x.from})`).join(', ')}`)
        const forgot = t.history.filter((x) => x.status === 'forgotten').slice(-2)
        if (forgot.length) parts.push(`forgot: ${forgot.map((x) => `${x.description} (${x.from})`).join(', ')}`)
        return reply(parts.join(' | ').slice(0, 250) || 'not doing anything for anyone.')
      }

      case 'admin': {
        const [sub, who] = rest
        if (sub === 'add' && who) { agent.setAdmin(who, true); return reply(`${who} is now an admin.`) }
        if (sub === 'remove' && who) { agent.setAdmin(who, false); return reply(`${who} is no longer an admin.`) }
        const all = [...config.behavior.admins, ...agent.runtimeAdmins]
        return reply(`admins: ${all.join(', ') || 'none'} | usage: admin add|remove <player>`)
      }

      case 'set': {
        const [key, ...v] = rest
        if (!key) return reply(`usage: set <key> <value>. keys: ${Object.keys(SETTABLE).join(', ')}`.slice(0, 250))
        if (v[0] === 'reset') { const r = agent.resetSetting(key, username); return reply(r.ok ? `${key} reset to ${JSON.stringify(r.value)}` : r.error) }
        const r = agent.applySetting(key, v.join(' '), username)
        return reply(r.ok ? `${key} = ${JSON.stringify(r.value)}` : r.error)
      }
      case 'get': {
        if (!SETTABLE[arg]) return reply(`unknown key. keys: ${Object.keys(SETTABLE).join(', ')}`.slice(0, 250))
        return reply(`${arg} = ${JSON.stringify(getPath(config, arg))}`)
      }
      case 'settings': {
        if (rest[0] === 'reset') {
          for (const k of Object.keys(agent.settingOverrides)) agent.resetSetting(k, username)
          return reply('all in-game settings reset to config.json values.')
        }
        const o = agent.settingOverrides
        return reply(Object.keys(o).length ? `changed in game: ${Object.entries(o).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ')}`.slice(0, 250) : 'no in-game changes; using config.json.')
      }
      case 'lessons': {
        const l = agent.learning.lessons.top(5)
        const combat = agent.learning.combat.summary(3)
        return reply([...l, ...combat].join(' | ').slice(0, 250) || 'nothing learned yet.')
      }
      case 'save':
        agent.learning.save()
        return reply('saved.')

      case 'help':
      default:
        return reply('commands: status stop pause resume come follow goal goals play hunt duel share requests viewer mode emotion trust obey tasks build chests senses iq mind admin set get settings persona reactions lessons forget save')
    }
  }
}

// ---------------------------------------------------------------------------
// In-game settings (!set / !emotion): what may change and how values parse
// ---------------------------------------------------------------------------

const num = (min, max) => ({ type: 'number', min, max })
const BOOL = { type: 'boolean' }
const oneOf = (...values) => ({ type: 'enum', values })

const SETTABLE = {
  'play.mode': oneOf(...modes.MODES),
  'play.manhunt.headStartMinutes': num(0, 240),
  'play.manhunt.lives': num(0, 100),
  'play.manhunt.timeLimitMinutes': num(0, 1440),
  'play.pvp.firstTo': num(1, 50),
  'play.pvp.until': oneOf('low', 'death'),
  'play.pvp.kit': { type: 'string', max: 40 },
  'play.rival.attack': oneOf('ready', 'sight', 'never'),
  'play.server.base': oneOf('auto', 'own', 'join'),
  'play.server.shareChests': BOOL,
  'chat.pace': BOOL,
  'chat.mode': oneOf(...CHAT_MODES),
  'chat.respondTo': oneOf('mentions', 'everyone', 'whitelist'),
  'chat.unaddressedReplyChance': num(0, 1),
  'chat.unprompted.chance': num(0, 1),
  'chat.unprompted.intervalSeconds': num(10, 3600),
  'chat.reactionsInRespondMode': BOOL,
  'chat.goalChangeInterrupts': BOOL,
  'reactions.enabled': BOOL,
  'reflexes.enabled': BOOL,
  'goals.selfDirected': BOOL,
  'goals.keepSetGoals': BOOL,
  'goals.plan': BOOL,
  'goals.replanMinutes': num(0, 240),
  'pvp.rethinkSeconds': num(0, 60),
  'behavior.allowRespawnOnPurpose': BOOL,
  'reflexes.falls': BOOL,
  'reflexes.hitReactions': BOOL,
  'reflexes.truce': BOOL,
  'reactions.gestures': BOOL,
  'obedience.levels.owner': num(0, 1),
  'obedience.levels.admin': num(0, 1),
  'obedience.levels.trusted': num(0, 1),
  'obedience.levels.player': num(0, 1),
  'obedience.whoCanInstruct': oneOf('everyone', 'trusted', 'admins', 'owners', 'nobody'),
  'obedience.overrideConscience': BOOL,
  'chat.stopToType': BOOL,
  'chat.urgent': BOOL,
  'intelligence.level': oneOf(...IQ_LEVELS),
  'intelligence.learn': BOOL,
  'intelligence.learnRate': num(0, 5),
  'intelligence.allowXray': BOOL,
  'mind.thinkLike': { type: 'string', max: 200 },
  'mind.playstyle': oneOf('balanced', 'survivalist', 'builder', 'explorer', 'fighter', 'helper', 'trader', 'miner'),
  'mind.riskTolerance': num(0, 1),
  'mind.curiosity': num(0, 1),
  'mind.hardcore': oneOf('auto', 'on', 'off'),
  'mind.understanding': BOOL,
  'mind.takeChances': BOOL,
  'senses.realisticSight': BOOL,
  'senses.fieldOfView': BOOL,
  'behavior.naturalStops': BOOL,
  'behavior.straightPaths': BOOL,
  'behavior.pushedByOthers': BOOL,
  'behavior.closeDoors': BOOL,
  'behavior.crawling': BOOL,
  'behavior.lively': BOOL,
  'behavior.hotbar': BOOL,
  'behavior.imprecise': BOOL,
  'behavior.vanillaClient': BOOL,
  'behavior.aimedHits': BOOL,
  'behavior.swimming': oneOf('auto', 'swim', 'paddle', 'off'),
  'behavior.hotbarHabit': oneOf('auto', 'keys', 'wheel', 'mixed'),
  'behavior.craftByHand': BOOL,
  'behavior.menuTime': BOOL,
  'behavior.watchWhileBusy': BOOL,
  'senses.hearing': BOOL,
  'senses.particles': BOOL,
  'senses.investigate': BOOL,
  'senses.suspicionThreshold': num(0.2, 5),
  'behavior.respectPrivateChests': BOOL,
  'behavior.noGrief': BOOL,
  'behavior.mainWeapon': oneOf('auto', 'sword', 'axe', 'mace', 'trident', 'spear'),
  'busyWork.enabled': BOOL,
  'emotions.enabled': BOOL,
  'emotions.volatility': num(0, 3),
  'emotions.decayPerMinute': num(0, 1),
  'emotions.lock': { type: 'enum', values: [null, ...Object.keys(LABEL_TO_CORE)] },
  'emotions.lockIntensity': num(1, 10),
  'trust.enabled': BOOL,
  'trust.initial': num(0, 100),
  'trust.recoveryPerHour': num(0, 100),
  'trust.ignoreHostileChance': num(0, 1),
  'pvp.mode': oneOf('never', 'defensive', 'always'),
  'pvp.allowSparring': BOOL,
  'pvp.neverAttackOwners': BOOL,
  'learning.reflect': BOOL,
  'learning.epsilon': num(0, 1)
}

function getPath (obj, key) {
  return key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj)
}

function setPath (obj, key, value) {
  const parts = key.split('.')
  const last = parts.pop()
  const target = parts.reduce((o, k) => (o[k] = isPlainObject(o[k]) ? o[k] : {}), obj)
  target[last] = value
}

/** Parse a string from chat into a validated setting value. */
function parseSetting (key, raw) {
  const spec = SETTABLE[key]
  if (!spec) return { error: `"${key}" can't be changed in game.` }
  let v = typeof raw === 'string' ? raw.trim() : raw
  if (key === 'intelligence.level') v = levelName(v) || v // a level's old name ("hardcore") is the same level
  switch (spec.type) {
    case 'number': {
      const n = typeof v === 'number' ? v : Number(String(v).replace('%', '')) / (String(v).endsWith('%') ? 100 : 1)
      if (!Number.isFinite(n)) return { error: `${key} needs a number between ${spec.min} and ${spec.max}.` }
      return { value: Math.min(spec.max, Math.max(spec.min, n)) }
    }
    case 'boolean': {
      if (typeof v === 'boolean') return { value: v }
      if (/^(on|true|yes|1)$/i.test(v)) return { value: true }
      if (/^(off|false|no|0)$/i.test(v)) return { value: false }
      return { error: `${key} needs on/off.` }
    }
    case 'string': {
      const text = String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, spec.max || 200)
      return { value: /^(none|clear|off)$/i.test(text) ? '' : text }
    }
    case 'enum': {
      const val = v === null || /^(null|none|off)$/i.test(String(v)) ? null : String(v).toLowerCase()
      const match = spec.values.find((x) => (x === null ? val === null : x.toLowerCase() === val))
      if (match === undefined) return { error: `${key} must be one of: ${spec.values.filter(Boolean).join(', ')}` }
      return { value: match }
    }
  }
  return { error: 'unsupported setting' }
}

// ===========================================================================
// SmallTalk — unprompted messages on a randomised timer
// ===========================================================================

class SmallTalk {
  constructor (agent) {
    this.agent = agent
    this.timer = null
    this.running = false
  }

  start () {
    this.running = true
    this.schedule()
  }

  stop () {
    this.running = false
    clearTimeout(this.timer)
  }

  schedule () {
    if (!this.running) return
    const base = this.agent.config.chat.unprompted.intervalSeconds * 1000
    this.timer = setTimeout(() => {
      this.tick().catch((err) => this.agent.log.debug(`smalltalk skipped: ${err.message}`)).finally(() => this.schedule())
    }, randomBetween(base * 0.7, base * 1.3))
  }

  /**
   * Something worth asking a nearby player about, or null: a thread left open last time they talked, what they're
   * building / farming / mining right now, or an item in their hand it doesn't know. Each thing once in 10 minutes.
   */
  curiousAbout (others) {
    const agent = this.agent
    const { bot, social } = agent
    this.asked ||= new Map()
    const fresh = (key) => Date.now() - (this.asked.get(key) || 0) > 10 * 60000
    const done = (key, extra) => () => { this.asked.set(key, Date.now()); extra?.() }
    const me = bot.entity.position
    for (const name of others) {
      if (social.isHostile(name)) continue
      const e = bot.players[name]?.entity
      const lt = social.profile(name).lastTalk
      if (lt?.open && !lt.asked && Date.now() - lt.at > 10 * 60000 && fresh(`open|${name}`)) {
        return { player: name, prompt: `Last time you talked with ${name} (${ago(lt.at)}): ${lt.summary} Left open: ${lt.open}. Ask ${name} how that went.`, done: done(`open|${name}`, () => { lt.asked = true }) }
      }
      if (!e || e.position.distanceTo(me) > 20) continue
      const a = agent.activity?.of(name)
      if (a && ['building', 'farming', 'mining', 'chopping'].includes(a.label) && fresh(`act|${name}|${a.label}`)) {
        return { player: name, prompt: `You see ${name} ${describeActivity(a)}. Ask ${name} about it (what it's going to be, what they're after, or whether they want a hand).`, done: done(`act|${name}|${a.label}`) }
      }
      const held = e.heldItem?.name
      if (held && fresh(`item|${held}`)) {
        const unknown = itemsense.unfamiliar(bot.registry, [held], { tier: agent.knowledgeOpts().tier, max: 1 })[0]
        if (unknown && /don't know what this is/.test(unknown)) return { player: name, prompt: `${name} is holding a ${held.replace(/_/g, ' ')}. You've no idea what it's for. Ask ${name} what it does or where they got it.`, done: done(`item|${held}`) }
      }
    }
    return null
  }

  async tick () {
    const agent = this.agent
    const { bot, memory, personality, config } = agent
    const cfg = config.chat.unprompted
    if (!agent.chat.allows('unprompted') || !bot.entity || agent.dead || agent.dangerLevel() !== 'none') return
    if (Date.now() - memory.lastSelfChatAt < cfg.minSilenceSeconds * 1000) return
    const others = Object.keys(bot.players).filter((n) => n !== bot.username)
    if (cfg.requirePlayersOnline && others.length === 0) return
    if (cfg.requirePlayersNearby && !others.some((n) => bot.players[n]?.entity?.position.distanceTo(bot.entity.position) < 32)) return
    // Happy people chat more; sad or scared people go quiet.
    if (Math.random() > cfg.chance * agent.emotions.modifiers().talkativeness) return

    // Curious about someone? A real question about what they're doing, what they hold, or something left open.
    const subject = this.curiousAbout(others)
    if (subject && Math.random() < 0.35 + 0.5 * (config.mind?.curiosity ?? 0.5)) {
      const q = await agent.llm.chat([
        { role: 'system', content: `${personaBlock(personality, bot.username)}\n\nYou're curious and want to ask another player something. ONE short, natural question (under 14 words), in character, the way a player types it. No emojis, no quotes. Respond with ONLY JSON: {"message": "...", "emotion": "<${EMOTIONS.join('|')}>", "emotionIntensity": 1-10}` },
        { role: 'user', content: `${subject.prompt}\nHow you feel about ${subject.player}: ${agent.social.relationshipLine(subject.player)}\nRecent chat:\n${memory.chat.slice(-4).map((c) => `${c.self ? '(you) ' : ''}${c.from}: ${c.text}`).join('\n') || '(none)'}` }
      ], { schema: MESSAGE_SCHEMA, priority: PRIORITY.smalltalk, label: 'curious', temperature: 0.8 })
      if (q.message) {
        subject.done()
        agent.emotions.fromLabel(q.emotion, q.emotionIntensity)
        await agent.chat.send(q.message, 'unprompted')
      }
      return
    }

    const mine = memory.chat.filter((c) => c.self).slice(-5).map((c) => `- ${c.text}`).join('\n') || '- (nothing yet)'
    const system = `${personaBlock(personality, bot.username)}

You feel like saying something in Minecraft chat on your own, unprompted — like a real player would while playing.
Good topics: ${(personality.chatTopics || []).join('; ')}. Keep it to one short, natural message (under 15 words). No emojis, no quotes.
Say something about what is actually going on right now (your status, the recent chat or events), not filler. Do not repeat or paraphrase what you said recently, and skip stock phrases like gg. If nothing natural comes to mind, return "".
Respond with ONLY JSON: {"message": "...", "emotion": "<${EMOTIONS.join('|')}>", "emotionIntensity": 1-10}`
    const user = `Your status: ${briefStatus(agent.perception?.latest)}
How you feel: ${agent.emotions.describe()}
Recent events: ${memory.events.slice(-5).map((e) => e.text).join('; ') || 'none'}
Recent chat:
${memory.chat.slice(-6).map((c) => `${c.self ? '(you) ' : ''}${c.from}: ${c.text}`).join('\n') || '(none)'}
People online:
${agent.social.peopleSummary(others.slice(0, 5)) || 'none'}
Things you said recently:
${mine}`

    const out = await agent.llm.chat([{ role: 'system', content: system }, { role: 'user', content: user }],
      { schema: MESSAGE_SCHEMA, priority: PRIORITY.smalltalk, label: 'smalltalk', temperature: 0.9 })
    if (out.message) {
      agent.emotions.fromLabel(out.emotion, out.emotionIntensity)
      await agent.chat.send(out.message, 'unprompted')
    }
  }
}

// ===========================================================================
// EventReactor — personalised reactions to in-game events
// ===========================================================================

class EventReactor {
  constructor (agent) {
    this.agent = agent
    this.cooldowns = new Map()
    this.lastReactionAt = 0
    this.spawnedAt = 0
    this.prev = { health: 20, food: 20, phase: null, raining: false, level: null }
    this.healthLog = [] // { at, h } — to know health *before* a hit
    this.seenNearbyPlayers = new Map() // username -> last time seen nearby
    this.seenHostiles = new Set()
    this.drops = new Map() // item entity id -> { player, gift, deathOf, at, pos } (where it came from)
    this.broke = [] // blocks that just went: { pos, at }. What pops out of them nobody threw.
    this.deathSpots = [] // { player, pos, at }: players' items spill here when they die
    this.pendingDeathCause = null
    this.pendingKiller = null
  }

  /** Event config = global config ← personality overrides. */
  eventConfig (type) {
    const base = this.agent.config.reactions.events[type]
    const override = this.agent.personality.reactions?.[type]
    return base || override ? deepMerge(base || {}, override || {}) : null
  }

  healthBefore (bot) {
    const cutoff = Date.now() - 700
    const older = this.healthLog.filter((x) => x.at <= Date.now() - 150 && x.at >= cutoff)
    return Math.max(bot.health, ...older.map((x) => x.h), this.healthLog.length ? this.healthLog[this.healthLog.length - 1].h : bot.health)
  }

  attach (bot) {
    const agent = this.agent
    const { social, emotions, learning } = agent

    bot.once('spawn', () => {
      this.spawnedAt = Date.now()
      this.prev.level = bot.experience?.level ?? null
      // Give the player list a moment to fill in before greeting.
      setTimeout(() => this.trigger('spawn', {}), 3000)
    })

    bot.on('playerJoined', (player) => {
      if (player.username === bot.username || Date.now() - this.spawnedAt < 10000) return
      if (social.isHostile(player.username)) emotions.stimulate({ fear: 0.08, anger: 0.08 }, `${player.username} is back`)
      this.trigger('playerJoined', { player: player.username })
    })
    bot.on('playerLeft', (player) => {
      if (player.username === bot.username) return
      this.trigger('playerLeft', { player: player.username })
    })

    // Death messages ("Steve was slain by Alex") arrive as translated system chat.
    bot.on('message', (jsonMsg) => {
      const key = jsonMsg?.translate
      if (!key || !key.startsWith('death.')) return
      const victim = safe(() => jsonMsg.with?.[0]?.toString())
      const killerName = safe(() => jsonMsg.with?.[1]?.toString())
      const killer = killerName && bot.players[killerName] && killerName !== victim ? killerName : null
      const text = jsonMsg.toString()
      if (victim === bot.username) {
        this.pendingDeathCause = text
        this.pendingKiller = killer
      } else if (victim) {
        if (killer) social.onPlayerKilled(victim, killer)
        const pos = bot.players[victim]?.entity?.position?.clone()
        if (pos) this.deathSpots = [...this.deathSpots.filter((d) => Date.now() - d.at < 300000), { player: victim, pos, at: Date.now() }]
        const game = agent.together?.inGame(victim) // a hunt or a duel has its own words for it
        safe(() => agent.together?.onPlayerDeath(victim, { cause: text.replace(victim, '').trim(), killer }))
        if (!game) this.trigger('playerDied', { player: victim, cause: text })
      }
    })

    bot.on('death', () => {
      if (bot.entity) agent.ownDeath = { pos: bot.entity.position.clone(), at: Date.now() } // our things lie here for 5 minutes
      const cause = this.pendingDeathCause || 'unknown causes'
      const killer = this.pendingKiller
      if (bot.entity && agent.executor?.current?.name !== 'respawn') agent.places.onDeath(bot.entity.position.clone(), String(bot.game?.dimension), killer ? `killed by ${killer}` : cause)
      learning.stats.deaths++
      if (agent.log.tally) agent.log.tally.deaths++
      learning.markDirty()
      safe(() => agent.endRun(killer ? `killed by ${killer}` : cause)) // on one life, that was the run (mind.hardcore)
      agent.tasks.onDeath()
      const onPurpose = agent.executor?.current?.name === 'respawn'
      // Killed in a manhunt or a duel: part of the game, no grudge, and the game has its own line for it.
      const game = Boolean(killer && agent.together?.inGame(killer))
      const busyHunting = agent.together?.hunt.phase === 'hunting'
      safe(() => agent.together?.onOwnDeath())
      if (onPurpose) {
        // Its own choice: no grief, no danger zone, no lesson about avoiding it.
        this.trigger('death', { cause, onPurpose: agent.executor.current.args?.reason || 'it chose to' })
        this.pendingDeathCause = null
        this.pendingKiller = null
        return
      }
      if (game) {
        agent.memory.addEvent('death', `${killer} got you (${cause}): part of the game, no hard feelings.`)
        emotions.stimulate({ surprise: 0.1, anger: 0.05 }, `${killer} got you`)
      } else if (killer) {
        social.onKilledBy(killer)
        this.trigger('killedByPlayer', { player: killer, cause })
      } else {
        emotions.stimulate({ sadness: 0.35, fear: 0.15 }, 'you died')
        // Environmental deaths teach the pathfinder to avoid that spot.
        if (/lava|fell|fall|drown|burn|fire|suffocat|void|magma|cactus|berry|blew up|explod|withered|froze/i.test(cause) && bot.entity) {
          learning.movement.addDanger(bot.entity.position, cause.replace(bot.username, 'you'), 3)
        }
        if (!busyHunting) this.trigger('death', { cause })
      }
      learning.reflect(`You died: "${cause}". Just before: ${agent.memory.events.slice(-4).map((e) => e.text).join('; ')}`)
      agent.intelligence.addXp('survival', 2)
      agent.learnFacts(`${cause} ${agent.memory.events.slice(-3).map((e) => e.text).join(' ')}`, 'dying', 0.6)
      this.pendingDeathCause = null
      this.pendingKiller = null
    })

    // On 1.20+ the server tells us who caused the damage; older versions: guess from arm swings.
    bot.on('entityHurt', (entity, source) => {
      if (!entity) return
      if (entity === bot.entity) return this.onSelfHurt(bot, source)
      const attacker = source?.type === 'player' ? source : source ? null : this.guessAttackerOf(bot, entity)
      if (attacker) social.onEntityHarmed(entity, attacker)
    })
    bot.on('entitySwingArm', (entity) => social.onSwing(entity))
    // Out of range: the last place is where they went out of it.
    bot.on('entityGone', (entity) => {
      if (entity?.type === 'player' && entity.username && agent.whereIs?.(entity.username)) agent.whereabouts.note(entity.username, entity.position, String(bot.game?.dimension))
    })
    bot.on('entityUncrouch', (entity) => social.onCrouch(entity))

    // Remember where each dropped item came from: tossed to us (a gift), dropped by a player for themselves,
    // or spilled where someone died. That decides whether picking it up is fine (pickup.js).
    // The item can arrive a moment before or after the news that its block is gone: both ways round are looked at.
    const outOf = (b, pos, at) => Math.abs(b.at - at) < 700 && b.pos.distanceTo(pos) < 1.3
    bot.on('blockUpdate', (was, is) => {
      if (!was || !is || /^(?:air|cave_air|void_air|water|lava)$/.test(was.name) || !/^(?:air|cave_air|water)$/.test(is.name)) return
      const b = { pos: is.position.offset(0.5, 0.5, 0.5), at: Date.now() }
      this.broke.push(b)
      if (this.broke.length > 30) this.broke.shift()
      for (const [id, d] of this.drops) if (d.player && d.pos && outOf(b, d.pos, d.at)) this.drops.delete(id)
    })
    bot.on('entitySpawn', (entity) => {
      if (entity.name !== 'item') return
      const now = Date.now()
      if (this.broke.some((b) => outOf(b, entity.position, now))) return
      const death = this.deathSpots.find((d) => now - d.at < 3000 && d.pos && d.pos.distanceTo(entity.position) < 4)
      const thrower = Object.values(bot.players)
        .map((p) => p.entity)
        .find((e) => e && e !== bot.entity && e.position.offset(0, 1.3, 0).distanceTo(entity.position) < 1.6)
      if (death) this.drops.set(entity.id, { deathOf: death.player, at: now })
      else if (thrower) {
        // Tossed our way (they're facing us and we're close) = a gift; otherwise it's their own drop.
        const me = bot.entity?.position
        const toMe = me && me.minus(thrower.position)
        const facing = toMe && Math.abs(angleDiff(Math.atan2(-toMe.x, -toMe.z), thrower.yaw)) < 0.6
        const gift = Boolean(me && facing && toMe.norm() < 8)
        this.drops.set(entity.id, { player: thrower.username, gift, at: now, pos: entity.position.clone() })
      }
      if (this.drops.size > 200) for (const [id, d] of this.drops) if (now - d.at > 300000) this.drops.delete(id)
    })
    bot.on('playerCollect', (collector, collected) => {
      if (collector !== bot.entity) return
      const item = safe(() => collected.getDroppedItem?.())
      if (!item) return
      const from = this.drops.get(collected.id)
      this.drops.delete(collected.id)
      const trade = from?.player && Date.now() - from.at < 60000 && safe(() => this.agent.together?.received(from.player, item.name, item.count))
      if (from?.gift && !trade && Date.now() - from.at < 60000) social.onGift(from.player, item.name, item.count)
      this.trigger('itemPickup', { item: item.name })
    })

    bot.on('health', () => {
      this.healthLog.push({ at: Date.now(), h: bot.health })
      if (this.healthLog.length > 20) this.healthLog.shift()
      const low = this.eventConfig('lowHealth')?.threshold ?? 8
      const hungry = this.eventConfig('hungry')?.threshold ?? 6
      if (bot.health > 0 && bot.health <= low && this.prev.health > low) {
        emotions.stimulate({ fear: 0.25 }, 'your health is low')
        this.trigger('lowHealth', { health: Math.round(bot.health) })
      }
      if (bot.food <= hungry && this.prev.food > hungry) {
        emotions.stimulate({ anger: 0.05, sadness: 0.05 }, "you're hungry")
        this.trigger('hungry', { food: bot.food })
      }
      this.prev.health = bot.health
      this.prev.food = bot.food
    })

    bot.on('time', () => {
      const phase = timePhase(bot.time.timeOfDay)
      if (this.prev.phase && phase !== this.prev.phase) {
        if (phase === 'night') { emotions.stimulate({ fear: 0.08 }, 'night is falling'); this.trigger('nightfall', {}) }
        if (phase === 'dawn') { emotions.stimulate({ joy: 0.06, fear: -0.1 }); this.trigger('daybreak', {}) }
      }
      this.prev.phase = phase
    })

    bot.on('rain', () => {
      if (bot.isRaining && !this.prev.raining) { emotions.stimulate({ sadness: 0.03 }); this.trigger('rainStart', {}) }
      this.prev.raining = bot.isRaining
    })

    bot.on('experience', () => {
      const level = bot.experience?.level
      if (this.prev.level !== null && level > this.prev.level) { emotions.stimulate({ joy: 0.15 }, `you reached level ${level}`); this.trigger('levelUp', { level }) }
      this.prev.level = level
    })
  }

  onSelfHurt (bot, source) {
    const agent = this.agent
    const { social, emotions, learning } = agent
    agent.lastHurtAt = Date.now()
    safe(() => agent.mind?.onHurt()) // whatever just bit it, it understands now (understand.js)
    const before = this.healthBefore(bot)
    const attacker = source?.type === 'player' ? source : source ? null : social.guessAttacker(bot)
    const delay = agent.brain?.feelHit?.() || 0 // one reaction time per hit, for the flinch and for what it does about it

    if (attacker) {
      agent.lastAttacker = { name: attacker.username, id: attacker.id, at: Date.now() }
      social.onHurtBy(attacker, { botHealthBefore: before })
      // One punch is a flinch; a weapon, repeated hits or a known enemy is a real attack.
      const serious = social.isHostile(attacker.username) || social.t(attacker.username).hits.length >= 2 || Boolean(attacker.heldItem && WEAPON.test(attacker.heldItem.name))
      agent.reflexes?.onHurt({ attacker, serious, delay })
    } else {
      const mob = source || Object.values(bot.entities)
        .filter((e) => e !== bot.entity && e.kind === 'Hostile mobs' && e.position.distanceTo(bot.entity.position) < 6)
        .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0]
      if (mob) {
        agent.lastMobHit = { id: mob.id, at: Date.now() }
        emotions.stimulate({ fear: 0.1, anger: 0.05 }, `a ${mob.name} is attacking you`)
        agent.reflexes?.onHurt({ attacker: mob, serious: true, delay })
      } else if (agent.recentFallSpeed < -0.6) {
        // Fell while moving: probably bad parkour. Enough of these and parkour gets switched off for a while.
        if (learning.movement.recordFall()) agent.memory.addEvent('learning', 'You keep hurting yourself jumping around, so you stop doing risky parkour jumps for a while.')
      } else if (!combat.isOnFire(bot.entity) && !bot.entity.isInLava && bot.oxygenLevel > 0 && bot.food > 0) {
        agent.reflexes?.onHurt({ attacker: null, serious: false, delay }) // hit by something we can't see
      }
      this.trigger('hurt', { attacker: mob ? mob.name : 'something', health: Math.round(bot.health) })
    }
    agent.brain?.onDamage()
  }

  /** Pre-1.20: a player who just swung their arm right next to the victim. */
  guessAttackerOf (bot, victim) {
    return Object.values(bot.players)
      .map((p) => p.entity)
      .find((e) => e && e !== bot.entity && e !== victim && e.position.distanceTo(victim.position) < 4.5 &&
        Date.now() - this.agent.social.t(e.username).swingAt < 600) || null
  }

  /** Called on every perception tick to detect proximity-based events. */
  observe (state) {
    const now = Date.now()
    for (const e of state.nearbyEntities) {
      if (e.kind === 'player' && e.distance < 8) {
        const last = this.seenNearbyPlayers.get(e.name)
        if (!last || now - last > 120000) this.trigger('playerNearby', { player: e.name, entityId: e.id })
        this.seenNearbyPlayers.set(e.name, now)
      }
      if (e.kind === 'hostile' && e.distance < 12 && !this.seenHostiles.has(e.id)) {
        this.seenHostiles.add(e.id)
        this.trigger('hostileNearby', { mob: e.name, entityId: e.id })
      }
    }
    if (this.seenHostiles.size > 500) this.seenHostiles.clear()
  }

  describe (type, d) {
    const name = this.agent.bot.username
    switch (type) {
      case 'spawn': return `You (${name}) just joined the server. Online: ${Object.keys(this.agent.bot.players).filter((n) => n !== name).join(', ') || 'nobody'}.`
      case 'playerJoined': return `${d.player} joined the game.`
      case 'playerLeft': return `${d.player} left the game.`
      case 'playerNearby': return `${d.player} came close to you.`
      case 'death': return d.onPurpose ? `You died on purpose (${d.onPurpose}). You respawned; your items are where you died.` : `You died (${d.cause}). You respawned and lost your items where you died.`
      case 'killedByPlayer': return `${d.player} killed you (${d.cause}). You respawned and lost your items.`
      case 'hurt': return `You took damage from ${d.attacker} (health ${d.health}/20).`
      case 'attackedByPlayer': return `${d.player} hit you with ${d.item === 'fist' ? 'their fist' : `a ${d.item}`}${d.streak > 1 ? ` (${d.streak} hits in a row)` : ''}. Your trust in them: ${d.trust}/100.`
      case 'lowHealth': return `Your health is low (${d.health}/20).`
      case 'hungry': return `You are getting hungry (food ${d.food}/20).`
      case 'playerDied': return `${d.player} died: "${d.cause}".`
      case 'killedMob': return `You killed a ${d.mob}.`
      case 'hostileNearby': return `A hostile ${d.mob} appeared nearby.`
      case 'toolBroke': return `Your ${d.item} broke.`
      case 'nightfall': return 'Night is falling.'
      case 'daybreak': return 'The sun is rising.'
      case 'rainStart': return 'It started raining.'
      case 'levelUp': return `You reached XP level ${d.level}.`
      case 'itemPickup': return `You picked up ${d.item}.`
      case 'gift': return `${d.player} gave you ${d.count} ${d.item}.`
      case 'promiseKept': return `${d.player} kept their promise: ${d.promise}.`
      case 'promiseBroken': return `${d.player} broke their promise: ${d.promise}.`
      case 'harmNearby': return `${d.player} attacked ${d.victim} right next to you.`
      case 'crouchGreeting': return `${d.player} crouch-greeted you (a friendly hello).`
      case 'wonFight': return `You won a fight against ${d.label}.`
      case 'lostFight': return `You had to back off from a fight with ${d.label}.`
      case 'taskDone': return `You finished what ${d.player} asked: ${d.task}.`
      case 'buildDone': return `You finished building ${d.name}.`
      case 'clutch': return `You fell ${d.height} blocks and ${d.what}.`
      case 'truce': return `${d.player} asked you to stop fighting, and you agreed.`
      case 'taskPartial': return `You only partly did what ${d.player} asked (${d.task}): ${d.done} of ${d.count}${d.reason ? ` — ${d.reason}` : ''}.`
      case 'taskAbandoned': return `You gave up on what ${d.player} asked (${d.task})${d.reason ? ` — ${d.reason}` : ''}.`
      default: return `${type} happened.`
    }
  }

  fill (template, d) {
    const vars = { name: this.agent.personality.name || this.agent.bot.username, ...d }
    return template.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m))
  }

  trigger (type, data = {}) {
    const agent = this.agent
    const { memory, config, bot, log } = agent
    if (!bot?.entity && type !== 'death' && type !== 'killedByPlayer') return
    const text = this.describe(type, data)
    // Remember the event so the decision loop can take it into account (trust changes are logged by social.js).
    if (!REMEMBERED_BY_SOCIAL.has(type)) memory.addEvent(type, text)
    log.debug(`event ${type}: ${text}`)

    const cfg = this.eventConfig(type)
    if (!config.reactions.enabled || !cfg || !cfg.enabled) return

    const now = Date.now()
    const key = cfg.perTarget && data.player ? `${type}:${data.player}` : type
    if (now - (this.cooldowns.get(key) || 0) < (cfg.cooldownSec || 0) * 1000) return
    // Spawn greetings and task hand-overs ("here you go") always get through the global cooldown.
    if (!ALWAYS_REACT.has(type) && now - this.lastReactionAt < config.reactions.globalCooldownSec * 1000) return
    // Someone is waiting for an answer: "got it" about a sheep right then reads as the answer.
    if (/^(?:killedMob|itemPickup|blockMined|crafted)$/.test(type) && (agent.responder?.pending?.length || agent.responder?.reading)) return
    if (Math.random() > (cfg.chance ?? 1)) return
    this.cooldowns.set(key, now)
    this.lastReactionAt = now

    this.react(type, cfg, data, text).catch((err) => log.debug(`reaction ${type} failed: ${err.message}`))
  }

  async react (type, cfg, data, text) {
    const agent = this.agent
    const { bot, config, executor, personality, social, emotions } = agent
    const wary = data.player && social.profile(data.player).trust < config.trust.waryBelow

    // Body language first — only when idle so we don't fight the current action for control.
    // Nobody waves at someone who just stabbed them.
    const friendlyGesture = ['wave', 'crouch', 'nod', 'jump', 'spin'].includes(cfg.gesture)
    if (cfg.gesture && config.reactions.gestures && !executor.busy && !agent.dead && !(wary && friendlyGesture)) {
      const target = data.player ? bot.players[data.player]?.entity : data.entityId ? bot.entities[data.entityId] : null
      if (target) await bot.lookAt(target.position.offset(0, target.height ?? 1.6, 0)).catch(() => {})
      await performGesture(bot, cfg.gesture).catch(() => {})
    }

    const style = cfg.style || 'template'
    const templates = (wary && cfg.templatesWary?.length) ? cfg.templatesWary : cfg.templates
    if (style === 'gesture' || style === 'silent' || !agent.chat.allows('reaction')) {
      // gesture-style events may still have a line of chat as a fallback when idle
      if (style === 'gesture' && templates?.length && agent.chat.allows('reaction') && Math.random() < 0.3 && !wary) {
        await agent.chat.send(this.fill(pick(templates), data), 'reaction')
      }
      return
    }

    let message = null
    if (style === 'llm') {
      try {
        const system = `${personaBlock(personality, bot.username)}

Something just happened in the game. React to THIS event specifically, the way your character genuinely would, with ONE very short chat message (under 12 words). Staying quiet ("") is fine and often best. No stock phrases like gg, ez or lol unless they truly fit what happened. No emojis, no quotes.
Respond with ONLY JSON: {"message": "...", "emotion": "<${EMOTIONS.join('|')}>", "emotionIntensity": 1-10}`
        const about = data.player ? `\nHow you feel about ${data.player}: ${social.relationshipLine(data.player, { notes: 3 })}` : ''
        const out = await agent.llm.chat([
          { role: 'system', content: system },
          { role: 'user', content: `Event: ${text}\nHow you feel: ${emotions.describe()}${about}\nYour status: ${briefStatus(agent.perception?.latest)}\nRecent chat:\n${agent.memory.chat.slice(-5).map((c) => `${c.self ? '(you) ' : ''}${c.from}: ${c.text}`).join('\n') || '(none)'}` }
        ], { schema: MESSAGE_SCHEMA, priority: PRIORITY.reaction, label: `reaction:${type}`, temperature: 0.9 })
        emotions.fromLabel(out.emotion, out.emotionIntensity)
        message = out.message
      } catch (err) {
        agent.log.debug(`LLM reaction failed, using template: ${err.message}`)
      }
    }
    if (message === null && templates?.length) message = this.fill(pick(templates), data)
    if (message) await agent.chat.send(message, 'reaction')
  }
}

// These already write a (more detailed) memory event through social.js.
const ALWAYS_REACT = new Set(['spawn', 'taskDone', 'taskPartial', 'taskAbandoned', 'buildDone'])
const REMEMBERED_BY_SOCIAL = new Set(['attackedByPlayer', 'gift', 'promiseKept', 'promiseBroken', 'harmNearby', 'taskDone', 'taskPartial', 'taskAbandoned', 'buildDone'])

// ===========================================================================
// Brain — the throttled perceive → decide → act loop
// ===========================================================================

/** Which skill domain each action trains. */
/** Actions that are safe to start while a decision is pending and to drop again when it arrives (Brain.meanwhileWork). */
const MEANWHILE_OK = new Set(['goBackTo', 'mineBlock', 'collectDrops', 'explore', 'moveToBlock', 'craftItem', 'eatFood', 'placeTorch', 'harvestCrops', 'stripMine', 'equipItem', 'inspectContainer', 'readSigns', 'organizeHotbar'])

const ACTION_DOMAINS = {
  attackTarget: 'combat', retreat: 'combat', hide: 'survival', mineBlock: 'survival', craftItem: 'survival', smeltItem: 'survival', eatFood: 'survival',
  fish: 'survival', sleepInBed: 'survival', parkour: 'parkour', explore: 'survival', moveToBlock: 'survival', planBuilding: 'building',
  build: 'building', placeBlock: 'building', knowledge: 'knowledge', readSigns: 'senses', inspectContainer: 'senses', useItem: 'survival',
  plantCrops: 'survival', harvestCrops: 'survival', breedAnimals: 'survival', tradeWithVillager: 'knowledge', enchantItem: 'knowledge',
  buildNetherPortal: 'building', enterPortal: 'survival', brewPotion: 'knowledge', useAnvil: 'knowledge', tameAnimal: 'survival', guidePlayer: 'survival',
  rideTo: 'survival', findStronghold: 'knowledge', activateEndPortal: 'knowledge', enterEndPortal: 'survival', fightDragon: 'combat',
  trackPlayer: 'senses', setUpChest: 'building', settleIn: 'survival', goBackTo: 'survival'
}

const MOVEMENT_ACTIONS = new Set(['goBackTo', 'moveToBlock', 'moveToPlayer', 'explore', 'mineBlock', 'collectDrops', 'followPlayer', 'retreat'])

const WEAPON_POWER = { wooden: 4, golden: 4, stone: 5, iron: 6, diamond: 7, netherite: 8 }
function weaponPower (name) {
  if (!name) return 1
  if (name === 'mace' || name === 'trident') return 8
  const m = name.match(/^(\w+?)_(sword|axe)$/)
  return m ? (WEAPON_POWER[m[1]] || 4) : 1
}
const ARMOR_TIER = { leather: 1, golden: 2, chainmail: 2, turtle: 2, iron: 3, diamond: 4, netherite: 5 }
function armorTier (name) {
  const m = name && name.match(/^(\w+?)_(helmet|chestplate|leggings|boots)$/)
  return m ? (ARMOR_TIER[m[1]] || 1) : 0
}

// Classified as hostile by minecraft-data, but they leave you alone unless provoked.
const { NEEDS: ORE_PICKAXE } = require('./skills')
const PICK_TIERS = ['wooden', 'stone', 'iron', 'golden', 'diamond', 'netherite']
const ORE_ITEMS = { iron: 'raw_iron', gold: 'raw_gold', copper: 'raw_copper', diamond: 'diamond', coal: 'coal', redstone: 'redstone', lapis: 'lapis_lazuli', emerald: 'emerald' }
const INSULT = /\b(idiot|stupid|dumb|moron|shut up|stfu|hate you|useless|trash|garbage|loser|kys|fuck(ing)? (you|off)|screw you|noob)\b/i

/**
 * A plain direction from someone in charge that the code can carry out by itself, so it never gets lost when the
 * model reads it as small talk (or as rude): "mine down", "look for iron", "go find diamonds", "staircase down".
 * Returns a request ({ kind, description, item, count, plan }) or null.
 */
function instructionFromText (text) {
  const t = String(text || '').toLowerCase()
  // Asking ("how do i find diamonds", "did you find any iron"), telling ("im gonna go mine some coal") and inviting
  // ("go mining with me") are not telling it to go and dig.
  if (requests.isQuestion(t) || /^(?:(?:hey|yo|ok|okay|oh|so|and|but|well|yeah|yes|no|nah|lol|bro)[ ,]+)*(?:i|im|i'm|ive|i've|we|he|she|they|my|our|there|theres|someone)\b(?! (?:need|want) you)/.test(t)) return null
  if (/\bwith (?:me|us)\b|\btogether\b|\b(?:get|bring|give|grab|fetch|find) (?:me|us)\b/.test(t)) return null
  const oreWord = t.match(/\b(iron|diamonds?|gold|coal|redstone|lapis|copper|emeralds?)\b/)?.[1]
  const ore = oreWord?.replace(/s$/, '')
  const down = /\b(mine|dig|go|head|tunnel|stair ?case|stairs?)\b[^.!?]*\b(down|deeper|underground|below)\b|\bstair ?case\b|\b(strip|branch) ?min(e|ing)\b|\bgo mining\b/.test(t)
  // "dig a spiral staircase", "2x1 shaft", "branch mine": the pattern they named goes along (mining.fromText).
  const how = mining.fromText(t)
  const shaped = Boolean(how.way || (how.layout && how.layout !== 'tunnel')) && /\b(dig|mine|mining|make|do|go|start)\b/.test(t)
  const seek = /\b(look|search|find|hunt|get|mine|dig|grab|collect|gather)\b/.test(t)
  if (ore && (seek || down)) {
    return { kind: 'other', description: `${down ? 'mine down and ' : ''}look for ${ore}`.slice(0, 80), item: ORE_ITEMS[ore], count: 3, effort: 'medium', risk: 'low', plan: { name: 'stripMine', args: { ore, minutes: 3, ...how }, needs: `${ORE_PICKAXE[ore]}_pickaxe` } }
  }
  if (down || shaped) {
    const label = [how.way && mining.WAYS[how.way].label, how.layout && mining.LAYOUTS[how.layout].label].filter(Boolean).join(', then ') || 'staircase, like a player'
    return { kind: 'other', description: `mine down (${label})`.slice(0, 80), item: '', count: 0, effort: 'medium', risk: 'low', plan: { name: 'stripMine', args: { ore: 'iron', minutes: 3, ...how }, needs: 'stone_pickaxe' } }
  }
  return null
}

const threat = require('./threat')
const routines = require('./routines')
const strategy = require('./strategy')
const { Claude, PRICES } = require('./claude')
const hide = require('./hide')
const scaffold = require('./scaffold')
const observe = require('./observe')
const mindcraft = require('./mindcraft')
const farming = require('./farming')
const itemsense = require('./itemsense')
const prep = require('./prep')
const requests = require('./requests')
const urgent = require('./urgent')
const { Whereabouts, answer: whereAnswer } = require('./whereabouts')
const chatcontext = require('./chatcontext')
const { Activity, describe: describeActivity, helpPlan } = require('./activity')
const { Experience } = require('./experience')
const normalizeArg = (v) => String(v || '').toLowerCase().trim().replace(/\s+/g, '_').replace(/^minecraft:/, '')

/**
 * The state without its empty parts (nulls, [], {}, "", false flags): the model reads every token of it before each
 * decision, and "equipment: {hand: null, head: null, ...}" says nothing "you hold nothing" wouldn't. The inventory
 * stays even when empty, because "you carry nothing" matters.
 */
/** The state's parts from slowest- to fastest-changing (see the decision prompt): the cache holds up to the first change. */
const STATE_ORDER = ['rules', 'playing', 'alsoRemember', 'onlinePlayers', 'equipment', 'inventory', 'status', 'places', 'layout', 'surroundings', 'signs', 'nearbyBlocks', 'contraptions', 'server', 'world', 'senses', 'reading', 'self', 'standingOn', 'lookingAt', 'nearbyEntities', 'recentEvents', 'recentChat', 'recentActions', 'hints']
const STATUS_ORDER = ['skill', 'goals', 'goal', 'building', 'combatKit', 'task', 'queuedTasks', 'dangerZonesNearby', 'danger', 'threats', 'currentAction', 'feelings']
function stableFirst (state) {
  const order = (obj, keys) => {
    const out = {}
    for (const k of keys) if (k in obj) out[k] = obj[k]
    for (const k of Object.keys(obj)) if (!(k in out)) out[k] = obj[k]
    return out
  }
  const s = order(state, STATE_ORDER)
  if (s.status && typeof s.status === 'object') s.status = order(s.status, STATUS_ORDER)
  // The exact tick changes every decision; the hour (with the phase: dawn, day, dusk, night) is what a player knows.
  if (s.world && Number.isFinite(s.world.timeOfDay)) s.world = { ...s.world, timeOfDay: Math.round(s.world.timeOfDay / 1000) * 1000 }
  return s
}

function pruneState (v, key = '') {
  if (Array.isArray(v)) { const a = v.map((x) => pruneState(x)).filter((x) => x !== undefined); return a.length ? a : undefined }
  if (v === false) return key === 'ok' ? false : undefined // a failed action stays visible
  if (v === null || v === undefined || v === '') return undefined
  if (typeof v !== 'object') return v
  const out = {}
  for (const [k, val] of Object.entries(v)) {
    const p = pruneState(val, k)
    if (p !== undefined) out[k] = p
  }
  if (!Object.keys(out).length) return key === 'inventory' || key === 'items' ? {} : undefined
  return out
}
const ARMOR_POINTS = { leather: [1, 3, 2, 1], golden: [2, 5, 3, 1], chainmail: [2, 5, 4, 1], iron: [2, 6, 5, 2], diamond: [3, 8, 6, 3], netherite: [3, 8, 6, 3], turtle: [2, 0, 0, 0] } // helmet, chestplate, leggings, boots
const TIER_RANK = { wooden: 1, golden: 1, stone: 2, iron: 3, diamond: 4, netherite: 5 }

const NEUTRAL_MOBS = new Set(['enderman', 'zombified_piglin', 'piglin', 'spider', 'bee', 'wolf', 'polar_bear', 'llama', 'goat', 'iron_golem'])

class Brain {
  constructor (agent) {
    this.agent = agent
    this.running = false
    this.paused = false
    this.forced = [] // actions queued by commands, run before asking the LLM
    this.lastLlmAt = 0
    this.backoff = agent.config.loop.errorBackoffMs
    this.reflexCooldowns = new Map()
    this.wakeFn = null
    this.interruptFn = null // set while waiting on the LLM: a reflex can cut the wait short
    this.truces = new Map() // player -> when we agreed to stop fighting
    this.autopilot = new Autopilot()
  }

  start () {
    if (this.running) return
    this.running = true
    this.startedAt = Date.now()
    this.loop().catch((err) => this.agent.log.error(`Brain loop crashed: ${err.stack || err}`))
  }

  stop () {
    this.running = false
    this.wake()
  }

  /** Sleep that can be cut short by wake(). */
  idle (ms) {
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); this.wakeFn = null; resolve() }
      const timer = setTimeout(done, Math.max(0, ms))
      this.wakeFn = done
    })
  }

  wake () { this.wakeFn?.() }

  queueAction (action, reason, extra = {}) {
    this.forced.push({ source: 'command', thought: reason, emotion: 'focused', action, ...extra })
    this.dropThought() // not after the thought it was having
    this.wake()
  }

  clearForced () { this.forced = [] }

  /** Someone who may say so called it off: the job it was on, and everything lined up behind it. */
  dropWork (by) {
    this.agent.together?.joint?.pause()
    const t = this.agent.tasks.active()
    if (t) this.agent.tasks.cancel(t.id, by)
    this.clearForced()
    this.obtain = this.seek = this.resume = this.plan = this.prethought = null
  }

  /** Monsters within range of a spot (its own by default), nearest first. */
  hostilesNear (range, at = this.agent.bot.entity.position) {
    return Object.values(this.agent.bot.entities).filter((e) => e.kind === 'Hostile mobs' && e.isValid !== false && e.position.distanceTo(at) <= range)
      .sort((a, b) => a.position.distanceTo(at) - b.position.distanceTo(at))
  }

  /** Would it go up against this creature for someone else? Not when its own reading says to run from it. */
  wouldTake (mob) {
    const v = safe(() => this.agent.threat(mob).list[0])
    return v ? !['flee', 'leave'].includes(v.verdict) && !(this.agent.oneLife?.() && v.verdict !== 'fight') : true
  }

  /**
   * Told that something is on it: turn round and look, now. What it sees is up to the reflexes. A creeper someone
   * names is run from without looking for it first. Returns the name of what's there, or null.
   */
  async lookOut ({ behind = true, mob = '' } = {}) {
    const { bot, senses, executor } = this.agent
    const near = this.hostilesNear(8).filter((e) => !mob || e.name.includes(mob))
    if (/creeper/.test(mob) && near[0]) this.agent.creeperAlert = { pos: near[0].position.clone(), at: Date.now(), id: near[0].id }
    const act = () => {
      if (senses?.perceivedCache) senses.perceivedCache.at = 0
      const now = this.reflex()
      if (!now) return false
      this.forced.unshift(now)
      executor.abort('warned')
      this.dropThought()
      this.wake()
      return true
    }
    let acted = act()
    if (!acted) {
      executor.pauseFor?.(900)?.catch?.(() => {})
      const yaw = bot.entity.yaw
      for (const turn of behind ? [Math.PI] : [Math.PI, Math.PI / 2, -Math.PI / 2]) {
        await Promise.race([bot.look(yaw + turn, 0, true), new Promise((resolve) => setTimeout(resolve, 400))])
        await new Promise((resolve) => setTimeout(resolve, 150))
        if (!bot.entity || this.agent.dead) return null
        acted = act()
        if (acted) break
      }
    }
    const seen = (safe(() => senses.perceive(bot, 12)) || []).map((p) => p.entity).filter((e) => e.kind === 'Hostile mobs').sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0]
    return seen?.name || (acted ? near[0]?.name : null) || null
  }

  /** A player gave us a new goal: optionally interrupt and re-plan right away. */
  onNewGoal () {
    const { executor, config } = this.agent
    const current = executor.current?.name
    if (config.chat.goalChangeInterrupts && current && !['attackTarget', 'retreat', 'eatFood'].includes(current)) {
      executor.abort('new goal from chat')
    }
    if (config.chat.goalChangeInterrupts) this.dropThought()
    this.wake()
  }

  /** What it was still thinking over doesn't matter any more: no waiting for that answer, and none of what it says. */
  dropThought () {
    if (!this.interruptFn) return
    this.interruptFn(null)
    this.asking?.abort()
  }

  /**
   * Looking up from its work: a monster it has noticed doesn't have to land a hit first. Checked twice a second
   * while an action runs; the same reflexes as between actions decide whether anything needs doing.
   */
  noticeDanger () {
    const { executor, config, bot } = this.agent
    const cur = executor.current
    if (!cur || config.behavior.watchWhileBusy === false || !bot?.entity || this.agent.dead) return false
    if (BUSY_WITH_DANGER.has(cur.name) || this.agent.reflexes?.busy) return false
    if (Date.now() - (this.noticedAt || 0) < 3000) return false
    if (!this.reflex(true)) return false
    this.noticedAt = Date.now()
    executor.abort('noticed danger')
    this.agent.log.debug(`noticed danger during ${cur.name}: ${this.agent.threat()?.list.slice(0, 3).map((t) => `${t.name} ${Math.round(t.dist ?? t.distance ?? 0)} away (${t.verdict})`).join(', ') || 'nothing in sight'}`)
    this.wake()
    return true
  }

  /**
   * A hit landed. Nobody answers one in the same instant: how long it takes is this level's reaction time (about 0.4 s
   * for a beginner, 0.18 s for the best, 0.07 s for Impossible). Until then the reflexes hold still (see reflex).
   * One reaction per exchange: hits that keep coming don't start it over. Returns the ms left.
   */
  feelHit (now = Date.now()) {
    if (now > (this.reactAt || 0) + 1500) this.reactAt = now + (this.agent.reflexes?.reactionMs?.() ?? 250)
    return Math.max(0, this.reactAt - now)
  }

  /** Something hurt it: act on it once it has registered. */
  onDamage () {
    const left = this.feelHit()
    if (left <= 0) return this.answerHit()
    if (this.reactTimer) return
    this.reactTimer = setTimeout(() => { this.reactTimer = null; safe(() => this.answerHit()) }, left)
  }

  answerHit () {
    const { executor, config } = this.agent
    if (this.agent.dead || !this.agent.bot?.entity) return
    const current = executor.current?.name
    if (config.behavior.interruptOnDamage && current && !['attackTarget', 'retreat', 'eatFood', 'respawn'].includes(current)) {
      // Only interrupt if a reflex would actually do something about it.
      if (this.reflex(true)) { executor.abort('took damage'); this.hurry = true } // no pause between actions on top of the reaction
    }
    // Waiting on the LLM? Don't: act on instinct now and forget that decision.
    if (this.interruptFn) {
      const now = this.reflex()
      if (now) this.interruptFn(now)
    }
  }

  /**
   * Fights are started fast (often by reflex), but the mind gets a say: every few seconds
   * of a fight with a player it's asked whether to keep going, stop or run — the fight
   * carries on while it thinks, so there's no lag.
   */
  watchFight (args, decision) {
    const agent = this.agent
    const every = agent.config.pvp.rethinkSeconds
    const target = agent.bot.entities[Number(args?.entityId)]
    if (!every || !target || target.type !== 'player' || !target.username) return null
    if (args?.hunt || args?.duel) return null // a game with an end of its own: nobody calls it off in the middle of a swing
    let thinking = false
    const startedAt = Date.now()
    const timer = setInterval(() => {
      if (thinking || agent.executor.current?.name !== 'attackTarget' || agent.dead) return
      thinking = true
      this.rethinkFight(target, args, decision, startedAt)
        .catch((err) => agent.log.debug(`fight rethink failed: ${err.message}`))
        .finally(() => { thinking = false })
    }, every * 1000)
    return () => clearInterval(timer)
  }

  async rethinkFight (target, args, decision, startedAt) {
    const agent = this.agent
    const { bot, social, emotions, memory, personality, executor, llm } = agent
    const name = target.username
    const t = social.t(name)
    const theirHealth = Number(agent.senses?.metaValue?.(bot, target, 'health'))
    const said = memory.chat.filter((c) => c.from === name && Date.now() - c.at < 30000).map((c) => `"${c.text}"`).join(' ')
    const system = `${personaBlock(personality, bot.username)}

You're in the middle of a fight in Minecraft. Your body keeps fighting while you decide, in a split second, whether that's still what you want.
Stop if it's no longer worth it, they've given up or apologised and you believe them, it's a friend, or it's turning pointless. Run if you're losing badly with no way to turn it. Keep going if they deserve it, you're winning, or you're hurt but they're closer to dying than you are (your read of the fight says who goes down first).
If you say something, it's to an enemy: you don't owe them the truth. Never give away how hurt you are; sound sure of yourself, taunt, or bluff (a totem you may not have, friends on the way) if it could make them back off.
"say" is optional (a few words in chat, or ""). Respond with ONLY JSON: {"decision": "keep_fighting|stop|run", "say": "...", "thought": "..."}`
    const user = `Fighting ${name}${args.sparring ? ' (a friendly duel they asked for)' : ''} for ${Math.round((Date.now() - startedAt) / 1000)}s. Why you started: ${decision.thought || 'they attacked you'}.
Your health ${Math.round(bot.health)}/20${Number.isFinite(theirHealth) ? `, theirs about ${Math.round(theirHealth)}/20` : ''}. Hits you took from them recently: ${t.hits.filter((h) => Date.now() - h.at < 60000).length}${social.isAttackingNow(name, 3000) ? ' (still hitting you right now)' : ''}.
How you feel: ${emotions.describe()}. About ${name}: ${social.relationshipLine(name)}
${said ? `${name} just said: ${said}
` : ''}${agent.fightRead && Date.now() - agent.fightRead.at < 6000 ? `Your read of the fight: ${agent.fightRead.text}.\n` : ''}Your current goal: ${memory.goal || 'none'}.`
    const out = await llm.chat([{ role: 'system', content: system }, { role: 'user', content: user }], {
      schema: { type: 'object', properties: { decision: { type: 'string', enum: ['keep_fighting', 'stop', 'run'] }, say: { type: 'string' }, thought: { type: 'string' } }, required: ['decision', 'say', 'thought'] },
      priority: PRIORITY.reaction,
      label: 'fight-rethink'
    })
    if (executor.current?.name !== 'attackTarget') return // it ended by itself meanwhile
    if (out.say) agent.chat.send(String(out.say), 'reaction').catch(() => {})
    if (out.decision === 'keep_fighting') return
    const why = String(out.thought || '').slice(0, 160)
    this.truces.set(name, Date.now()) // the fight reflex won't restart it unless they hit again
    this.reflexCooldowns.set(`pvp:${name}`, Date.now() + 20000)
    memory.addEvent('fight', `You decided to ${out.decision === 'run' ? 'run from' : 'stop fighting'} ${name}${why ? `: ${why}` : ''}.`)
    agent.log.info(`Rethinking the fight with ${name}: ${out.decision}${why ? ` (${why})` : ''}`)
    executor.abort(out.decision === 'run' ? `running from ${name}` : `decided to stop fighting ${name}`)
    if (out.decision === 'run') this.queueAction({ name: 'retreat', args: { entityId: target.id, distance: 20 } }, `Getting away from ${name}.`)
  }

  /**
   * A player we're fighting (or who just hit us) asks to stop. Decided on the spot from how we
   * feel about them; the reply comes from the normal chat flow, which sees the truce in memory.
   */
  considerTruce (name, text) {
    const agent = this.agent
    const { bot, executor, social, personality, config } = agent
    if (!config.reflexes.truce || !TRUCE.test(text)) return false
    const cur = executor.current
    const fighting = cur?.name === 'attackTarget' && bot.entities[cur.args?.entityId]?.username === name
    const hitUs = agent.lastAttacker?.name === name && Date.now() - agent.lastAttacker.at < 20000
    if (!fighting && !hitUs) return false
    const p = social.profile(name)
    const t = social.t(name)
    const brokeOne = this.truces.has(name) && t.hits.some((h) => h.at > this.truces.get(name))
    let chance = 0.35 + (personality.forgiveness ?? 0.5) * 0.4 + (p.affinity - 50) / 100 + (p.trust - 50) / 200
    chance -= Math.min(0.3, t.hits.length * 0.04) // a real beating is harder to let go
    if (brokeOne) chance -= 0.5 // fool me once
    if (social.isAttackingNow(name, 1500)) chance -= 0.3 // says sorry while still swinging
    if (Math.random() > clamp01(chance)) {
      agent.memory.addEvent('truce', `${name} asked you to stop fighting, but you don't believe them.`)
      return false
    }
    this.truces.set(name, Date.now())
    this.reflexCooldowns.set(`pvp:${name}`, Date.now() + 60000)
    social.profile(name).hostileUntil = 0
    if (fighting) executor.abort(`truce with ${name}`)
    agent.reactor.trigger('truce', { player: name })
    agent.log.info(`Truce with ${name}.`)
    return true
  }

  async loop () {
    const { log, config } = this.agent
    log.info('Brain loop started.')
    while (this.running) {
      try {
        const agent = this.agent
        if (this.paused || !agent.bot?.entity || agent.dead || agent.bot.isSleeping) { await this.idle(1000); continue }
        if (agent.reflexes?.busy) { await this.idle(100); continue } // the body is busy saving itself

        // Just shut itself in (hide.js): safe for once, so it thinks things over before any routine carries on.
        const pondering = Boolean(agent.bot._hidden && !agent.bot._hidden.thought)
        if (pondering) this.prethought = null
        let decision = this.forced.shift() || this.reflex() || (pondering ? null : (this.gameStep() || this.resumeStep() || this.habitStep() || agent.tasks.nextForcedAction() || this.chanceStep() || this.obtainStep() || this.seekStep() || this.nextPlanned() || this.autopilotStep()))
        if (!decision && !pondering) decision = await this.usePrethought()
        if (!decision) {
          // How long may this take? Danger: no model at all, or a split-second pick from the options on the small
          // model. Calm: a full decision, with a deadline after which the best option goes ahead (loop.thinking).
          const budget = this.thinkingBudget()
          // The model is never asked more often than minLlmIntervalMs, but the body doesn't wait for that: it gets
          // on with the best thing to do (startMeanwhile) and the question goes out when it may.
          const wait = Math.max(0, this.lastLlmAt + config.loop.minLlmIntervalMs - Date.now())
          if (budget.mode === 'instant') decision = this.optionDecision(budget.options[0], `no time to think: ${budget.why}`)
          else if (budget.mode === 'quick') decision = await this.quickChoice(budget, wait)
          if (!decision && this.forced.length) continue // a command arrived meanwhile
          if (!decision) { // full (or a quick pick where none of the options fit)
            if (budget.why) log.debug(`thinking it through: ${budget.why}`)
            const t0 = Date.now()
            this.lastFull = { at: t0, chat: agent.memory.chat.length, goal: agent.memory.goal, task: Boolean(agent.tasks.active()) }
            decision = await this.thinkWhileBusy(budget, budget.mode === 'quick' ? 0 : wait)
            if (decision?.source === 'llm') { // how long this model takes on this PC, to choose how often to think in full
              const ms = Date.now() - t0
              this.fullMsAvg = this.fullMsAvg === undefined ? ms : this.fullMsAvg * 0.7 + ms * 0.3
              this.lastFull.goal = agent.memory.goal
            }
          }
          if (!decision || !this.running || this.paused || agent.dead) continue
        }

        while (agent.reflexes?.busy && this.running) await this.idle(100) // a save in progress finishes first
        decision = this.noIdle(decision) // a player doesn't stand around waiting to be told what to do
        decision = this.commit(decision) // "chop 20 logs" is chopped to 20 without asking again (routines.js)
        // Common sense before acting: no fourth crafting table, no wooden pickaxe next to an iron one (commonsense.js).
        const objection = decision.source === 'reflex' || decision.source === 'command' ? null : this.commonSense(decision)
        if (objection) {
          const { name, args } = decision.action
          const result = { ok: Boolean(objection.soft), action: name, args, code: objection.code, message: objection.message, durationMs: 0 }
          log.info(`✋ ${name}(${JSON.stringify(args)}) skipped [${objection.code}]: ${objection.message}`)
          agent.memory.addAction(decision, result)
          agent.tasks.onActionResult(name, args, result)
          this.trackPlan(decision, result)
          this.autopilot.onResult(decision, result)
          this.onObtainResult(decision, result)
          if (!objection.soft) this.noteOption(decision.chosen, false)
          this.prethought = null
          await this.idle(config.loop.postActionDelayMs)
          continue
        }
        decision = this.takeThingsFirst(decision) // leaving for good: pick up the table and furnace it set down here
        decision = this.prepareFirst(decision) // setting off: food, torches, a fresh pickaxe first (prep.js)
        decision = this.hiddenFirst(decision) // shut in: stay while they're out there, come out properly before anything else
        const { name, args } = decision.action
        log.info(`▶ ${name}(${JSON.stringify(args)})${decision.source !== 'llm' ? ` [${decision.source}]` : ''}`)
        const stopWatching = name === 'attackTarget' ? this.watchFight(args, decision) : null
        // Good decisions the code makes itself (the early-game routine, obtainItem's steps, a finished search) are
        // examples for fine-tuning too: recorded with the prompt the model would have had (TRAINING.md).
        const codeExample = config.logging.trainingData && ['auto', 'obtain', 'seek', 'quick'].includes(decision.source) ? safe(() => this.decisionMessages({})) : null
        // Already done while it was thinking (settleMeanwhile): the result is in, nothing to run twice.
        const already = decision.done && decision.doneFor === `${name}:${JSON.stringify(args)}` ? decision.done : null
        const running = already ? Promise.resolve(already) : agent.executor.execute(name, args)
        this.prethink(decision)
        const result = await running
        stopWatching?.()
        // What it carries now, not what it carried at the last look around (up to two seconds ago): it chopped three
        // more logs and made a second pickaxe because the first was not in the picture yet.
        safe(() => agent.perception.snapshot())
        agent.memory.addAction(decision, result)
        if (result.ok) log.info(`✔ ${name}: ${result.message} (${(result.durationMs / 1000).toFixed(1)}s)`)
        else log.warn(`✘ ${name} [${result.code}]: ${result.message}`)
        if (!result.ok && decision.source === 'reflex') this.reflexCooldowns.set(decision.reflexKey, Date.now())
        this.learnFrom(name, result)
        agent.tasks.onActionResult(name, args, result)
        this.trackPlan(decision, result)
        this.autopilot.onResult(decision, result)
        this.onObtainResult(decision, result)
        this.onSeekResult(decision, result)
        safe(() => agent.experience.note(name, args, this.situation(), result)) // what works where (experience.js)
        if (decision.unforeseen?.length) safe(() => agent.mind.surprise(decision.unforeseen)) // it did it, and now it knows what that does
        if ((name === 'obtainItem' || name === 'craftItem') && /_spear$/.test(String(args?.itemName || ''))) agent.spearWantedAt = Date.now() // a spear it set out to make is one it means to use
        // obtainItem only starts the job: its option is judged when the job ends (obtainStep's stop).
        if (name === 'obtainItem' && result.ok && this.obtain && decision.chosen) this.obtain.option = decision.chosen
        else this.noteOption(decision.chosen, result.ok)
        this.lastSource = decision.source
        if (!result.ok) this.prethought = null // it was planned assuming this worked
        if (config.logging.trainingData && decision.source === 'llm') this.recordTraining(decision, result)
        if (codeExample && result.ok) this.recordCodeExample(codeExample, decision, result)

        this.backoff = config.loop.errorBackoffMs
        if (this.hurry) this.hurry = false
        else await this.idle(config.loop.postActionDelayMs)
      } catch (err) {
        log.error(`Brain loop error: ${err.message}`)
        await this.idle(this.backoff)
        this.backoff = Math.min(this.backoff * 2, config.loop.maxErrorBackoffMs)
      }
    }
    log.info('Brain loop stopped.')
  }

  /**
   * Ask the LLM, and meanwhile do something small and useful — like a player
   * who keeps playing while deciding what to do next. The busy work is
   * interrupted the moment the decision arrives.
   */
  /**
   * Think about the next move while this one runs, so there's no pause when it ends. Only for actions that take a
   * while and when the model isn't needed for anything else; the answer is used only if nothing changed meanwhile.
   */
  prethink (decision) {
    const agent = this.agent
    if (agent.config.loop.prethink === false || this.prethought || decision.source === 'reflex') return
    if (/^(wait|chatMessage|emote|eatFood|equipItem|dropItems|placeTorch)$/.test(decision.action.name)) return
    if (this.obtain || this.seek || agent.tasks.active()) return // code is driving: no model needed next
    const started = { at: Date.now(), chat: agent.memory.chat.length, hp: agent.bot.health, goal: agent.memory.goal }
    const promise = this.decide({ upcoming: decision.action })
    promise.catch(() => {})
    this.prethought = { promise, ...started }
    this.lastLlmAt = Date.now()
  }

  /** The decision thought up during the last action, if it still fits (no chat, damage or goal change since). */
  async usePrethought () {
    const p = this.prethought
    this.prethought = null
    if (!p) return null
    const agent = this.agent
    const fresh = Date.now() - p.at < 30000 && agent.memory.chat.length === p.chat && agent.bot.health >= p.hp - 1 && agent.memory.goal === p.goal
    if (!fresh) return null
    const interrupted = new Promise((resolve) => { this.interruptFn = resolve }) // a hit still gets an instant reflex
    // Nearly always the answer is already there. When it isn't, it gets on with something instead of standing.
    const ready = await Promise.race([p.promise.then(() => true, () => true), new Promise((resolve) => setTimeout(() => resolve(false), 60))])
    const work = ready ? null : this.startMeanwhile(safe(() => agent.strategyOptions()) || [])
    let decision = null
    try { decision = await Promise.race([p.promise, interrupted]) } catch { decision = null } finally { this.interruptFn = null }
    return this.settleMeanwhile(work, decision)
  }

  /**
   * Something worth a few steps that it is passing anyway (understand.chances): ore it can mine showing in a wall.
   * Taken between actions when nothing is after it and it isn't on an errand for someone; each spot once.
   */
  chanceStep () {
    const agent = this.agent
    const { bot, config } = agent
    if (config.mind?.takeChances === false || config.mind?.understanding === false || !bot?.entity) return null
    if (!agent.mind?.open?.length) return null
    if (agent.tasks.active() || bot._hidden || /creative|spectator|adventure/.test(bot.game?.gameMode || '')) return null
    const now = Date.now()
    if (now - (this.chanceAt || 0) < 4000 || agent.dangerLevel() !== 'none') return null
    if (!agent.executor.availableTools().includes('mineBlock')) return null
    this.chanceTried ||= new Map()
    for (const c of agent.mind?.open || []) {
      if (now - (this.chanceTried.get(c.key) || 0) < 10 * 60000) continue
      this.chanceTried.set(c.key, now)
      const there = safe(() => bot.blockAt(new Vec3(c.pos.x, c.pos.y, c.pos.z))?.name)
      if (there && c.action.args.blockType && !there.endsWith(c.action.args.blockType)) continue // it already took it on the way
      if (safe(() => agent.foreseeDig(c.pos))?.stop) continue // lava behind it, or over a drop: not worth it
      this.chanceAt = now
      return { source: 'chance', thought: `${c.text.charAt(0).toUpperCase()}${c.text.slice(1)}.`, emotion: 'focused', emotionIntensity: 4, action: { name: c.action.name, args: { ...c.action.args } } }
    }
    return null
  }

  /**
   * Wandering about, and something really worth having shows up (diamonds, emeralds, iron with no iron yet): it stops
   * wandering and takes it. Only `explore` is cut short; anything with a destination carries on.
   */
  noticeChance () {
    const agent = this.agent
    const cur = agent.executor.current
    if (!cur || cur.name !== 'explore' || agent.config.mind?.takeChances === false || agent.tasks.active() || agent.dead) return false
    if (Date.now() - (this.chanceNoticedAt || 0) < 8000 || agent.dangerLevel() !== 'none') return false
    const c = (agent.mind?.open || []).find((x) => x.weight >= 4 && Date.now() - (this.chanceTried?.get(x.key) || 0) > 10 * 60000)
    if (!c) return false
    this.chanceNoticedAt = Date.now()
    agent.executor.abort('noticed something worth stopping for')
    this.wake()
    return true
  }

  /** One housekeeping chore, if one is due and it's calm (see habits.js). Each has its own cooldown. */
  choreStep (tools) {
    const agent = this.agent
    const { bot, intelligence } = agent
    if (agent.dangerLevel() !== 'none' || /creative|spectator/.test(bot.game?.gameMode || '')) return null
    this.choreAt ||= {}
    const now = Date.now()
    const due = (k, ms) => now - (this.choreAt[k] || 0) > ms
    const items = bot.inventory.items()
    const slot = (dest) => safe(() => bot.inventory.slots[bot.getEquipmentDestSlot(dest)]?.name) || null
    const equipped = { head: slot('head'), torso: slot('torso'), legs: slot('legs'), feet: slot('feet'), offHand: slot('off-hand') }
    const table = bot.registry.blocksByName.crafting_table
    const canCraft = (name) => { const it = bot.registry.itemsByName[name]; return Boolean(it && agent.recipes.knows(name) && safe(() => bot.recipesFor(it.id, null, 1, bot.findBlock({ matching: table.id, maxDistance: 32 }) || true).length || habits.makeable(name, inventorySummary(bot)))) }
    const level = (d) => intelligence.level(d)
    const candidates = [
      ['armor', 20000, () => tools.includes('equipItem') && habits.armorStep(items, equipped, { piglins: /nether/.test(String(bot.game?.dimension || '')) })],
      ['totem', 15000, () => tools.includes('equipItem') && habits.totemStep(items, equipped, agent.oneLife?.())],
      ['shield', 30000, () => tools.includes('equipItem') && habits.shieldStep(items, equipped, level('combat'))],
      ['tool', 180000, () => tools.includes('craftItem') && habits.toolStep(items, canCraft, level('survival'))],
      ['junk', 60000, () => tools.includes('dropItems') && habits.junkStep(items, bot.inventory.emptySlotCount())],
      // Tidy players keep a fixed hotbar; beginners don't bother. Only when nothing else is going on.
      ['hotbar', 600000, () => tools.includes('organizeHotbar') && level('survival') >= 3 && !agent.tasks.active() && !this.obtain && habits.hotbarMoves(bot.inventory.slots).length >= 2 && { name: 'organizeHotbar', args: {}, why: 'tidying my hotbar' }]
    ]
    // A chore that just failed (the server refused, materials gone) waits five minutes before the next try.
    const failedLately = (step) => agent.memory.actions.slice(-12).some((a) => !a.ok && a.action === step.name && JSON.stringify(a.args) === JSON.stringify(step.args) && a.source === 'habit')
    for (const [k, ms, fn] of candidates) {
      if (!due(k, ms)) continue
      const step = safe(fn)
      if (!step) continue
      if (failedLately(step)) { this.choreAt[k] = now + 300000 - ms; continue }
      this.choreAt[k] = now
      return { source: 'habit', thought: step.why, emotion: 'calm', emotionIntensity: 3, action: { name: step.name, args: step.args } }
    }
    return null
  }

  /**
   * In a PvP minigame: go for the nearest enemy it can see (never a teammate), like any player once the cages open.
   * The model still decides the rest (objectives, loot, bridging); this keeps it from standing around mid-fight.
   */
  gameStep () {
    const agent = this.agent
    // A manhunt, a duel, a rival in sight (together.js).
    const playing = agent.together?.step()
    if (playing) return playing
    const { bot, network, executor } = agent
    const game = safe(() => network.pvpGame())
    if (!game || executor.current?.name === 'attackTarget' || Date.now() - (this.lastGameStep || 0) < 800) return null
    const me = bot.entity.position
    const enemies = Object.values(bot.players).map((p) => p.entity).filter((e) => e && e !== bot.entity && e.isValid !== false &&
      e.position.distanceTo(me) < 24 && !network.teammate(e.username) && safe(() => agent.senses.canSee(bot, e.position.offset(0, 1.6, 0))) !== false)
      .sort((a, b) => a.position.distanceTo(me) - b.position.distanceTo(me))
    if (!enemies.length) return null
    this.lastGameStep = Date.now()
    const e = enemies[0]
    return { source: 'game', thought: `${game.name}: going after ${e.username}.`, emotion: 'determined', emotionIntensity: 7, action: { name: 'attackTarget', args: { entityId: e.id, maxSeconds: 40, game: true } } }
  }

  /** A decision put aside for a moment (to pick something up first, or a step that follows a death run). */
  resumeStep () {
    const r = this.resume
    this.resume = null
    if (!r || Date.now() - r.at > 60000) return null
    return r.decision
  }

  /**
   * About to walk off for good (explore, a far trip): the crafting table or furnace it set down here comes along first,
   * like any player would, unless this is home or it forgot it was there (beginners do).
   */
  takeThingsFirst (decision) {
    const agent = this.agent
    const { bot, places, executor } = agent
    if (!bot?.entity || ['reflex', 'command'].includes(decision.source) || agent.dangerLevel() !== 'none') return decision
    if (!executor.availableTools().includes('pickUpBlock')) return decision
    const here = bot.entity.position
    if (!places.leaving(decision.action, here, { players: bot.players })) return decision
    const bases = [agent.builder?.current?.origin, ...(agent.builder?.history || []).map((h) => h.origin)].filter(Boolean)
    const cooking = (p) => Boolean(this.obtain?.smelt && Date.now() - this.obtain.smelt.at < 180000 && Math.hypot(p.x - here.x, p.z - here.z) < 16)
    const dim = String(bot.game?.dimension)
    const list = places.reclaimable(here, dim, { blockName: (p) => bot.blockAt(new Vec3(p.x, p.y, p.z))?.name, cooking, bases })
    if (!list.length) return decision
    const p = list[0]
    p.triedAt = Date.now()
    this.resume = { decision, at: Date.now() }
    const nice = p.name.replace(/_/g, ' ')
    return { source: 'habit', thought: `Not leaving my ${nice} behind.`, emotion: 'calm', emotionIntensity: 3, action: { name: 'pickUpBlock', args: { x: p.x, y: p.y, z: p.z } } }
  }

  /** The way it would hide right here, right now ({ method, seconds }), or null (hide.js). Read at most once a second. */
  hideWay () {
    const agent = this.agent
    const { bot } = agent
    if (!bot?.entity || bot._hidden) return null
    if (this._hideWay && Date.now() - this._hideWay.at < 1000) return this._hideWay.value
    let value = null
    if (agent.executor.availableTools().includes('hide')) {
      const me = bot.entity.position
      const threats = (safe(() => agent.threat().list) || []).filter((x) => x.hostile).map((x) => ({ name: x.name, d: x.distance, kind: x.kind, speed: x.speed }))
      const pick = safe(() => hide.choose(hide.survey(bot), {
        level: agent.intelligence.level('survival'), learned: agent.places.tricks, blocks: hide.blockCount(bot), placeMs: 520 - 300 * agent.intelligence.skill('survival'), threats
      }))
      // No use starting what can't be finished before they arrive, unless there's nothing else left anyway.
      if (pick?.method && !(pick.tight && threats.some((t) => t.d < 3) && me)) value = pick
    }
    this._hideWay = { at: Date.now(), value }
    return value
  }

  /**
   * Shut in (hide.js) and about to do something that means leaving: while monsters are still out there (or it's night
   * and it has nothing to fight with) it stays in instead; once it's quiet it comes out first and then carries on.
   */
  hiddenFirst (decision) {
    const agent = this.agent
    const { bot } = agent
    const h = bot?._hidden
    if (!h) return decision
    const name = decision.action.name
    if (hide.HIDDEN_OK.has(name) || name === 'hide') return decision
    if (!hide.stillHidden(bot)) { bot._hidden = null; return decision }
    const me = bot.entity.position
    const near = Object.values(bot.entities).filter((e) => e.kind === 'Hostile mobs' && e.position && e.position.distanceTo(me) < 12).length
    const t = bot.time?.timeOfDay ?? 6000
    const night = t >= 13000 && t < 23000 && /overworld/.test(String(bot.game?.dimension || 'overworld'))
    const armed = Boolean(threat.bestWeapon(bot.inventory.items().map((i) => i.name)))
    const told = decision.source === 'command' || decision.source === 'task'
    const tooLong = Date.now() - h.since > (night ? 9 : 3) * 60000
    if (!told && !tooLong && (near > 0 || (night && !armed))) {
      return { source: 'habit', thought: near > 0 ? 'Still things out there. Staying put.' : 'Night, and nothing to fight with. Staying in till morning.', emotion: 'nervous', emotionIntensity: 4, action: { name: 'stayHidden', args: { maxSeconds: near > 0 ? 30 : 60 } } }
    }
    this.resume = { decision, at: Date.now() }
    return { source: 'habit', thought: near > 0 ? 'Out I come.' : 'Quiet out there. Coming out.', emotion: 'calm', emotionIntensity: 3, action: { name: 'comeOut', args: {} } }
  }

  /**
   * About to set off on a trip (a mining run, a long walk): get what a player of this level would bring first, then
   * go (the trip waits as obtain.after and resumes when the kit is in). Beginners don't; nobody preps twice in 10
   * minutes for the same kind of trip; never in danger or while doing something for someone.
   */
  prepareFirst (decision) {
    const agent = this.agent
    const { bot, log, memory } = agent
    if (!bot?.entity || this.obtain || agent.dangerLevel() !== 'none') return decision
    if (['reflex', 'command', 'obtain', 'seek', 'habit', 'game', 'task', 'prep', 'chance'].includes(decision.source)) return decision
    const here = bot.entity.position
    const inv = agent.perception?.latest?.inventory?.items || {}
    const dim = String(bot.game?.dimension)
    const trip = prep.tripOf(decision.action, { inv, distanceTo: (x, y, z) => Math.hypot(Number(x) - here.x, Number(y) - here.y, Number(z) - here.z), nearHome: (x, y, z) => agent.places.isHome({ x: Number(x), y: Number(y), z: Number(z) }, dim) })
    if (!trip) return decision
    this.prepAt ||= {}
    if (Date.now() - (this.prepAt[trip] || 0) < 10 * 60000) return decision
    // A pickaxe on its last uses: the same kind again (habits.js already replaces broken ones).
    const picks = bot.inventory.items().filter((i) => /_pickaxe$/.test(i.name) && i.maxDurability)
    const best = picks.sort((a, b) => b.maxDurability - a.maxDurability)[0]
    const worn = best && (best.maxDurability - (best.durabilityUsed || 0)) / best.maxDurability < 0.12 && picks.length === 1 ? best.name : null
    const tier = agent.intelligence.knowledgeTier()
    const pickRank = Math.max(-1, ...picks.map((i) => materialRank(i.name)))
    const need = prep.missingKit(trip, { inv, tier, careful: agent.oneLife?.(), creative: /creative|spectator/.test(bot.game?.gameMode || ''), pickWorn: worn, quick: prep.firstIron(decision.action, { tier, pickRank }), food: bot.food, rare: prep.rareDig(decision.action), canCrawl: Boolean(bot._pose?.can()) })[0]
    if (!need) return decision
    this.prepAt[trip] = Date.now()
    this.startObtain(need.item, need.count)
    if (!this.obtain) return decision
    this.obtain.after = decision
    log.info(`Before going: ${need.why}.`)
    memory.addEvent('prep', `Before setting off you get ${need.why}.`)
    const step = this.obtainStep()
    return step ? { ...step, thought: `first, ${need.why}` } : decision // stays source 'obtain': the job tracks its steps
  }

  /** What any player would object to before doing this (see commonsense.js), or null. */
  commonSense (decision) {
    const agent = this.agent
    const { bot, tasks, goals, builder } = agent
    if (!bot?.entity) return null
    const s = agent.perception?.latest
    const slot = (dest) => safe(() => bot.inventory.slots[bot.getEquipmentDestSlot(dest)]?.name) || null
    const words = (t) => ` ${String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `
    // Wanted for real: a player's task, a goal someone else set, a build that is short of it, or what obtainItem is after.
    // Its own goal text doesn't count: a model that wrote "craft a crafting table" would otherwise justify the loop.
    const wants = (item) => {
      const w = ` ${item.replace(/_/g, ' ')} `
      const t = tasks.active()
      if (t && (t.item === item || words(t.description).includes(w))) return true
      if (this.obtain?.item === item) return true
      const c = goals.current
      if (c && c.source !== 'self' && words(c.text).includes(w)) return true
      if (builder?.current) { const miss = safe(() => building.remaining(builder.current, bot).missing) || {}; if (miss[item]) return true }
      return false
    }
    const own = (p) => agent.places.placed.some((x) => x.x === Math.floor(p.x) && x.y === Math.floor(p.y) && x.z === Math.floor(p.z)) || Boolean(agent.builder?.current)
    const manners = agent.etiquette.check(decision, {
      entity: (id) => bot.entities[id],
      pos: bot.entity.position,
      dim: String(bot.game?.dimension),
      ownBlock: own,
      provokedBy: (e) => Date.now() - (agent.lastHurtAt || 0) < 8000 && e.position.distanceTo(bot.entity.position) < 6,
      mayTake: (p) => safe(() => agent.containers.mayTake(p).ok),
      byOwner: decision.source === 'task' && agent.social.role(tasks.active()?.from || '') === 'owner',
      pvpGame: Boolean(safe(() => agent.network.pvpGame()))
        || Boolean(decision.action.name === 'attackTarget' && agent.fairGame?.(bot.entities[decision.action.args?.entityId]?.username))
    })
    if (manners) return manners
    // What the game's rules make of it (understand.js): a bed in the Nether, lava poured at its own feet.
    const foreseen = safe(() => agent.foresee(decision))
    if (foreseen) return foreseen
    return commonsense.review(decision, {
      inv: inventorySummary(bot),
      items: bot.inventory.items(),
      equipped: { hand: bot.heldItem?.name || null, offHand: slot('off-hand'), head: slot('head'), torso: slot('torso'), legs: slot('legs'), feet: slot('feet') },
      recent: agent.memory.actions,
      wants,
      building: Boolean(builder?.current),
      food: bot.food,
      health: bot.health,
      time: bot.time?.timeOfDay,
      thundering: (bot.thunderState ?? 0) > 0,
      nearBlocks: s?.nearbyBlocks,
      knownStation: (item) => {
        const here = bot.entity.position
        const e = agent.places.knownStations(/furnace|smoker/.test(item) ? ['furnace', 'smoker', 'blast_furnace'] : [item], here, String(bot.game?.dimension), { maxDist: 48 })[0]
        return e ? { distance: Math.hypot(e.x - here.x, e.y - here.y, e.z - here.z), mine: e.mine } : null
      }
    })
  }

  /** Small habits between actions: light up dark tunnels, get out when walled in and stuck. */
  habitStep () {
    const agent = this.agent
    const { bot, memory, executor } = agent
    const s = agent.perception?.latest
    if (!s || !bot.entity || agent.dangerLevel() === 'high') return null
    const now = Date.now()
    const tools = executor.availableTools()
    // Just died, and the things are still lying there: run back for them (what every player does first).
    const death = agent.places.freshDeath(String(bot.game?.dimension))
    if (death && tools.includes('goBackTo') && !this.deathRunAt) {
      const far = Math.hypot(death.x - bot.entity.position.x, death.z - bot.entity.position.z)
      death.recovered = true // one run per death
      // Things lie there for five minutes from when it is close enough for them to be loaded: worth a walk it can make in that.
      const left = 300 - (now - death.at) / 1000
      if (far / 4.5 < left - 60 && far > 3 && !/killed by/.test(death.cause)) {
        this.deathRunAt = now
        this.resume = { decision: { source: 'habit', thought: 'Grabbing my stuff.', emotion: 'determined', emotionIntensity: 6, action: { name: 'collectDrops', args: { radius: 10 } } }, at: now + 240000 }
        return { source: 'habit', thought: 'My things are still where I died. Going back for them, quick.', emotion: 'determined', emotionIntensity: 6, action: { name: 'goBackTo', args: { place: 'where you died', x: Math.floor(death.x), y: Math.floor(death.y), z: Math.floor(death.z) } } }
      }
    }
    if (this.deathRunAt && now - this.deathRunAt > 300000) this.deathRunAt = 0
    // Housekeeping (habits.js): armor on, shield in the off-hand, a new tool before the old one breaks, junk out, a tidy hotbar.
    const chore = this.choreStep(tools)
    if (chore) return chore
    // Torches underground when it's dark (like a player lighting a cave as they go).
    const light = bot.blockAt(bot.entity.position.floored().offset(0, 1, 0))?.light
    if (tools.includes('placeTorch') && /underground/.test(s.layout || '') && Number.isFinite(light) && light < 6 && now - (this.lastTorchAt || 0) > 15000 &&
      bot.inventory.items().some((i) => i.name === 'torch') && !bot.findBlock({ matching: (b) => /torch/.test(b.name), maxDistance: 7 })) {
      this.lastTorchAt = now
      return { source: 'habit', thought: 'Dark here, putting a torch down.', emotion: 'calm', emotionIntensity: 3, action: { name: 'placeTorch', args: {} } }
    }
    // Two moves failed and we're walled in or in a hole: climb out first.
    const last = memory.actions.slice(-2)
    if (tools.includes('climbOut') && last.length === 2 && last.every((a) => !a.ok && /NO_PATH|STUCK|PATH_TIMEOUT/.test(a.code || '')) &&
      /walled in|blocked/.test(s.layout || '') && now - (this.lastClimbAt || 0) > 60000) {
      this.lastClimbAt = now
      // It walked in here, so it can walk out: the way it came first, digging a way up when that doesn't work.
      const out = tools.includes('goBackTo') && now - (this.lastWayOutAt || 0) > 300000 && safe(() => agent.places.trail.wayOut(bot.entity.position, String(bot.game?.dimension)))
      if (out && out.length < 160 && out.length > 4) {
        this.lastWayOutAt = now
        return { source: 'habit', thought: 'Dead end. Back out the way I came.', emotion: 'determined', emotionIntensity: 4, action: { name: 'goBackTo', args: { place: 'surface' } } }
      }
      return { source: 'habit', thought: "I'm stuck down here. Climbing out first.", emotion: 'determined', emotionIntensity: 5, action: { name: 'climbOut', args: {} } }
    }
    return null
  }

  /** One line of training data: what the model saw, what it answered, and how that went (TRAINING.md). */
  recordTraining (decision, result, given = null) {
    const x = given || this.lastExchange
    if (!x) return
    if (!given) this.lastExchange = null
    const file = path.join(path.dirname(path.resolve(__dirname, this.agent.config.learning.file)), 'training', 'decisions.jsonl')
    const line = { at: new Date(x.at).toISOString(), model: x.source ? 'code' : this.agent.config.llm.model, level: this.agent.config.intelligence.level, messages: x.messages, short: x.short, compact: x.compact, answer: x.out, ok: result.ok, code: result.code || null, result: String(result.message || '').slice(0, 200) }
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.appendFileSync(file, JSON.stringify(line) + '\n')
    } catch (err) { this.agent.log.debug(`training data not written: ${err.message}`) }
  }

  /** A decision the code made, written like the model's answer, with the prompt the model would have seen. */
  recordCodeExample ({ messages, compact }, decision, result) {
    const agent = this.agent
    const step = agent.goals?.current?.steps?.[agent.goals.current.now]?.text || ''
    const answer = { thought: String(decision.thought || '').slice(0, 120), goal: agent.memory.goal || agent.goals?.current?.text || '', subgoal: step, goalStatus: 'working', action: decision.action, next: [] }
    this.recordTraining(decision, result, { messages, out: answer, at: Date.now(), short: safe(() => buildTrainedPrompt(agent, agent.executor.describeTools('names'))), compact, source: decision.source })
  }

  /** The early-game ladder by rules (see basics.js), only when nothing else needs the bot. */
  autopilotStep () {
    const agent = this.agent
    const { bot, config, memory, executor } = agent
    if (config.behavior.autopilot === false || !agent.perception?.latest || this.obtain) return null
    if (/creative|spectator|adventure/.test(bot.game?.gameMode || '')) return null // survival routines (tools, food, night) don't apply
    // Just joined: get going at once, like a player does, while the model warms up and plans. Only real danger waits.
    const starting = Date.now() - (this.startedAt || 0) < 180000
    if ((starting ? agent.dangerLevel() === 'high' : agent.dangerLevel() !== 'none') || agent.builder?.current || agent.tasks.active()) return null
    // Nightfall: a bed if it has one; otherwise dig in, unless it's a skilled, armed player who'd rather keep going.
    const t = bot.time?.timeOfDay ?? 6000
    const night = t > 12900 && t < 23000
    // Dusk and its bed is a walk away: head home to sleep, like a player who knows where they live.
    const bedHome = agent.places.bed
    const dusk = t > 11800 && t < 13500
    if (dusk && bedHome && bedHome.dim === String(bot.game?.dimension) && this.homeRunDay !== bot.time.day && config.behavior.nightShelter !== false) {
      const far = Math.hypot(bedHome.x - bot.entity.position.x, bedHome.z - bot.entity.position.z)
      if (far > 20 && far < 300) {
        this.homeRunDay = bot.time.day
        this.resume = { decision: { source: 'auto', thought: 'Home. Bed.', emotion: 'calm', emotionIntensity: 3, action: { name: 'sleepInBed', args: {} } }, at: Date.now() + 120000 }
        return { source: 'auto', thought: "It's getting dark. Heading home to my bed.", emotion: 'calm', emotionIntensity: 4, action: { name: 'goBackTo', args: { place: 'your bed', x: bedHome.x, y: bedHome.y, z: bedHome.z } } }
      }
    }
    if (night && config.behavior.nightShelter !== false && this.shelterDay !== bot.time.day && /^outdoors/.test(agent.perception.latest.layout || '') && executor.availableTools().includes('shelter')) {
      const inv0 = agent.perception.latest.inventory.items
      const bed = Object.keys(inv0).some((n) => /_bed$/.test(n)) || bot.findBlock({ matching: (b) => bot.isABed(b), maxDistance: 24 })
      const armed = Object.keys(inv0).some((n) => /_(sword|axe)$/.test(n)) && bot.health >= 14
      if (bed || !armed || agent.intelligence.level('survival') < 3) {
        this.shelterDay = bot.time.day
        return { source: 'auto', thought: bed ? 'Night already. Bed time.' : "It's getting dark and I'm not ready for monsters. Digging in till morning.", emotion: 'calm', emotionIntensity: 4, action: { name: 'shelter', args: {} } }
      }
    }
    // No food at all and getting hungry: animals nearby → hunt and cook (this matters most when already hungry).
    const s0 = agent.perception.latest
    const foodCount = Object.entries(s0.inventory.items).filter(([n]) => bot.registry.foodsByName[n] && !/rotten_flesh|spider_eye|poisonous_potato|pufferfish/.test(n)).reduce((a, [, c]) => a + c, 0)
    const animals = this.mobsAround(s0).filter((m) => /^(cow|pig|sheep|chicken|rabbit|mooshroom)$/.test(m.name))
    if (foodCount === 0 && (bot.food ?? 20) <= 14 && animals.length && Date.now() - (this.lastFoodRun || 0) > 120000) {
      this.lastFoodRun = Date.now()
      this.startObtain('food', 3)
      return this.obtainStep()
    }
    if ((bot.food ?? 20) <= 6 || bot.health <= 8) return null
    // Someone just spoke: let the reply and the model deal with it (requests become tasks, which come first anyway).
    if (!starting && memory.chat.length && Date.now() - memory.chat.at(-1).at < 20000 && !memory.chat.at(-1).self) return null
    const s = agent.perception.latest
    const step = this.autopilot.step({ inventory: s.inventory.items, nearbyBlocks: s.nearbyBlocks })
    // After the stone pickaxe: a sword before anything else (then the model is in charge, with obtainItem).
    if (!step && !Object.keys(s.inventory.items).some((n) => /_sword$/.test(n)) && !this.swordTried) {
      this.swordTried = true
      this.startObtain('stone_sword', 1)
      return this.obtainStep()
    }
    if (step && step.name === 'craftItem') {
      const unknown = agent.recipes.firstUnknown(step.args.itemName, s.inventory.items, bot.registry, (id) => bot.recipesAll(id, null, true))
      if (unknown) return this.helpStep(unknown)
    }
    if (!step || !executor.availableTools().includes(step.name)) return null
    return { source: 'auto', thought: step.why, emotion: 'focused', emotionIntensity: 4, action: { name: step.name, args: step.args } }
  }

  /**
   * obtainItem: the model said "get X" once; now every step (wood, tools, mining, crafting, smelting, hunting)
   * is planned by acquire.js and done at full speed, without asking the model in between.
   * @returns {string} the item it's going for ("food" becomes a cooked meat the animals around give)
   */
  startObtain (item, count = 1, { anyWood = false } = {}) {
    const s = this.agent.perception?.latest
    this.obtain = newJob(item, count, { anyWood })
    // "food" and "a bed" stay open (acquire.js): what exactly is decided at every step, from what's around.
    const target = item === 'food' ? foodTarget(this.mobsAround(s), { near: s?.nearbyBlocks || {}, inv: s?.inventory?.items || {} }) : item === 'bed' ? bedTarget(s?.inventory?.items || {}) : item
    this.obtain.item = target
    this.agent.log.info(`Getting ${count} ${target.replace(/_/g, ' ')}: planning every step myself.`)
    this.wake()
    return target
  }

  /**
   * A step back to a remembered place of this kind (places.js), each place once per job (job.visited); a place it
   * already went back to without finding anything is forgotten. Null when it remembers nowhere.
   */
  goBack (kind, job) {
    const agent = this.agent
    if (!kind || !agent.places || !agent.bot.entity) return null
    const here = agent.bot.entity.position
    const dim = String(agent.bot.game?.dimension)
    job.visited ||= []
    if (job.backTo && here.distanceTo(job.backTo) < 16) { if (job.backTo.kind === kind) agent.places.forgetSeen(job.backTo); job.backTo = null } // got there, nothing left
    // In the open, anything nearer would be in sight. Down its own stairs the trees are right overhead.
    const spot = agent.places.nearestSeen(kind, here, dim, { minDist: openSky(agent.bot) ? 40 : 5, skip: job.visited })
    if (!spot) return null
    job.visited.push(`${spot.x},${spot.y},${spot.z}`)
    job.backTo = spot
    const step = agent.places.goBackStep(spot, here)
    agent.log.info(`Remembered: ${step.why}.`)
    return step
  }

  /** Is it down in the rock (a mine, a cave), with the open country somewhere above it? */
  downBelow (s) {
    return /underground/.test(s?.layout || '') && !/nether|end/.test(String(this.agent.bot?.game?.dimension)) && !openSky(this.agent.bot)
  }

  /** A step to a chest it remembers holding one of these (acquire.inStore), each chest once per job. */
  fromChest (list, tried) {
    const agent = this.agent
    const here = agent.bot?.entity?.position
    if (!here || agent.config.server.platform === 'bedrock') return null
    for (const x of list) {
      const hit = agent.containers.holding(x.want, here, String(agent.bot.game?.dimension), { maxDist: x.far, skip: tried })[0]
      if (!hit) continue
      tried.push(`${hit.x},${hit.y},${hit.z}`)
      agent.log.info(`Remembered: ${hit.count} ${hit.item} in ${hit.label}, ${Math.round(hit.distance)} blocks away.`)
      return { name: 'takeItems', args: { itemName: hit.item, count: Math.min(x.count, hit.count), x: hit.x, y: hit.y, z: hit.z }, why: `there's ${hit.item.replace(/_/g, ' ')} in ${hit.label}` }
    }
    return null
  }

  mobsAround (s) {
    return (s?.nearbyEntities || []).filter((e) => e.id !== undefined && e.kind !== 'player' && !e.leaveAlone).map((e) => ({ id: e.id, name: e.name, distance: e.distance })) // not someone's pen or farm
  }

  obtainStep () {
    const o = this.obtain
    const agent = this.agent
    const s = agent.perception?.latest
    // Real danger comes first, it carries on afterwards. (A task the code can't plan, like "mine down" read by the model,
    // isn't a reason to stall: tasks with their own steps already ran before this in the loop.)
    if (!o || !s || agent.dangerLevel() === 'high') return null
    const { bot, memory, log, executor, recipes } = agent
    // How it ended goes to the option it came from (noteOption), so a hopeless one drops off the menu.
    // A trip that waited for this (prepareFirst) goes ahead now, kit or not: players don't wait forever either.
    const stop = (text, ok = false) => { memory.addEvent('obtain', text); log.info(text); this.noteOption(o.option, ok); this.obtain = null; if (o.after) this.resume = { decision: o.after, at: Date.now() }; return null }
    const tools = executor.availableTools()
    // The moves themselves are worked out in acquire.js (obtainMove), so they can be played through without a server.
    const move = obtainMove(o, {
      inv: s.inventory.items,
      near: this.agent.nearKnown?.(s) ?? s.nearbyBlocks,
      registry: bot.registry,
      knows: (n) => recipes.knows(n),
      mobs: this.mobsAround(s),
      can: (name) => tools.includes(name),
      worn: ['head', 'torso', 'legs', 'feet', 'off-hand'].map((d) => safe(() => bot.inventory.slots[bot.getEquipmentDestSlot(d)]?.name)).filter(Boolean),
      goBack: (name) => this.goBack(placesKind(name) || placesKind(o.item), o),
      chest: (list, tried) => this.fromChest(list, tried),
      underground: this.downBelow(s),
      tier: agent.intelligence.knowledgeTier()
    })
    if (move.stop) return stop(move.stop, Boolean(move.ok))
    if (move.unknown) return { ...this.helpStep(move.unknown), source: 'obtain' }
    const step = move.step
    if (!tools.includes(step.name)) return stop(`You can't get ${o.item} here (${step.name} isn't possible).`)
    o.steps++
    o.pending = step
    return { source: 'obtain', thought: step.why, emotion: 'focused', emotionIntensity: 4, action: { name: step.name, args: step.args } }
  }

  /**
   * Commit to what the model chose, like a player does (routines.js). If the step it's on names an amount ("chop 20
   * logs") and it chose to mine or craft toward it, getting all of it becomes a routine (obtainItem) instead of one
   * call per stack. If it set off exploring to find something, it keeps exploring until it sees it. If it went strip
   * mining, it keeps tunnelling until ore turns up. The model is asked again when that's done, stuck, or interrupted.
   */
  commit (decision) {
    if (!decision?.action || !['llm', 'plan'].includes(decision.source)) return decision
    const agent = this.agent
    const { name, args = {} } = decision.action
    const step = agent.goals?.current?.steps?.[agent.goals.current.now]?.text
    const texts = [decision.subgoal, step, decision.goal].filter(Boolean)
    if (/^(mineBlock|collectDrops|craftItem)$/.test(name) && !this.obtain && !agent.tasks.active()) {
      const want = texts.map((t) => routines.stepCount(t, agent.bot.registry)).find(Boolean)
      const arg = normalizeArg(args.blockType || args.itemName || '')
      const related = want && arg && (want.item === arg || (want.anyWood && /(_log|^log|wood)$/.test(arg)) || want.item.replace(/^raw_/, '') === arg.replace(/_ore$/, '').replace(/^deepslate_/, '') || arg.includes(want.item.replace(/^raw_|_ingot$/g, '')))
      const inv = agent.perception?.latest?.inventory?.items || {}
      const have = want ? (want.anyWood ? Object.entries(inv).filter(([n]) => /(_log|_stem)$/.test(n)).reduce((a, [, c]) => a + c, 0) : inv[want.item] || 0) : 0
      if (related && have < want.count && want.count > (Number(args.count) || 1)) {
        agent.log.info(`Sticking with it: getting all ${want.count} ${want.anyWood ? 'logs' : want.item} for "${texts[0]}" without stopping to think.`)
        const item = want.anyWood && /_log$/.test(arg) ? arg : want.item
        this.startObtain(item, want.count, { anyWood: want.anyWood })
        return this.obtainStep() || decision
      }
    }
    if (name === 'explore' && !this.seek) {
      const target = texts.concat(decision.thought || '').map((t) => routines.seekTarget(t)).find(Boolean)
      if (target && !routines.seen(target, agent.perception?.latest)) {
        this.seek = { ...target, left: 5, fails: 0, goal: agent.memory.goal, at: Date.now(), action: decision.action }
        agent.log.info(`Looking for ${target.label}: exploring until it's in sight.`)
      }
    }
    if (name === 'stripMine' && !this.seek) {
      const ore = String(args.ore || 'diamond').toLowerCase().replace(/_ore$|^deepslate_/, '')
      const item = { iron: 'raw_iron', gold: 'raw_gold', copper: 'raw_copper', diamond: 'diamond', coal: 'coal', redstone: 'redstone', lapis: 'lapis_lazuli', emerald: 'emerald' }[ore]
      if (item) {
        const inv = agent.perception?.latest?.inventory?.items || {}
        this.seek = { label: ore, item, start: inv[item] || 0, left: 4, fails: 0, goal: agent.memory.goal, at: Date.now(), action: decision.action }
      }
    }
    return decision
  }

  /**
   * The model chose to wait with nothing to wait for (no danger, no task, nobody asked it to wait, not hiding for
   * the night): do something useful instead, like a player who just joined and gets going. The early-game routine
   * first, then the next better pickaxe, otherwise a look around.
   */
  noIdle (decision) {
    if (!decision?.action || decision.source !== 'llm' || decision.action.name !== 'wait') return decision
    const agent = this.agent
    const seconds = Number(decision.action.args?.seconds) || 5
    if (seconds <= 3 || agent.dangerLevel() !== 'none' || agent.tasks.active() || this.obtain || this.seek) return decision
    const asked = agent.memory.chat.slice(-6).some((c) => !c.self && Date.now() - c.at < 120000 && ASKED_TO_STAY.test(c.text))
    const t = agent.bot.time?.timeOfDay ?? 6000
    const sheltering = t > 12900 && t < 23000 && !/^outdoors/.test(agent.perception?.latest?.layout || '')
    if (asked || sheltering) return decision
    const step = this.autopilotStep()
    if (step) { agent.log.info(`Not standing around: ${step.thought}`); return step }
    const inv = agent.perception?.latest?.inventory?.items || {}
    const next = require('./commonsense').nextTool(inv)
    if (next) { this.startObtain(next, 1); const o = this.obtainStep(); if (o) { agent.log.info(`Not standing around: making a ${next.replace(/_/g, ' ')}.`); return o } }
    const best = agent.strategyOptions()[0]
    if (best) { agent.log.info(`Not standing around: ${best.why}.`); return { source: 'auto', thought: best.why, emotion: 'focused', emotionIntensity: 4, action: { ...best.action } } }
    agent.log.info('Not standing around: having a look around.')
    return { source: 'auto', thought: 'nothing to wait for; looking around', emotion: 'curious', emotionIntensity: 4, action: { name: 'explore', args: { distance: 32 } } }
  }

  /** The next leg of a search or a mining run (see commit), or null when there's nothing to keep doing. */
  seekStep () {
    const k = this.seek
    if (!k) return null
    const agent = this.agent
    const s = agent.perception?.latest
    const end = (text) => { if (text) { agent.memory.addEvent('routine', text); agent.log.info(text) } this.seek = null; return null }
    if (!s || agent.dangerLevel() === 'high') return null // danger first; carry on afterwards
    if (agent.memory.goal !== k.goal || Date.now() - k.at > 12 * 60000) return end(null) // the plan changed: the model decides
    if (k.item) {
      const now = s.inventory.items[k.item] || 0
      if (now > k.start) return end(`Found ${k.label}: you have ${now} ${k.item.replace(/_/g, ' ')} now.`)
    } else {
      const where = routines.seen(k, s)
      if (where) return end(`Found ${k.label}: ${where}.`)
    }
    if (k.fails >= 2) return end(`Gave up looking for ${k.label} for now: it kept not working.`)
    // It saw some before: back there first.
    const back = !k.item && this.goBack(k.label, k)
    if (back) return { source: 'seek', thought: back.why, emotion: 'focused', emotionIntensity: 4, action: { name: back.name, args: back.args } }
    const up = !k.item && upFirst(k, { name: 'explore', args: {}, why: `looking for ${k.label}`, seeks: k.label }, this.downBelow(s))
    if (up && up.name !== 'explore') return { source: 'seek', thought: up.why, emotion: 'focused', emotionIntensity: 4, action: { name: up.name, args: up.args } }
    if (k.left-- <= 0) return end(`Didn't find ${k.label} yet, after a long look.`)
    return { source: 'seek', thought: k.item ? `still tunnelling for ${k.label}` : `still looking for ${k.label}`, emotion: 'focused', emotionIntensity: 4, action: k.action }
  }

  onSeekResult (decision, result) {
    if (!this.seek || decision.source !== 'seek') return
    if (result.ok) this.seek.fails = 0
    else if (result.code !== 'ABORTED') this.seek.fails++
  }

  onObtainResult (decision, result) {
    if (!this.obtain || decision.source !== 'obtain') return
    obtainResult(this.obtain, decision.action, result)
  }

  /** Doesn't know a recipe: ask the players around, or try things in the crafting grid itself. */
  helpStep (item) {
    const { bot, recipes, chat } = this.agent
    const nice = item.replace(/_/g, ' ')
    const people = Object.keys(bot.players).some((n) => n !== bot.username)
    // Asks more when it trusts someone who is around, and a lot when it is just starting out and has no idea what to do.
    let trust = 0
    for (const n of Object.keys(bot.players)) if (n !== bot.username) trust = Math.max(trust, this.agent.social.profile(n).trust || 0)
    const justStarting = this.agent.memory.actions.length < 25 || recipes.level < 1
    const chance = Math.min(0.95, 0.3 + (trust >= 70 ? 0.3 : trust >= 50 ? 0.15 : 0) + (justStarting ? 0.35 : 0))
    const ask = people && chat.allows('tool') && recipes.canAsk(item) && Math.random() < chance
    const action = ask ? { name: 'askForHelp', args: { itemName: item } } : { name: 'experimentCrafting', args: { itemName: item, tries: 6 } }
    return { source: 'auto', thought: ask ? `I don't know how to make ${nice}; I'll ask.` : `I don't know how to make ${nice}; I'll try things out.`, emotion: 'curious', emotionIntensity: 4, action }
  }

  /**
   * A task the code knows how to do (t.plan, e.g. stripMine for "mine down and look for iron"): first the pickaxe it
   * needs (made the usual way, acquire.js), then the plan itself, again each turn until the task is done.
   */
  planStep (t) {
    const { bot } = this.agent
    const need = t.plan.needs
    if (need) {
      const tier = (n) => PICK_TIERS.indexOf(String(n).split('_')[0])
      const best = Math.max(-1, ...bot.inventory.items().filter((i) => /_pickaxe$/.test(i.name)).map((i) => tier(i.name)))
      if (best < tier(need)) {
        t.prep ||= { item: need, count: 1, kind: 'craft' }
        const step = this.acquireStep(t.prep)
        if (step) return { ...step, why: `${step.why || `getting a ${need.replace(/_/g, ' ')}`} (first, for ${t.from}'s "${t.description}")` }
        return null // can't work out how: the model decides, with the task in front of it
      }
    }
    t.prep = null
    if (t.plan.first && !t.firstDone) return { name: t.plan.first.name, args: t.plan.first.args, why: `${t.from} asked: ${t.description} (first: ${t.plan.first.name})` }
    return { name: t.plan.name, args: t.plan.args, why: `${t.from} asked: ${t.description}` }
  }

  /** The step toward a gather/craft task's exact item (see acquire.js), or null to let the model decide. */
  acquireStep (t) {
    const { bot, perception, recipes } = this.agent
    const s = perception?.latest
    if (!s || !t.item) return null
    if (t.acqFails >= 2) { // the same step keeps failing: look somewhere else, then stop planning and let the model decide
      t.acqFails = 0
      t.acqExplores = (t.acqExplores || 0) + 1
      if (t.acqExplores > 3) return null
      return upFirst(t, { name: 'explore', args: { distance: 32 }, why: `looking elsewhere for ${t.item}`, seeks: t.item }, this.downBelow(s))
    }
    const step = nextAcquireStep({ item: t.item, count: t.commitCount || t.count || 1, inv: s.inventory.items, near: this.agent.nearKnown?.(s) ?? s.nearbyBlocks, registry: bot.registry, knows: (n) => recipes.knows(n) })
    if (!step) return null
    if (step.unknown) return { ...this.helpStep(step.unknown).action, why: `I need to learn ${step.unknown.replace(/_/g, ' ')} first` }
    return step
  }

  /** The follow-up actions the model promised ("next"): run them without asking again, while nothing has changed. */
  trackPlan (decision, result) {
    const { memory, bot } = this.agent
    if (decision.source === 'llm' && result.ok && decision.next?.length) {
      this.plan = { steps: [...decision.next], chat: memory.chat.length, goal: memory.goal, hp: bot.health, at: Date.now() }
    } else if (decision.source === 'plan' && result.ok && this.plan) {
      this.plan.hp = bot.health
    } else if (!result.ok || decision.source !== 'plan') {
      this.plan = null
    }
  }

  nextPlanned () {
    const p = this.plan
    if (!p || !p.steps.length) { this.plan = null; return null }
    const { memory, bot, executor } = this.agent
    const calm = this.agent.dangerLevel() === 'none' && bot.health >= p.hp - 1 && memory.chat.length === p.chat && memory.goal === p.goal && Date.now() - p.at < 90000
    const step = p.steps.shift()
    if (!calm || !step || !executor.availableTools().includes(step.name)) { this.plan = null; return null }
    return { source: 'plan', thought: 'Carrying on with my plan.', emotion: 'calm', emotionIntensity: 4, action: step }
  }

  /**
   * How much thinking this moment allows, like a player: nobody deliberates with a creeper next to them, and nobody
   * stands still for 20 s on a calm afternoon either.
   *   instant: something urgent and only one sensible answer (or danger is high): the best option at once, no model.
   *   quick:   danger nearby or something urgent with a real choice: the small model picks an option number from a
   *            tiny prompt (a few hundred tokens, ~3 tokens out), with a hard deadline; past it, the best option.
   *   full:    calm: the normal decision (goals, chat, plans), with a deadline after which the best option goes
   *            ahead and the late answer is kept for right after it (anytime thinking).
   */
  thinkingBudget () {
    const agent = this.agent
    const t = { enabled: true, quickMs: 1500, fullMs: 12000, calmQuick: 'auto', fastEnoughMs: 3000, fullEverySeconds: 90, ...(agent.config.loop.thinking || {}) }
    if (!t.enabled) return { mode: 'full', ms: 0 }
    const danger = agent.dangerInfo()
    if (!agent.perception?.latest) safe(() => agent.perception.snapshot()) // the very first decision: look around first
    const options = agent.strategyOptions()
    // Shut in and safe (hide.js): the one moment with time to think it through properly.
    const hid = agent.bot._hidden
    if (hid && !hid.thought) { hid.thought = true; return { mode: 'full', ms: t.fullMs || 0, options, why: 'shut in and safe: time to think' } }
    const urgent = options.filter((o) => o.urgent)
    if (danger.level === 'high' && urgent.length) return { mode: 'instant', options: urgent, why: danger.reason }
    // Something urgent (hunger, dusk, a fight worth taking, a full inventory): a quick pick, not a long think.
    if (urgent.length) {
      if (options.length === 1 || !t.quickMs) return { mode: 'instant', options, why: danger.reason || options[0].why }
      return { mode: 'quick', ms: t.quickMs, options, why: danger.reason || urgent[0].why }
    }
    // Calm. A player doesn't deliberate over "keep getting wood" every time: they think it through when something
    // is new. So a full decision only when something changed (see whyThinkFull) or the model is fast anyway;
    // otherwise a quick pick from the options, where "none of these" sends it to the full decision.
    const why = this.whyThinkFull(options, t)
    const slow = (this.fullMsAvg ?? Infinity) > t.fastEnoughMs
    const calmQuick = t.calmQuick === true || (t.calmQuick === 'auto' && slow)
    if (why || !calmQuick || !options.length || !t.quickMs) return { mode: 'full', ms: t.fullMs || 0, options, why: why || '' }
    return { mode: 'quick', calm: true, ms: Math.max(t.quickMs, 2500), options, why: '' }
  }

  /**
   * Is there something new to think about properly? Returns the reason, or null. New chat, no goal or a finished one,
   * failures in a row, a task for someone, a quick pick that went wrong, nothing useful on the menu, or simply a while
   * since it last thought things over.
   */
  whyThinkFull (options, t) {
    const agent = this.agent
    const { memory } = agent
    if (!this.lastFull) return 'time to think things over' // the first decision after joining
    const last = this.lastFull
    if (memory.chat.length !== last.chat && memory.chat.slice(last.chat).some((c) => !c.self)) return 'someone said something'
    if (!memory.goal) return 'no goal yet'
    if (memory.goal !== last.goal) return 'the goal changed'
    if (memory.failureStreak() >= 2) return 'things keep failing'
    if (this.newThingAt && this.newThingAt > last.at) return 'something new'
    if (agent.tasks.active() && !last.task) return 'a task for someone'
    const prev = memory.actions.at(-1)
    if (prev && !prev.ok && this.lastSource === 'quick') return 'the quick pick failed'
    if (!options.some((o) => !this.optionFailedRecently(o.id))) return 'nothing on the menu works'
    if (Date.now() - last.at > (t.fullEverySeconds || 90) * 1000) return 'time to think things over'
    return null
  }

  /** The situation tags experience.js files outcomes under: where, when, what pickaxe. */
  situation () {
    const { bot, perception } = this.agent
    const best = Math.max(-1, ...bot.inventory.items().filter((i) => /_pickaxe$/.test(i.name)).map((i) => materialRank(i.name)))
    return Experience.situation({ layout: perception?.latest?.layout || '', time: bot.time?.timeOfDay ?? 6000, pickTier: best })
  }

  /** Remember how an option went: options that keep failing drop down the menu for a while (Agent.strategyOptions). */
  noteOption (id, ok) {
    if (!id) return
    this.optionFails ||= new Map()
    if (ok) { this.optionFails.delete(id); return }
    const now = Date.now()
    this.optionFails.set(id, [...(this.optionFails.get(id) || []).filter((t) => now - t < 5 * 60000), now])
  }

  optionFailedRecently (id) {
    const now = Date.now()
    return (this.optionFails?.get(id) || []).filter((t) => now - t < 5 * 60000).length
  }

  /** An option from strategy.js as a decision. */
  optionDecision (opt, thought, source = 'quick') {
    return { source, chosen: opt.id, thought: thought || opt.why, emotion: opt.urgent ? 'focused' : 'calm', emotionIntensity: opt.urgent ? 6 : 4, action: { ...opt.action } }
  }

  /**
   * A split-second choice: which of these options, now? A tiny prompt (who it is, health, food, the threats, the last
   * thing that happened, the numbered options) to the small model, answered with one number. Never longer than the
   * budget: the best option goes ahead if the model is late or unsure.
   */
  async quickChoice (budget, delayMs = 0) {
    const agent = this.agent
    const { bot, memory, log } = agent
    const opts = budget.options
    const started = Date.now()
    // The top option is what it does if the model is late or unsure, so it starts on it now and only changes course
    // if the pick is different.
    const work = this.startMeanwhile(opts, { fallback: false })
    const th = safe(() => agent.threat())
    const ev = memory.events.at(-1)
    const last = ev && Date.now() - ev.at < 15000 ? ev.text : ''
    const level = agent.intelligence?.name || ''
    // Calm: the model may say none of these fits, and then it thinks it through (a full decision).
    const escape = budget.calm ? opts.length + 1 : 0
    const system = budget.calm
      ? `You play Minecraft as ${bot.username}${level ? ` (${level} player)` : ''}. Pick what a good player of your level does next. If none of the options is right, pick ${escape} to think it over. Answer ONLY JSON: {"choose": <number>}`
      : `You play Minecraft as ${bot.username}${level ? ` (${level} player)` : ''}. Something needs a decision right now. Pick the option a good player of your level would pick. Answer ONLY JSON: {"choose": <number>}`
    const lines = strategy.describe(opts)
    if (escape) lines.push(`${escape}. none of these: think it over`)
    const user = budget.calm
      ? `${safe(() => observe.compact(agent.perception.latest, { coords: agent.coordsKnown(), step: agent.goals?.current?.steps?.[agent.goals.current.now]?.text || null })) || ''}\nOptions:\n${lines.join('\n')}`
      : [
          `Health ${Math.round(bot.health)}/20, food ${bot.food}/20.${budget.why ? ` ${budget.why}.` : ''}`,
          th?.list?.length ? `Around you: ${(safe(() => threat.describe(th, 4)) || []).join('; ')}` : '',
          last ? `Just now: ${String(last).slice(0, 160)}` : '',
          `Options:\n${lines.join('\n')}`
        ].filter(Boolean).join('\n')
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), budget.ms)
    const interrupted = new Promise((resolve) => { this.interruptFn = resolve })
    let decision = null
    let thinkItOver = false
    try {
      if (delayMs > 0) await Promise.race([new Promise((resolve) => setTimeout(resolve, Math.min(delayMs, budget.ms))), interrupted])
      this.lastLlmAt = Date.now()
      const asked = agent.llm.chat([{ role: 'system', content: system }, { role: 'user', content: user }], {
        schema: { type: 'object', properties: { choose: { type: 'integer', minimum: 1, maximum: escape || opts.length } }, required: ['choose'] },
        priority: PRIORITY.reaction, fast: true, maxTokens: 12, temperature: 0.2, label: 'quick-choice', signal: ctrl.signal
      }).then((out) => ({ out }))
      asked.catch(() => {})
      const got = await Promise.race([asked, interrupted])
      if (got?.action) decision = got // a reflex took over
      else {
        const n = Number(got?.out?.choose)
        if (escape && n === escape) { log.debug(`quick choice in ${Date.now() - started} ms: none fits, thinking it over`); thinkItOver = true } else {
          const opt = Number.isInteger(n) && opts[n - 1] ? opts[n - 1] : opts[0]
          log.debug(`quick choice in ${Date.now() - started} ms: ${opt.id}`)
          decision = this.optionDecision(opt, opt.why)
        }
      }
    } catch {
      log.debug(`quick choice took over ${budget.ms} ms: going with ${opts[0].id}`)
      decision = this.optionDecision(opts[0], `${opts[0].why} (no time to weigh it up)`)
    } finally {
      clearTimeout(timer)
      this.interruptFn = null
    }
    if (thinkItOver) { await this.settleMeanwhile(work, null); return null }
    return this.settleMeanwhile(work, decision)
  }

  async thinkWhileBusy (budget = {}, delayMs = 0) {
    const agent = this.agent
    const work = this.startMeanwhile(budget.options || [])
    const startedAt = { at: Date.now(), chat: agent.memory.chat.length, hp: agent.bot.health, goal: agent.memory.goal }
    const interrupted = new Promise((resolve) => { this.interruptFn = resolve })
    const deciding = (async () => {
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs)) // the throttle: it's already busy meanwhile
      this.lastLlmAt = Date.now()
      return this.decide()
    })()
    deciding.catch(() => {}) // if a reflex wins the race, nobody waits for this any more
    // Live events while thinking: a monster walking up, a player starting a fight. Checked 5 times a second; the
    // reflexes answer without waiting for the model (the late answer is dropped). A command does the same.
    const watch = setInterval(() => {
      if (!this.interruptFn) return
      if (this.forced.length) return this.interruptFn(null)
      if (agent.dangerLevel() === 'high') { const now = this.reflex(); if (now) this.interruptFn(now) }
    }, 200)
    // Taking too long on a calm decision: the best option goes ahead, and the answer is used right after it (prethought).
    let late = null
    const best = budget.options?.[0]
    if (budget.ms > 0 && best) {
      late = setTimeout(() => {
        if (!this.interruptFn) return
        agent.log.info(`Still thinking after ${(budget.ms / 1000).toFixed(0)} s, so meanwhile: ${best.why} (the answer is used right after).`)
        this.prethought = { promise: deciding, ...startedAt }
        this.interruptFn(this.optionDecision(best, `${best.why} (while I think)`, 'auto'))
      }, budget.ms + delayMs)
    }
    let decision = null
    try {
      decision = await Promise.race([deciding, interrupted])
    } finally {
      clearInterval(watch)
      clearTimeout(late)
      this.interruptFn = null
    }
    return this.settleMeanwhile(work, decision)
  }

  /**
   * What to get on with while a decision is on its way, from the menu of options: the first one that is safe to
   * start and to drop again. An "obtain X" option becomes its first concrete step (chop the log, mine the ore).
   */
  meanwhileWork (options = [], skip = new Set()) {
    const agent = this.agent
    const { bot, recipes, executor } = agent
    const s = agent.perception?.latest
    if (!bot.entity || bot.isSleeping || agent.dead || bot.vehicle || agent.dangerLevel() === 'high' || !s) return null
    const tools = executor.availableTools()
    for (const opt of options.slice(0, 3)) {
      if (!opt?.action || this.optionFailedRecently(opt.id)) continue
      let { name, args = {} } = opt.action
      let label = opt.why
      if (name === 'obtainItem' && args.itemName) {
        const step = safe(() => nextAcquireStep({ item: String(args.itemName), count: Number(args.count) || 1, inv: s.inventory.items, near: this.agent.nearKnown?.(s) ?? s.nearbyBlocks, registry: bot.registry, knows: (n) => recipes.knows(n), mobs: this.mobsAround(s) }))
        if (!step || step.unknown) continue
        name = step.name; args = step.args; label = step.why
      }
      if (!MEANWHILE_OK.has(name) || !tools.includes(name)) continue
      const sig = `${name}|${JSON.stringify(args)}` // the step itself: two options often start with the same one
      if (skip.has(sig)) continue // this very step just failed: not again right away
      return { name, args, label, optionId: opt.id, sig }
    }
    return null
  }

  /**
   * Start doing something useful while a decision is pending, and keep at it: when one thing finishes and the answer
   * still isn't there, the next one starts. Returns a handle for settleMeanwhile, or null (danger, nothing to do).
   */
  startMeanwhile (options = [], { fallback = true } = {}) {
    const agent = this.agent
    if (!agent.config.busyWork.enabled || agent.executor.current) return null
    const h = { settled: false, done: [], tried: new Set(), current: null }
    const next = (opts) => {
      if (h.settled || this.forced.length || h.done.length >= 8) return
      // The next step toward the best option (after the logs, the planks: an option carries on step by step);
      // with nothing of that kind to do, the small things a player does while thinking, once.
      let pick = this.meanwhileWork(opts, h.tried)
      // What it needs isn't around here: have a look further on (once), like anyone would while making up their mind.
      if (!pick && h.lost && !h.looked && agent.executor.availableTools().includes('explore') && agent.dangerLevel() === 'none') {
        h.looked = true
        pick = { name: 'explore', args: { distance: 24 }, label: `looked around for ${h.lost}`, optionId: h.lostOption, sig: 'explore' }
      }
      if (!pick && fallback && !h.idled) pick = this.pickBusyWork()
      // Had its look around, still no answer: off for a wander rather than standing there (a beginner without a plan).
      if (!pick && fallback && h.idled && !h.looked && this.mayWander()) {
        h.looked = true
        pick = { name: 'explore', args: { distance: 24 }, label: 'wandered off to see what there is' }
      }
      if (!pick) return
      if (!pick.optionId) h.idled = true
      this.lastBusyName = pick.name
      if (pick.optionId) agent.log.debug(`meanwhile: ${pick.name}(${JSON.stringify(pick.args)})`)
      const cur = { ...pick, startedAt: Date.now() }
      h.current = cur
      cur.promise = agent.executor.execute(pick.name, pick.args).then((r) => {
        cur.result = r
        h.done.push(cur)
        if (!r?.ok && cur.sig) h.tried.add(cur.sig)
        if (r?.ok && cur.name === 'explore') h.tried.clear() // somewhere new: what wasn't there may be here
        if (r && !r.ok && /^(NOT_FOUND|NO_PATH|NOT_IN_VIEW)$/.test(r.code || '') && cur.name === 'mineBlock') { h.lost = String(cur.args?.blockType || 'it').replace(/_/g, ' '); h.lostOption = cur.optionId }
        this.afterMeanwhile(cur)
        if (h.current === cur) h.current = null
        // Finished before the answer came: on to the next thing (a failure instantly doesn't spin).
        if (!h.settled && !cur.keep) setTimeout(() => next(safe(() => agent.strategyOptions()) || []), r?.ok ? 100 : 400)
        return r
      }, () => null)
    }
    next(options)
    return h.current ? h : null
  }

  /** Bookkeeping for something done while thinking: memory, tasks, what works where. */
  afterMeanwhile (w) {
    const agent = this.agent
    const r = w.result
    if (!r || w.adopted) return
    safe(() => agent.tasks.onActionResult(w.name, w.args, r))
    if (r.code === 'ABORTED') return
    if (w.optionId && !r.ok) this.noteOption(w.optionId, false)
    if (r.ok && w.name !== 'wait' && w.name !== 'parkour') {
      agent.memory.addEvent('busy', `While thinking, you ${w.optionId ? `got on with it (${w.label})` : w.label}: ${r.message}`)
      agent.log.debug(`meanwhile ${w.name}: ${r.message}`)
      this.learnFrom(w.name, r)
      safe(() => agent.experience.note(w.name, w.args, this.situation(), r))
    }
  }

  /**
   * The decision is here. If it's what the body is already doing, that carries on to its end and counts as the
   * decision's action (nothing is run twice); otherwise the work is dropped and the decision takes over.
   */
  async settleMeanwhile (work, decision) {
    if (!work) return decision
    const agent = this.agent
    work.settled = true
    const cur = work.current
    if (!cur) return decision
    const act = decision?.action
    const sameAction = act && act.name === cur.name && JSON.stringify(act.args || {}) === JSON.stringify(cur.args || {})
    const sameOption = act && decision.source !== 'reflex' && cur.optionId && decision.chosen === cur.optionId
    if (sameAction || sameOption) {
      cur.keep = true
      cur.adopted = sameAction
      const r = await cur.promise
      if (sameAction && r) return { ...decision, done: r, doneFor: `${act.name}:${JSON.stringify(act.args || {})}` }
      return decision
    }
    agent.executor.abort('done thinking', { quiet: true })
    await cur.promise
    return decision
  }

  /** Free to stroll about: nobody asked it to stay, it isn't sitting out the night somewhere, and nothing is after it. */
  mayWander () {
    const agent = this.agent
    if (!agent.executor.availableTools().includes('explore') || agent.dangerLevel() !== 'none' || agent.bot._hidden) return false
    const task = agent.tasks.active()
    if (task && !task.lost) return false // (lost: it asked where they are, and hears the answer walking or standing)
    const asked = agent.memory.chat.slice(-6).some((c) => !c.self && Date.now() - c.at < 120000 && ASKED_TO_STAY.test(c.text))
    const t = agent.bot.time?.timeOfDay ?? 6000
    return !asked && !(t > 12900 && t < 23000 && !/^outdoors/.test(agent.perception?.latest?.layout || ''))
  }

  /** Something small, safe and interruptible to do right now. */
  pickBusyWork () {
    const agent = this.agent
    const { bot, memory, personality, tasks } = agent
    if (!bot.entity || bot.isSleeping || agent.dead || agent.dangerLevel() !== 'none') return null
    const state = agent.perception?.latest
    const options = []
    const add = (w, name, args, label) => options.push({ w, name, args, label })
    const me = bot.entity.position

    if (Object.values(bot.entities).some((e) => e.name === 'item' && e.position.distanceTo(me) < 8 && agent.dropVerdict(e)?.take)) add(3, 'collectDrops', { radius: 8 }, 'picked up items worth having')
    const ids = ['chest', 'trapped_chest', 'barrel'].map((n) => bot.registry.blocksByName[n]?.id).filter((x) => x !== undefined)
    const chest = bot.findBlocks({ matching: ids, maxDistance: 12, count: 6 }).find((p) => !agent.containers.seenRecently(p))
    if (chest) add(2.5, 'inspectContainer', { x: chest.x, y: chest.y, z: chest.z }, 'checked a chest')
    const t = tasks.active()
    if (t && ['gather', 'craft'].includes(t.kind) && t.item && state?.nearbyBlocks) {
      const near = Object.entries(state.nearbyBlocks).find(([n, b]) => (n === t.item || n.includes(t.item)) && b.distance <= 8)
      if (near) add(4, 'mineBlock', { blockType: near[0], count: 2, maxDistance: 8 }, `grabbed some ${near[0]} for ${t.from}`)
    }
    if (agent.config.server.platform === 'bedrock') return options.filter((o) => o.name === 'collectDrops')[0] || { w: 1, name: 'wait', args: { seconds: 6 }, label: 'looked around' }
    if (state?.nearbyBlocks) {
      const ore = Object.entries(state.nearbyBlocks).find(([n, b]) => /_ore$/.test(n) && b.distance <= 6 && b.visible)
      if (ore) add(2, 'mineBlock', { blockType: ore[0], count: 1, maxDistance: 6 }, `mined a bit of ${ore[0]}`)
    }
    // Hopping looked silly when it happened on every decision, so it's rare and never twice in a row.
    if (this.lastBusyName !== 'parkour' && bot.entity.onGround) {
      try {
        const gaps = agent.parkour.jumpsHere(bot, 6).filter((j) => j.chance >= 0.2)
        if (gaps.length) add(0.2 + (personality.restlessness ?? 0.5) * 1.2, 'parkour', { seconds: 15, jumps: 2 }, 'practiced a jump') // only real gaps: no more hopping in circles
      } catch { /* world not loaded yet */ }
    }
    // Standing and looking around is the last resort, for when there is truly nothing to get on with.
    if (!options.length) add(1, 'wait', this.mayWander() ? { seconds: 3, look: true } : { seconds: 4 }, 'looked around')

    let r = Math.random() * options.reduce((a, o) => a + o.w, 0)
    for (const o of options) { r -= o.w; if (r <= 0) return o }
    return options[options.length - 1]
  }

  /** Feelings and movement lessons from every action result. */
  learnFrom (name, result) {
    const { emotions, learning, memory, bot, intelligence } = this.agent
    if (MOVEMENT_ACTIONS.has(name)) learning.movement.recordResult(result, bot.entity?.position)
    // Practice makes better (with diminishing returns — see intelligence.js).
    const domain = ACTION_DOMAINS[name]
    if (domain && result.code !== 'ABORTED') intelligence.addXp(domain, result.ok ? 0.4 : 0.15)
    if (name === 'craftItem' && result.ok && result.args?.itemName) this.agent.learnedItems.add(String(result.args.itemName).toLowerCase())
    if (name === 'wait') emotions.stimulate({ boredom: 0.05 })
    else if (result.ok) emotions.stimulate({ joy: 0.03, boredom: -0.06 })
    else if (result.code !== 'ABORTED') emotions.stimulate({ anger: 0.04, boredom: -0.03 }, result.code === 'BUSY' ? null : 'things keep going wrong')
    if (!result.ok && memory.failureStreak() === 3) {
      const last = memory.actions.slice(-3).map((a) => `${a.action}(${JSON.stringify(a.args)}) → ${a.code}: ${a.message}`).join('; ')
      learning.reflect(`Three actions in a row failed: ${last}`)
    }
  }

  /** Weapon + armor comparison, personality, mood and health → 'fight' or 'flee'. */
  fightOrFlight (attacker) {
    const { bot, personality, emotions, config, social, learning } = this.agent
    const name = attacker.username
    const game = this.agent.fairGame?.(name)
    if (config.pvp.mode === 'never' || (!game && config.pvp.neverAttackOwners && social.role(name) === 'owner')) return 'flee'
    const myWeapon = Math.max(1, ...bot.inventory.items().map((i) => weaponPower(i.name)))
    const myArmor = ['head', 'torso', 'legs', 'feet'].reduce((a, d) => a + armorTier(safe(() => bot.inventory.slots[bot.getEquipmentDestSlot(d)]?.name)), 0)
    const theirWeapon = weaponPower(attacker.heldItem?.name)
    const theirArmor = (attacker.equipment || []).reduce((a, i) => a + armorTier(i?.name), 0)
    let score = (personality.fightOrFlight ?? 0.5) +
      emotions.modifiers().aggression * 0.4 +
      (bot.health - 10) / 20 +
      ((myWeapon + myArmor / 2) - (theirWeapon + theirArmor / 2)) / 12
    const record = learning.combat.recordFor(`player:${name}`)
    if (record && record.losses > record.wins) score -= 0.15
    // Skilled players with better gear (or plain better) stand and fight more readily.
    const prof = this.agent.intelligence.combatProfile()
    score += 0.35 * combat.boldness({ own: combat.ownPower(bot), opp: combat.opponentPower(attacker), skill: prof.skill, level: prof.level, health: bot.health })
    return score >= 0.5 ? 'fight' : 'flee'
  }

  /**
   * Instinctive, LLM-free behaviours: fight back, flee, eat.
   * Cheap, instant, and they save LLM calls for interesting decisions.
   * @param {boolean} dryRun only report whether a reflex applies
   */
  reflex (dryRun = false) {
    const { bot, config } = this.agent
    const b = config.behavior
    if (!bot.entity || bot.isSleeping) return null
    // Just hit, and it hasn't registered yet (feelHit). A creeper's hiss is heard all the same.
    if (Date.now() < (this.reactAt || 0) && !(Date.now() - (this.agent.creeperAlert?.at || 0) < 2500)) return null
    const ready = (key, ms = 30000) => Date.now() - (this.reflexCooldowns.get(key) || 0) > ms
    const me = bot.entity.position
    // Only what it actually perceives (or what is right on top of it): a zombie behind a wall isn't a reason to swing.
    const perceived = new Set((safe(() => this.agent.senses.perceive(bot, 12)) || []).filter((p) => p.how !== 'memory').map((p) => p.entity.id))
    const hostiles = Object.values(bot.entities)
      .filter((e) => e.kind === 'Hostile mobs' && e.isValid && e.position.distanceTo(me) < 10 && (perceived.has(e.id) || e.position.distanceTo(me) < 2))
      .sort((a, c) => a.position.distanceTo(me) - c.position.distanceTo(me))
    const th = this.agent.threat()
    const judged = (e) => th.list.find((x) => x.id === e?.id)
    const nearest = hostiles[0]
    const dist = nearest ? nearest.position.distanceTo(me) : Infinity
    const recentlyHurt = Date.now() - (this.agent.lastHurtAt || 0) < 5000
    const make = (reflexKey, thought, emotion, action) => dryRun ? true : { source: 'reflex', reflexKey, thought, emotion, action }
    const social = this.agent.social

    // Shut in somewhere (hide.js): nothing reaches it, so there is nothing to react to, until something does.
    if (bot._hidden) {
      const broken = !hide.stillHidden(bot) || (this.agent.lastHurtAt || 0) > bot._hidden.since + 1500
      if (!broken) return null
      bot._hidden = null
    }
    // It ran a moment ago and they are still on it: running again changes nothing. Shut itself in where it knows how
    // and can; otherwise turn and deal with the one that keeps coming, when that isn't hopeless.
    const ran = bot._escape?.last
    // Chased: it ran and didn't get clear, or it got clear of this very one less than a minute ago and it's back.
    const chasedBy = (id) => Boolean(ran && (!ran.clear ? Date.now() - ran.at < 12000 : Date.now() - ran.at < 45000 && (ran.from === id || ran.nearest?.id === id)))
    const stand = (who, hopeless) => {
      const way = (hopeless || bot.health <= 10 || judged(who)?.danger >= 0.9) ? this.hideWay() : null
      if (way) return make('stand', `Running isn't shaking ${who ? `that ${who.name}` : 'them'}. Shutting myself in.`, 'scared', { name: 'hide', args: { method: way.method } })
      if (who && !hopeless && b.selfDefense) {
        if (!dryRun) this.standAgainst = { id: who.id, until: Date.now() + 60000 } // it sees this one through
        return make('stand', `That ${who.name} just keeps coming. Fine: dealing with it.`, 'determined', { name: 'attackTarget', args: { entityId: who.id, maxSeconds: 15 } })
      }
      return this.hideWay() ? make('stand', "Can't run, can't win this. Shutting myself in.", 'scared', { name: 'hide', args: {} }) : null
    }

    // Surrounded by melee monsters and hurt: go up where they can't follow (if we know the trick and have blocks).
    const melee = hostiles.filter((e) => /zombie|husk|drowned|piglin_brute|vindicator|zoglin|hoglin/.test(e.name) && e.position.distanceTo(me) < 6)
    const blocks = bot.inventory.items().filter((i) => /^(cobblestone|dirt|cobbled_deepslate|netherrack|stone)$/.test(i.name)).reduce((a, i) => a + i.count, 0)
    if (melee.length >= 3 && bot.health <= 12 && blocks >= 3 && this.agent.intelligence.level('survival') >= 2 && ready('pillar', 30000)) {
      return make('pillar', `${melee.length} of them and I'm hurt. Up I go where they can't reach.`, 'scared', { name: 'pillarUp', args: { height: 3 } })
    }

    // A creeper hissing right next to us — even if we can't see it.
    const ca = this.agent.creeperAlert
    if (ca && Date.now() - ca.at < 2500 && ready('creeper', 3000)) {
      const creeper = (ca.id && bot.entities[ca.id]) || Object.values(bot.entities).find((e) => e.name === 'creeper' && e.position.distanceTo(ca.pos) < 4)
      if (creeper) return make('creeper', 'I hear a creeper hissing — get away!', 'scared', { name: 'retreat', args: { entityId: creeper.id, distance: 10 } })
    }

    // Someone is attacking a player we promised to protect.
    const pa = this.agent.protectAlert
    if (pa && Date.now() - pa.at < 8000 && ready(`protect:${pa.attacker}`, 6000)) {
      const attacker = bot.entities[pa.id]
      if (attacker?.isValid && attacker.position.distanceTo(me) < 16 && this.fightOrFlight(attacker) === 'fight') {
        return make(`protect:${pa.attacker}`, `${pa.attacker} is attacking ${pa.victim}, and I said I'd protect them.`, 'angry', { name: 'attackTarget', args: { entityId: attacker.id, maxSeconds: 30 } })
      }
    }

    // A player is attacking us for real (not a single friendly punch): fight back or get away.
    const la = this.agent.lastAttacker
    // Hits in a duel or a hunt under way are the game: gameStep is on it already.
    const inPlay = la && (this.agent.together?.duel.isOpponent(la.name) || (this.agent.together?.hunt.phase === 'hunting' && this.agent.together.hunt.isTarget(la.name)))
    if (la && !inPlay && Date.now() - la.at < 4000) {
      const attacker = bot.entities[la.id]
      const serious = social.isHostile(la.name) || social.t(la.name).hits.length >= 2
      const truce = this.truces.get(la.name)
      const peace = truce && !social.t(la.name).hits.some((h) => h.at > truce) // we made peace and they kept it
      if (!peace && attacker?.isValid && attacker.position.distanceTo(me) < 8 && serious && ready(`pvp:${la.name}`, 4000)) {
        if (this.fightOrFlight(attacker) === 'fight') {
          return make(`pvp:${la.name}`, `${la.name} keeps attacking me — fighting back.`, 'angry', { name: 'attackTarget', args: { entityId: attacker.id, maxSeconds: 30 } })
        }
        return make(`pvp:${la.name}`, `${la.name} is attacking me and I can't win this — getting out of here.`, 'scared', { name: 'retreat', args: { entityId: attacker.id, distance: 20 } })
      }
    }
    // Someone who's hurt us before is closing in with a weapon out: keep our distance unless we're confident.
    const threat = Object.values(bot.players).map((p) => p.entity).find((e) => e && e !== bot.entity &&
      e.position.distanceTo(me) < 5 && social.isHostile(e.username) && !this.agent.together?.inGame(e.username) && e.heldItem && WEAPON.test(e.heldItem.name))
    if (threat && ready('keepAway', 15000) && this.fightOrFlight(threat) === 'flee') {
      return make('keepAway', `${threat.username} is coming at me armed. Not sticking around.`, 'nervous', { name: 'retreat', args: { entityId: threat.id, distance: 14 } })
    }

    // Sized up (threat.js): more than it can take with this gear and health → get away from the worst of it.
    const worst = th.list.filter((x) => x.hostile && x.distance < 12 && bot.entities[x.id]).sort((a, c) => c.danger - a.danger)[0]
    if (worst && th.verdict === 'flee' && ready('flee', 5000)) {
      const many = th.list.filter((x) => x.hostile && x.distance < 12).length
      if (chasedBy(worst.id) && ready('stand', 6000)) { const s = stand(bot.entities[worst.id], many > 1 || worst.danger >= 1.2); if (s) return s }
      return make('flee', many > 1 ? `Too many of them for what I've got — getting out of here.` : `That ${worst.name} is more than I can handle right now — getting away.`, 'scared', { name: 'retreat', args: { entityId: worst.id, distance: 16 } })
    }
    if (nearest && (bot.health <= (this.agent.oneLife?.() ? Math.max(b.fleeHealthBelow + 4, 10) : b.fleeHealthBelow) || (nearest.name === 'creeper' && dist < 5 && judged(nearest)?.verdict !== 'fight')) && ready('flee', 5000)) {
      if (chasedBy(nearest.id) && nearest.name !== 'creeper' && ready('stand', 6000)) { const s = stand(nearest, true); if (s) return s }
      return make('flee', `Too dangerous — getting away from the ${nearest.name}.`, 'scared', { name: 'retreat', args: { entityId: nearest.id, distance: 16 } })
    }
    // Neutral mobs are only fought back against, never engaged just for being close.
    const provoked = recentlyHurt && dist < 5
    const view = judged(nearest)
    // One worth fighting gets dealt with before it lands the first hit; others only when they're right there.
    const reach = view?.verdict === 'fight' ? 4.5 : 2.5
    // One it decided to see through (it kept coming after it walked away): no going back to walking away.
    const committed = Boolean(nearest && this.standAgainst && this.standAgainst.id === nearest.id && Date.now() < this.standAgainst.until && view?.verdict !== 'flee' && view?.verdict !== 'leave')
    if (committed && b.selfDefense && dist < 8 && ready('defend', 5000)) {
      return make('defend', `Finishing that ${nearest.name}.`, 'determined', { name: 'attackTarget', args: { entityId: nearest.id, maxSeconds: 15 } })
    }
    const tooClose = dist < reach && view?.verdict !== 'leave' && view?.verdict !== 'avoid' && !NEUTRAL_MOBS.has(nearest?.name) && !safe(() => this.agent.etiquette.protectedMob(nearest)) // a zombie in an iron farm stays put
    if (b.selfDefense && nearest && (nearest.name !== 'creeper' || view?.verdict === 'fight') && (provoked || tooClose) && ready('defend', 5000)) {
      const why = view?.verdict === 'fight' && !provoked ? `A ${nearest.name} coming at me — I can take it.` : `A ${nearest.name} is attacking me, fighting back!`
      return make('defend', why, 'determined', { name: 'attackTarget', args: { entityId: nearest.id, maxSeconds: 15 } })
    }
    // Not worth a fight (or too much for this gear) and getting close: keep away.
    if (nearest && view?.verdict === 'avoid' && dist < 6 && !recentlyHurt && ready('avoid', 8000)) {
      // Walked off once already and it followed: it will all night. Deal with it (or hide, when it's too much).
      if (chasedBy(nearest.id) && ready('stand', 6000)) { const s = stand(nearest, false); if (s) return s }
      return make('avoid', `Not taking on that ${nearest.name} like this. Keeping my distance.`, 'nervous', { name: 'retreat', args: { entityId: nearest.id, distance: 10 } })
    }
    // Something odd we heard or saw with nobody around: go have a careful look, once it is done with what it's at.
    const inv = this.agent.investigation
    if (!dryRun && inv && !inv.done && config.senses.investigate && Date.now() - inv.at < 60000 && !nearest && ready('investigate', 30000) &&
      !this.agent.tasks.active() && Math.random() < 0.5 + config.mind.curiosity * 0.5) {
      inv.done = true
      this.agent.emotions.stimulate({ fear: 0.05 })
      return make('investigate', `Heard ${inv.reason}. Going to check it out carefully.`, 'nervous', { name: 'moveToBlock', args: { x: inv.pos.x, y: inv.pos.y, z: inv.pos.z, range: 3 } })
    }

    // A snack can wait for the job in hand; too hungry to run can't.
    if (b.autoEat && (!dryRun || bot.food <= 6) && bot.food <= (this.agent.oneLife?.() && bot.health < 18 ? Math.max(b.autoEatBelow, 17) : b.autoEatBelow) && dist > 6 && ready('eat')) {
      const foods = bot.registry.foodsByName
      const hasFood = bot.inventory.items().some((i) => foods[i.name] && !['rotten_flesh', 'spider_eye', 'poisonous_potato', 'pufferfish'].includes(i.name))
      if (hasFood) return make('eat', 'Getting hungry, time for a snack.', this.agent.emotions.dominant().label, { name: 'eatFood', args: {} })
    }
    return null
  }

  async decide ({ upcoming } = {}) {
    const agent = this.agent
    const { log, executor, config, emotions } = agent
    agent.goals.maybePlan() // step back and plan in the background when it's time
    const { messages, tools, options, compact } = this.decisionMessages({ upcoming })
    // One decision at a time: the older question is no use any more, and it would hold this one up in the queue.
    this.asking?.abort()
    this.asking = new AbortController()
    const out = await agent.llm.chat(messages, { schema: config.llm.decisionSchema ? decisionSchema(tools) : undefined, priority: PRIORITY.decision, signal: this.asking.signal, label: 'decision', temperature: config.mind.decisionTemperature ?? undefined })
    // The short system prompt and state a fine-tuned model would get instead (TRAINING.md): kept with each example.
    this.lastExchange = { messages, out, at: Date.now(), short: safe(() => buildTrainedPrompt(agent, executor.describeTools('names'))), compact }
    return this.finishDecision(out, tools, options)
  }

  /** The decision prompt as the model would get it right now (also used to record the code's own decisions). */
  decisionMessages ({ upcoming } = {}) {
    const agent = this.agent
    const { memory, executor, config, social, learning } = agent
    const state = agent.perception.snapshot()
    const tools = executor.availableTools()
    const learned = [...learning.lessons.top(8), ...learning.combat.summary(4)]
    const knowhow = knowledge.relevantFacts([
      memory.goal, state.status.task?.what, state.status.building, Object.keys(state.inventory.items).join(' '),
      Object.keys(state.nearbyBlocks).join(' '), state.nearbyEntities.map((e) => e.name).join(' '), state.world.phase, state.self.dimension,
      state.senses.heard.join(' ')
    ].filter(Boolean).join(' '), 4, agent.knowledgeOpts())
    // What the unusual things in its pockets and in sight are for (itemsense.js): a 2024 model doesn't know a
    // crafter, a trial key or a creaking, and nothing is said about things this version doesn't have.
    const kTier = agent.knowledgeOpts().tier
    const unusual = [
      ...itemsense.unfamiliar(agent.bot.registry, [...Object.keys(state.inventory.items), ...Object.keys(state.nearbyBlocks)], { tier: kTier, max: 3 }),
      ...itemsense.unfamiliarMobs(agent.bot.registry, state.nearbyEntities.map((e) => e.name), { tier: kTier, max: 2 })
    ]
    knowhow.push(...unusual)
    // What it read up on online (research.js) that fits what's going on.
    knowhow.push(...agent.research.relevant([memory.goal, state.status.task?.what, state.server?.sidebar, state.server?.pvpGame, Object.keys(state.nearbyBlocks).join(' '), state.contraptions?.join(' ')].filter(Boolean).join(' '), 3))

    const remembered = agent.longMemory?.forPrompt([memory.goal, state.status.task?.what, state.nearbyEntities.map((e) => e.name).join(' '), Object.keys(state.nearbyBlocks).join(' ')].filter(Boolean).join(' '), 3) || []
    const nudges = []
    if (upcoming) nudges.push(`You are in the middle of ${upcoming.name}(${JSON.stringify(upcoming.args)}). Choose what to do RIGHT AFTER it finishes (assume it works).`)
    const streak = memory.failureStreak()
    if (streak >= 2) nudges.push(`Your last ${streak} actions failed. Change your approach (different action, target or location).`)
    if (!memory.goal) nudges.push('You have no current goal: pick a sensible one based on your ambitions and situation.')
    if (agent.bot._hidden) nudges.push(hide.describe(agent.bot._hidden))
    const carried = Object.entries(state.inventory.items).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([n, c]) => `${c} ${n}`)
    nudges.push(`Before gathering or crafting anything, check what you already carry: ${carried.join(', ') || 'nothing'}.`)
    // The best concrete options right now, worked out in code (strategy.js): a small model picks better than it invents.
    const options = agent.strategyOptions()
    // Now that the options are known: the places that go with them (the chest with iron for the iron pickaxe).
    const known = safe(() => recall.pick(agent.recallView({ options, step: agent.goals?.current?.steps?.[agent.goals.current.now]?.text })))
    if (known) { state.places = known.lines; state.alsoRemember = known.else }
    if (options.length) nudges.push(`Good options right now (worked out for you):\n${strategy.describe(options).join('\n')}\nIf one fits, answer "choose" with its number (its action is filled in for you). Otherwise "choose": 0 and your own action.`)
    // What it learned before in situations like this (experience.js): about the options and what it was just doing.
    const tried = [...options.map((o) => o.action), ...memory.actions.slice(-2).map((a) => ({ name: a.action, args: a.args }))]
    const learnedHere = safe(() => agent.experience.advice(tried, this.situation(), 3)) || []
    if (learnedHere.length) nudges.push(`From experience:\n${learnedHere.map((l) => `- ${l}`).join('\n')}`)
    const lastThought = memory.actions.at(-1)?.thought
    if (lastThought) nudges.push(`Your previous thought: "${lastThought}" Stay on your plan and keep your goal text the same unless something changed.`)

    // The short description of the moment (observe.js) a fine-tuned model reads: also kept with every recorded
    // example, so the bot's decisions, the code's and recordings of a person's play all teach the same format.
    const step = agent.goals?.current?.steps?.[agent.goals.current.now]?.text || null
    const compact = safe(() => observe.compact({ ...state, status: { ...state.status, threats: state.status.threats } }, { coords: agent.coordsKnown(), options: strategy.describe(options), step })) || ''
    if (config.llm.trained) {
      const messages = [
        { role: 'system', content: buildTrainedPrompt(agent, executor.describeTools('names')) },
        { role: 'user', content: `${compact}\n${unusual.length ? `Know: ${unusual.join(' | ')}\n` : ''}${upcoming ? `You are in the middle of ${upcoming.name}(${JSON.stringify(upcoming.args)}): choose what comes right after it.\n` : ''}Choose your next action.` }
      ]
      return { messages, tools, options, compact }
    }
    const messages = [
      { role: 'system', content: buildDecisionPrompt(agent, executor.describeTools(usesCompactPrompt(config))) },
      {
        role: 'user',
        // Slow-changing parts first, the state last (and inside it, what changes every second last): Ollama re-reads
        // only from the first thing that differs from the previous decision, so this keeps most of it cached.
        content: `People you know (online):\n${social.peopleSummary(state.onlinePlayers.slice(0, 6)) || '- nobody else is online'}\n\n` +
          `What you've learned from experience:\n${learned.map((l) => `- ${l}`).join('\n') || '- nothing yet'}\n\n` +
          `${remembered.length ? `Things you remember (from earlier):\n${remembered.map((l) => `- ${l}`).join('\n')}\n\n` : ''}` +
          `Minecraft know-how that might matter now:\n${knowhow.map((l) => `- ${l}`).join('\n') || '- (nothing in particular)'}\n\n` +
          `Current state:\n${JSON.stringify(stableFirst(pruneState(agent.promptState(state)) || {}))}\n\n` +
          `${nudges.join('\n')}\nChoose your next action.`
      }
    ]
    return { messages, tools, options, compact }
  }

  /** Turn the model's answer into a decision (and let goals, feelings and tasks hear about it). */
  finishDecision (out, tools, options = []) {
    const agent = this.agent
    const { log, memory, config, emotions } = agent
    const decision = {
      source: 'llm',
      thought: String(out.thought || '').slice(0, 300),
      emotion: EMOTIONS.includes(out.emotion) ? out.emotion : 'calm',
      emotionIntensity: clampInt(out.emotionIntensity, 1, 10, 5),
      action: { name: String(out.action?.name || ''), args: isPlainObject(out.action?.args) ? out.action.args : {} }
    }
    decision.next = (Array.isArray(out.next) ? out.next : []).slice(0, 2)
      .map((n) => ({ name: String(n?.name || ''), args: isPlainObject(n?.args) ? n.args : {} }))
      .filter((n) => tools.includes(n.name) && n.name !== decision.action.name && !['attackTarget', 'chatMessage'].includes(n.name) && Object.keys(n.args).length > 0)
    // A Mindcraft command instead of an action (models trained for Mindcraft): its counterpart here.
    // (With Ollama's JSON mode such a model still writes JSON, but puts "!collectBlocks(...)" in some text field.)
    const mc = out.mindcraft || (!tools.includes(decision.action.name) && Object.values(out).filter((v) => typeof v === 'string').map((v) => mindcraft.find(v)).find(Boolean))
    if (mc) {
      const a = mindcraft.toAction(mc, agent.mindcraftLookup())
      if (a) { decision.action = a; decision.mindcraft = `!${mc.name}` } else log.warn(`The model answered with a Mindcraft command (!${mc.name}) that has no counterpart here.`)
    }
    // It picked one of the options: take that option's ready action (vetted, arguments filled in).
    const pickN = Number(out.choose)
    if (Number.isInteger(pickN) && pickN >= 1 && options[pickN - 1]) {
      decision.action = { ...options[pickN - 1].action }
      decision.chosen = options[pickN - 1].id
    }
    if (!tools.includes(decision.action.name)) {
      memory.addEvent('error', `You tried to use "${decision.action.name}", which is not an available action.`)
      if (options[0]) { // the best option instead of standing around
        log.warn(`LLM chose invalid action "${decision.action.name}"; doing the best option instead: ${options[0].action.name}.`)
        decision.action = { ...options[0].action }
        decision.chosen = options[0].id
      } else {
        log.warn(`LLM chose invalid action "${decision.action.name}"; waiting instead.`)
        decision.action = { name: 'wait', args: { seconds: 2 } }
      }
    }
    agent.goals.onDecision(out) // progress, detours, changed minds
    emotions.fromLabel(decision.emotion, decision.emotionIntensity)
    agent.tasks.onLlmUpdate(out.taskUpdate)
    if (config.logging.logThoughts) log.mind(`[${decision.emotion} ${decision.emotionIntensity}/10] ${decision.thought}`)
    return decision
  }
}

// ===========================================================================
// Agent — connection lifecycle and wiring
// ===========================================================================

class Agent {
  constructor (config, log) {
    this.config = config
    this.baseConfig = JSON.parse(JSON.stringify(config)) // config.json values, for "!set <key> reset"
    this.log = log
    this.personality = loadPersonality(config.personality, log)
    this.memory = new Memory(config)
    this.llm = new OllamaClient(config, log)
    this.bot = null
    this.dead = false
    this.shuttingDown = false
    this.reconnectAttempts = 0
    this.intervals = []
    this.recentFallSpeed = 0
    this.lastAttacker = null

    // Long-term state survives restarts and reconnects.
    this.emotions = new EmotionEngine(() => this.config.emotions, () => this.personality)
    this.learning = new Learning(this)
    const saved = this.learning.data
    this.social = new SocialModel(this, saved.social)
    this.tasks = new TaskManager(this, saved.tasks)
    this.intelligence = new Intelligence(() => this.config.intelligence, saved.intelligence)
    // What kind of fighter it is, for the fight loop (intelligence.combatProfile).
    this.intelligence.fighter = () => ({ mainWeapon: this.mainWeapon(), spearTricks: this.intelligence.knowledgeTier() >= 5 || Boolean(this.knownFacts?.has(SPEAR_FACT)), spearTrying: Boolean(this.spearPractice?.trying), spearHits: this.spearPractice?.hits || 0 })
    this.parkour = new ParkourSkill(this, saved.parkour)
    this.longMemory = new LongTermMemory(this, saved.memories)
    this.recipes = new RecipeBook(this, saved.recipes)
    this.sessionStart = Date.now()
    this.memory.long = this.longMemory
    this.senses = new Senses(this)
    // Chests remembered by older versions carry over.
    const legacy = !saved.chests && Array.isArray(saved.containers)
      ? { records: Object.fromEntries(saved.containers.map((c) => [`${c.x},${c.y},${c.z}`, { ...c, lastSeen: c.seenAt, openers: {}, history: [] }])) }
      : saved.chests
    this.containers = new ContainerIntel(this, legacy)
    // Its mental map: home, bed, deaths, and the blocks it put down (whether it remembers each depends on skill).
    this.etiquette = new Etiquette(this, saved.etiquette)
    this.research = new Research(this, saved.research) // reading up online (Master and Impossible only)
    this.network = new Network(this)
    this.experience = new Experience(saved.experience) // what worked where, and requests it learned to do (experience.js)
    this.spearPractice = new (require('./spear').Practice)(saved.spear) // trying a spear out, and how that's going (spear.js)
    this.activity = new Activity() // what the players around it are doing (activity.js)
    this.whereabouts = new Whereabouts() // where the other players were last (whereabouts.js)
    this.places = new Places(saved.places, () => Math.min(0.98, 0.35 + 0.1 * (this.intelligence?.level('survival') ?? 3)))
    this.knownFacts = new Set(saved.knownFacts || []) // facts above its level it has learned
    // Reading the world while it plays (understand.js): rules it learned the hard way stay learned.
    this.understood = new Set(saved.understood || [])
    this.runs = saved.runs || null // one-life runs: the current one and how the earlier ones ended
    this.mind = new understand.Mind({
      tier: () => this.intelligence.knowledgeTier(),
      learned: this.understood,
      careful: () => this.careful(),
      say: (th) => this.onThought(th),
      onLearn: () => this.learning.markDirty()
    })
    this.reflexes = new Reflexes(this, saved.reflexes)
    this.goals = new Goals(this, saved.goals)
    this.viewer = new BotViewer(this)
    this.voice = new Voice(this)
    this.svc = new VoiceChat(this) // Simple Voice Chat: talk and listen in the game's proximity voice
    this.svc.on('utterance', (u) => this.voice.heardInGame(u).catch(() => {}))
    this.memory.goals = this.goals
    this.learnedItems = new Set(saved.learnedItems || []) // recipes it worked out itself
    this.builder = { current: saved.building?.current || null, history: saved.building?.history || [], owner: config.server.username }
    if (saved.obeyPlayers) this.config.obedience.players = { ...saved.obeyPlayers, ...this.config.obedience.players }
    this.emotions.load(saved.emotions)
    this.runtimeAdmins = saved.admins || []
    this.settingOverrides = {}
    for (const [key, value] of Object.entries(saved.settings || {})) {
      if (key === 'mind.instructions' && Array.isArray(value)) { this.config.mind.instructions = value; this.settingOverrides[key] = value; continue }
      const parsed = parseSetting(key, value)
      if (parsed.error) continue
      setPath(this.config, key, parsed.value)
      this.settingOverrides[key] = parsed.value
    }
    if (Object.keys(this.settingOverrides).length) log.info(`In-game settings restored: ${Object.keys(this.settingOverrides).join(', ')}`)
    // The modes, the manhunt, duels, living with others and promises for later (together.js).
    this.together = new Together(this, { play: saved.play, hunt: saved.hunt, duels: saved.duels, household: saved.household, standing: saved.standing, barter: saved.barter, joint: saved.joint })
  }

  /** What the bot knows right now (for knowledge lookups and prompts). */
  knowledgeOpts () {
    return { tier: this.intelligence.knowledgeTier(), known: this.knownFacts, learnedItems: this.learnedItems }
  }

  /**
   * Learn from experience or from being told: facts above its level can stick.
   * @param {string} text what happened / what someone said
   * @param {string} from where it came from (for the memory note)
   */
  learnFacts (text, from, chance = 0.4) {
    if (!this.config.intelligence.learn) return
    if (/\b(is now set to|gamerule|has been (set|changed) to|set the (time|weather|difficulty))\b/i.test(text)) return // what a command answers teaches nothing
    this.reflexes?.learnFromText(text, from)
    // "just dig down and put a block over your head": a way of hiding it didn't know (hide.js).
    const trick = hide.learnFromText(text)
    if (trick && !hide.knows(trick, this.intelligence.level('survival'), this.places.tricks)) {
      this.places.tricks.push(trick)
      this.memory.addEvent('learned', `${from ? `${from} told you` : 'You learned'} a way to get safe when you can't run: ${hide.METHODS[trick].text}.`)
      this.learning.markDirty()
    }
    // "stand between two blocks and mine one side at a time": a way of digging it didn't know (mining.js).
    const dig = mining.learnFromText(text)
    if (dig && !mining.knows(dig.slice(5), this.intelligence.level('knowledge'), this.places.tricks)) {
      this.places.tricks.push(dig)
      const p = mining.WAYS[dig.slice(5)] || mining.LAYOUTS[dig.slice(5)]
      this.memory.addEvent('learned', `${from ? `${from} told you` : 'You learned'} a way of mining: ${p.label}.`)
      this.learning.markDirty()
    }
    // "press f3 to see your coords": the words-based fact matching can't see "f3", so check it directly.
    if (!this.knownFacts.has(F3_FACT) && /\bf3\b/i.test(text) && /coord|position|where|debug|xyz/i.test(text)) {
      this.knownFacts.add(F3_FACT)
      this.memory.addEvent('learned', `${from ? `${from} told you` : 'You learned'}: F3 shows your coordinates. Now you always know where you are.`)
      this.learning.markDirty()
    }
    // Someone explaining what a spear is for (the swaps, the charge from a horse): from then on it knows.
    if (!this.knownFacts.has(SPEAR_FACT) && /\b(spear|lance)s?\b/i.test(text) && /(reach|lunge|attribute)[ -]?swap|swap(ping)? (to|from|with)|(on|from) (a |your |the )?(horse|camel|mount)|mounted|while riding/i.test(text)) {
      this.knownFacts.add(SPEAR_FACT)
      this.memory.addEvent('learned', `${from ? `${from} told you` : 'You learned'} what a spear is good for: swapping to it for the reach or the lunge, and charging with it from a horse.`)
      this.spearPractice?.noteInterest(0.2, 'tricks') // knowing what it's for makes it worth a try
      this.learning.markDirty()
    }
    // Someone talking the spear up, or telling it to try one: that sticks, and a curious bot may act on it.
    if (/\b(spear|lance)s?\b/i.test(text) && /\b(try|make|craft|use|using|get|should|fun|good|great|strong|underrated|love|like|main)\b/i.test(text) && !/\b(don'?t|never|bad|useless|trash|worst|weak)\b/i.test(text)) {
      if (this.spearPractice?.noteInterest(0.2, `told:${from || 'someone'}`)) this.learning.markDirty()
    }
    for (const f of knowledge.learnFrom(text, this.knowledgeOpts(), chance)) {
      this.knownFacts.add(f.keys)
      this.intelligence.addXp('knowledge', 2)
      this.memory.addEvent('learned', `You learned something${from ? ` (from ${from})` : ''}: ${f.text}`)
      this.log.info(`Learned a fact${from ? ` from ${from}` : ''}: ${f.text.slice(0, 80)}...`)
      this.learning.markDirty()
    }
  }

  /**
   * How much danger the bot is in right now — drives how it types and whether it fidgets.
   * @returns {{ level: 'none'|'medium'|'high', reason: string }}
   */
  dangerInfo () {
    const bot = this.bot
    if (!bot?.entity || this.dead) return { level: 'none', reason: '' }
    const me = bot.entity.position
    const current = this.executor?.current?.name
    if (bot._hidden && hide.stillHidden(bot) && Date.now() - (this.lastHurtAt || 0) > 3000) return { level: 'none', reason: '' } // shut in: nothing reaches it
    if (current === 'attackTarget' || current === 'retreat') return { level: 'high', reason: current === 'retreat' ? 'running away from something' : 'in the middle of a fight' }
    const one = this.oneLife()
    if (bot.health <= (one ? 9 : 6)) return { level: 'high', reason: `${one ? 'far too low for one life' : 'almost dead'} (${Math.round(bot.health)}/20 health)` }
    if (Date.now() - (this.lastHurtAt || 0) < 3000) return { level: 'high', reason: 'just got hit' }
    const feet = bot.blockAt(me)
    if (feet && /lava|fire/.test(feet.name)) return { level: 'high', reason: 'burning' }
    let medium = null
    // Players who've hurt us: by being there.
    for (const e of Object.values(bot.entities)) {
      if (e === bot.entity || !e.position || e.type !== 'player' || !this.social.isHostile(e.username)) continue
      const d = e.position.distanceTo(me)
      if (d < 6) return { level: 'high', reason: `${e.username} is right next to you` }
      if (d < 14) medium = `${e.username} is nearby`
    }
    // Creatures: by what they could actually do to it (a zombie against full iron is no emergency), and only ones it perceives.
    const th = this.threat()
    const close = th.list.filter((x) => x.hostile && x.distance < 6).sort((a, b) => b.danger - a.danger)[0]
    if (th.verdict === 'flee' || (close && close.danger >= 0.25)) return { level: 'high', reason: close ? `a ${close.name} is right next to you` : 'too many monsters around' }
    const near = th.list.find((x) => x.hostile && x.distance < 14)
    if (!medium && near) medium = `a ${near.name} is nearby`
    if (medium || bot.health <= (one ? 13 : 10)) return { level: 'medium', reason: medium || 'low on health' }
    return { level: 'none', reason: '' }
  }

  dangerLevel () { return this.dangerInfo().level }

  /**
   * Learning by watching: seeing a player mine, build, farm or fight teaches a little (practice in that skill, a fact
   * that fits what they did now and then, and where the ore or trees they worked were). More when they said "watch
   * me" (a study task) and it's standing there looking. Once a minute per player and activity.
   */
  learnFromWatching (state) {
    if (!this.config.intelligence.learn) return
    const WATCH = {
      mining: ['survival', (d) => `mining ${d} ore pickaxe tool tiers level depth`], chopping: ['survival', () => 'wood logs axe trees planks'],
      farming: ['survival', (d) => `farming farm crops seeds water hoe wheat ${d}`], building: ['building', (d) => `building house walls roof ${d} blocks`],
      fighting: ['combat', (d) => `combat fight sword shield critical hit ${d}`]
    }
    this.watched ||= new Map()
    const me = this.bot.entity.position
    const dim = String(this.bot.game?.dimension)
    const studying = this.tasks.active?.()?.plan?.study
    for (const e of state.nearbyEntities || []) {
      if (e.kind !== 'player' || e.perceived || !e.doing) continue
      const a = this.activity.of(e.name)
      const w = a && WATCH[a.label]
      if (!w) continue
      const key = `${e.name}|${a.label}|${a.detail || ''}`
      if (Date.now() - (this.watched.get(key) || 0) < 60000) continue
      this.watched.set(key, Date.now())
      const close = studying === e.name
      this.intelligence.addXp(w[0], close ? 0.8 : 0.3)
      const ent = this.bot.players[e.name]?.entity
      if (ent && ['mining', 'chopping'].includes(a.label) && a.detail) this.places.onSeen(a.detail, ent.position, dim)
      this.learnFacts(w[1](String(a.detail || '').replace(/_/g, ' ')), `watching ${e.name}`, close ? 0.5 : 0.12)
      if (close || !this.watched.has(`note|${key}`) || Date.now() - this.watched.get(`note|${key}`) > 5 * 60000) {
        this.watched.set(`note|${key}`, Date.now())
        this.memory.addEvent('watch', `You watched ${e.name} ${describeActivity(a)}${close ? ' (they were showing you)' : ''}.`)
      }
      void me
    }
  }

  /** Remember where it sees the others. Only ones it recognises: a shape it can't name could be anyone. */
  notePlayers () {
    const dim = String(this.bot.game?.dimension)
    for (const p of this.senses.perceive(this.bot, 128)) {
      if (p.entity?.type === 'player' && p.entity.username && p.identified && p.how !== 'memory') this.whereabouts.note(p.entity.username, p.entity.position, dim)
    }
  }

  /** Where to go looking for a player who is out of range (seen or told in the last minutes), or null. */
  whereIs (name) { return this.whereabouts.of(name, String(this.bot?.game?.dimension)) }

  /** What it sees right now goes on its mental map: only what's really in sight, not remembered or heard. */
  noteSightings (state) {
    const dim = String(this.bot.game?.dimension)
    // Something it has never seen before: it notices, gets curious, and thinks the moment through (whyThinkFull).
    const fresh = []
    if (this.experience.seenKinds.size === 0) { // a brand new save: what's around at the start isn't news
      for (const e of state.nearbyEntities || []) this.experience.firstSight(e.name)
      for (const n of Object.keys(state.nearbyBlocks || {})) this.experience.firstSight(n)
    }
    for (const e of state.nearbyEntities || []) if (!e.perceived && e.kind !== 'item' && e.kind !== 'player' && this.experience.firstSight(e.name)) fresh.push({ name: e.name, mob: true })
    for (const [n, b] of Object.entries(state.nearbyBlocks || {})) if (b.visible !== false && !itemsense.BASIC.test(n) && this.experience.firstSight(n)) fresh.push({ name: n })
    for (const f of fresh.slice(0, 2)) {
      const tier = this.knowledgeOpts().tier
      const what = f.mob ? itemsense.mobFact(this.bot.registry, f.name, tier) : itemsense.about(this.bot.registry, f.name, { tier })
      this.memory.addEvent('new', `First time you see ${f.mob ? 'a ' : ''}${f.name.replace(/_/g, ' ')}. ${what || "You don't know what it is."}`)
      this.emotions.fromLabel?.('curious', 5)
      this.brain && (this.brain.newThingAt = Date.now())
      this.log.info(`New to it: ${f.name}.`)
    }
    for (const [name, b] of Object.entries(state.nearbyBlocks || {})) if (b?.nearest && b.visible !== false) this.places.onSeen(name, b.nearest, dim)
    // Tables, furnaces, anvils... it comes across (its own or not): where they stand is worth knowing.
    for (const [name, b] of Object.entries(state.nearbyBlocks || {})) if (b?.nearest && b.visible !== false && USABLE.test(name)) this.places.onStation(name, b.nearest, dim)
    for (const e of state.nearbyEntities || []) if (e.position && !e.perceived && e.kind !== 'player' && e.kind !== 'item' && !e.leaveAlone) this.places.onSeen(e.name, e.position, dim, { entity: true })
  }

  /** What recall.js picks from: everything it remembers, where it is, and what the moment is about. */
  recallView (extra = {}) {
    const { bot, goals, tasks, memory } = this
    const job = this.brain?.obtain
    return {
      places: this.places,
      containers: this.containers,
      dim: String(bot.game?.dimension),
      me: bot.entity.position,
      coords: this.coordsKnown(),
      goal: memory.goal,
      step: goals?.current?.steps?.[goals.current.now]?.text,
      task: tasks.active?.()?.description,
      job: job ? { item: job.item, step: job.pending } : null,
      inv: inventorySummary(bot),
      free: bot.inventory.emptySlotCount(),
      food: bot.food,
      health: bot.health,
      phase: timePhase(bot.time.timeOfDay),
      ...extra
    }
  }

  /** Twice a second: where it is now goes on the trail (trail.js). Carried by a glider or flying it isn't walking a way. */
  trailTick () {
    const bot = this.bot
    const trail = this.places?.trail
    if (!bot?.entity || !trail || this.config.behavior.rememberTrail === false) return
    const e = bot.entity
    const at = this._trailAt
    const dim = String(bot.game?.dimension)
    if (this.dead || e.elytraFlying || bot.game?.gameMode === 'spectator' || (bot.game?.gameMode === 'creative' && !e.onGround && !e.isInWater)) { if (at) trail.lift(); this._trailAt = null; return }
    if (at && at.dim === dim && Math.hypot(e.position.x - at.x, e.position.y - at.y, e.position.z - at.z) < 0.5) return
    this._trailAt = { x: e.position.x, y: e.position.y, z: e.position.z, dim }
    trail.step(e.position, dim, { sky: openSky(bot) })
  }

  /** Does it see this player (and who they are) right now? */
  seesPlayer (e) { return Boolean((safe(() => this.senses.perceive(this.bot, 48)) || []).some((x) => x.entity === e && x.how !== 'memory')) }

  /**
   * Who put what where (places.js, handiwork.js): what it sees other players put down and take out, what it digs
   * itself (what it puts down comes through the actions), and what isn't there any more.
   */
  watchBlocks (bot) {
    const dim = () => String(bot.game?.dimension)
    const half = (b) => { const p = safe(() => b?.getProperties?.()) || {}; return p.half === 'upper' || p.part === 'head' } // the other half of a door or bed
    // Behind its back, but close enough to hear, and nobody else is near: whoever stands there did it.
    const heard = (e, pos) => !e.crouching && bot.entity && pos.distanceTo(bot.entity.position) <= 16 &&
      !Object.values(bot.players).some((p) => p.entity && p.entity !== e && p.entity !== bot.entity && p.entity.position.distanceTo(pos) < 10)
    this.activity.onWork = (who, did, name, pos, block) => {
      const e = bot.players[who]?.entity
      if (!e || half(block) || !(this.seesPlayer(e) || heard(e, pos))) return
      if (did === 'built') this.places.onOthers(who, name, pos, dim())
      else this.places.handiwork.dug(who, name, pos, dim())
    }
    // The library hands over the air that is left; what stood there is in the block update just before it.
    let cleared = null
    bot.on('diggingCompleted', (b) => { if (cleared && b?.position?.equals(cleared.position)) this.places.handiwork.dug('me', cleared.name, cleared.position, dim()) })
    bot.on('blockUpdate', (was, is) => {
      if (!was || !is || was.name === is.name || is.boundingBox !== 'empty' || /^(air|cave_air|void_air|water|lava)$/.test(was.name) || !bot.entity) return
      cleared = was.boundingBox === 'block' ? { name: was.name, position: is.position } : null
      if (is.position.distanceTo(bot.entity.position) > 32) return
      this.places.onGone(was.name, is.position, dim())
      if (/_ore$|ancient_debris|_log$|_stem$/.test(was.name)) this.takenSoon(was.name, is.position, dim())
      if (/chest|barrel|shulker_box/.test(was.name)) this.containers.gone(is.position)
    })
  }

  /** An ore or a log is gone: a moment later (a tree goes log by log) it sees whether any of it is left there. */
  takenSoon (name, pos, dim) {
    const kind = sightKind(name)
    this._taken ||= new Map()
    if (!kind) return
    if (this._taken.has(kind)) clearTimeout(this._taken.get(kind))
    this._taken.set(kind, setTimeout(() => {
      this._taken.delete(kind)
      const bot = this.bot
      if (!bot?.entity || String(bot.game?.dimension) !== dim) return
      const ids = bot.registry.blocksArray.filter((b) => sightKind(b.name) === kind).map((b) => b.id)
      // What it can see from here, or what lies open close to where it saw some (the same measure mineBlock's knownOre
      // goes by: the one behind its back is still known). Not what is hidden in the rock.
      safe(() => this.places.onTaken(name, pos, dim, (spot) => {
        const at = new Vec3(spot.x, spot.y, spot.z)
        if (ids.includes(bot.blockAt(at, false)?.type)) return at
        return bot.findBlocks({ point: at, matching: ids, maxDistance: SIGHT_MERGE, count: 24 }).find((p) => p.distanceTo(at) <= 12 ? openSide(bot, p) : this.senses.canSeeBlock(bot, p)) || null
      }))
    }, 1500))
    this._taken.get(kind).unref?.()
  }

  /** Chests, beds, doors, signs, tables standing around: noted once it sees them, whoever's they are. */
  noteThings (around = null) {
    const { bot, places, senses } = this
    this._thingIds ||= bot.registry.blocksArray.filter((b) => NOTABLE.test(b.name)).map((b) => b.id)
    const dim = String(bot.game?.dimension)
    let looks = 0
    for (const p of bot.findBlocks({ matching: this._thingIds, count: 40, ...(around ? { point: around, maxDistance: 8 } : { maxDistance: 16 }) })) {
      const b = bot.blockAt(p)
      const known = b && places.landmarks.thingAt(p, dim)
      if (!b || (known && known.name === b.name)) { if (known) known.at = Date.now(); continue }
      const pr = safe(() => b.getProperties()) || {}
      if (pr.half === 'upper' || pr.part === 'head' || ++looks > 12 || !senses.canSeeBlock(bot, p)) continue
      places.landmarks.onThing(b.name, p, dim, { by: null, label: /_sign$/.test(b.name) ? signText(b).slice(0, 60) : '' })
    }
  }

  /** Tables, furnaces, chests, beds it knows of here: its own and others', with the way there in words. */
  standingThings () {
    const { places, bot } = this
    if (!places || !bot?.entity) return []
    const me = bot.entity.position
    const dim = String(bot.game?.dimension)
    const seen = new Set()
    const out = []
    for (const [p, mine] of [...(places.placed || []).map((p) => [p, true]), ...(places.stations || []).map((p) => [p, Boolean(p.mine)])]) {
      const k = `${p.x},${p.y},${p.z}`
      if (p.dim !== dim || seen.has(k)) continue
      seen.add(k)
      out.push({ name: p.name, mine, distance: Math.hypot(p.x - me.x, p.y - me.y, p.z - me.z), where: places.directions(p, me, { coords: this.coordsKnown() }) })
    }
    return out
  }

  /** Out with someone ("go mining with me"): a hand with what they are at, right beside them, or null (then it just goes along). */
  workBeside (name) {
    const { bot, executor } = this
    const e = bot.players[name]?.entity
    const a = this.activity?.of(name)
    if (!a || !e || !bot.entity || e.position.distanceTo(bot.entity.position) > 10 || !['mining', 'chopping'].includes(a.label)) return null
    const p = helpPlan(a)
    if (!p || !executor.availableTools().includes(p.name)) return null
    return { name: p.name, args: { ...p.args, count: 3, maxDistance: 8 }, why: `${a.label} next to ${name}` }
  }

  /** The facts a chat reply can draw on (chatcontext.factsBlock): where, what it carries and does, the speaker, places. */
  chatView (speaker, message = '') {
    const { bot, memory, tasks, goals } = this
    const s = this.perception?.latest
    if (!bot?.entity || !s) return {}
    const me = bot.entity.position
    const sp = bot.players[speaker]?.entity
    const dirTo = (p) => { const b = require('./places').bearing(me, p); return `${b.dir}` }
    const seen = safe(() => this.senses.perceive(bot, 48)) || []
    const visible = sp ? seen.some((x) => x.entity === sp && x.how !== 'memory') : false
    const step = goals?.current?.steps?.[goals.current.now]?.text
    const t = tasks.active?.()
    // "Whose chest is that?": anyone would look over to where they stand.
    const speakerPos = sp && (visible || sp.position.distanceTo(me) <= 16) ? sp.position : null
    if (speakerPos && /\b(this|that|these|those|here|there|whose)\b/i.test(message)) safe(() => this.noteThings(speakerPos))
    const others = Object.values(bot.players).filter((p) => p.entity && p.username !== speaker && p.username !== bot.username && p.entity.position.distanceTo(me) < 24)
      .map((p) => ({ name: p.username, activity: describeActivity(this.activity?.of(p.username)) }))
    return {
      where: { dim: String(bot.game?.dimension || 'overworld').replace('minecraft:', ''), biome: s.world?.biome, coords: this.coordsKnown() ? { x: Math.floor(me.x), y: Math.floor(me.y), z: Math.floor(me.z) } : null, layout: s.layout },
      time: { phase: s.world?.phase, day: bot.time?.day, raining: s.world?.raining },
      health: bot.health,
      food: bot.food,
      speaker: { name: speaker, ...(sp ? { distance: sp.position.distanceTo(me), direction: dirTo(sp.position), visible } : {}), holding: sp && visible ? sp.heldItem?.name : undefined, activity: sp && visible ? describeActivity(this.activity?.of(speaker)) : undefined },
      others,
      inventory: s.inventory.items,
      equipment: s.equipment,
      doing: {
        action: this.executor?.current?.name,
        task: t ? `${t.from}: ${t.description}${t.progress ? ` (${t.progress})` : ''}` : null,
        job: this.brain?.obtain ? `getting ${this.brain.obtain.count} ${this.brain.obtain.item.replace(/_/g, ' ')}` : this.brain?.seek ? `looking for ${this.brain.seek.label}` : null,
        goal: memory.goal,
        step,
        queued: (tasks.queued?.() || []).slice(0, 3).map((q) => `${q.description} for ${q.from}`)
      },
      places: safe(() => recall.forChat(this.recallView({ speaker, speakerPos }), message)) || [],
      things: /\b(?:where|have|got|any|how (?:many|much)|need|your|spare|left)\b/i.test(message) ? (safe(() => chatcontext.thingFacts(bot.registry, message, { inventory: s.inventory.items, stored: this.containers?.stored?.() || {}, placed: this.standingThings() })) || []).map((f) => f.line) : [],
      reading: safe(() => this.mind?.reading(4)) || [],
      thoughts: safe(() => this.mind?.recent(3).map((t) => t.text)) || [],
      notes: [this.spearPractice?.describe(), ...(safe(() => this.together?.notesFor(speaker)) || [])].filter(Boolean),
      directions: safe(() => chatcontext.whereLines(message, this.places, { me, speakerPos: sp && visible ? sp.position : null, dim: String(bot.game?.dimension), coords: this.coordsKnown(), speaker })) || [],
      lastTalk: (() => { const lt = this.social.profile(speaker).lastTalk; return lt && Date.now() - lt.at > 5 * 60000 ? { ...lt, when: ago(lt.at) } : null })(),
      // What it did lately and why, for "why did you do that?" / "what happened?".
      recent: memory.actions.slice(-5).filter((a) => a.action !== 'wait').map((a) => {
        const main = ['blockType', 'itemName', 'playerName', 'ore', 'crop', 'animal'].map((k) => a.args?.[k]).find(Boolean)
        return `${a.action}${main ? ` ${main}` : ''} ${a.ok ? 'worked' : `failed (${String(a.message || a.code || '').slice(0, 60)})`}${a.thought ? ` — because: ${String(a.thought).slice(0, 80)}` : ''}`
      }),
      tools: this.executor?.availableTools() || []
    }
  }

  /**
   * A task with a plan ended. When the plan came from the model's pick or a remembered request, how it went is learned:
   * a phrase whose action worked is done straight away next time (experience.js).
   */
  onTaskFinished (t, status) {
    if (!t.plan || !t.asked || !['picked', 'learned', 'rule', 'help'].includes(t.planSource)) return
    const ok = status === 'done' || status === 'partial'
    this.experience.learnRequest(t.asked, t.plan, ok)
    if (ok && t.planSource === 'picked') this.log.info(`Learned: "${t.asked}" → ${t.plan.name}. Next time it does that straight away.`)
  }

  /** Finding what a Mindcraft command names (mindcraft.js): the nearest creature, player or block of that kind. */
  mindcraftLookup () {
    const bot = this.bot
    const me = bot.entity?.position
    const nearest = (pred) => Object.values(bot.entities).filter((e) => e !== bot.entity && e.position && pred(e)).sort((a, b) => a.position.distanceTo(me) - b.position.distanceTo(me))[0]
    return {
      entity: (type) => nearest((e) => e.name === type || e.username === type)?.id,
      player: (name) => nearest((e) => e.type === 'player' && e.username?.toLowerCase() === String(name).toLowerCase())?.id,
      block: (type) => {
        const ids = bot.registry.blocksArray.filter((b) => b.name === type || (type === 'log' && b.name.endsWith('_log'))).map((b) => b.id)
        const p = ids.length ? safe(() => bot.findBlock({ matching: ids, maxDistance: 64 })?.position) : null
        return p ? { x: p.x, y: p.y, z: p.z } : null
      },
      here: () => { const p = me?.floored(); return p ? { x: p.x + 1, y: p.y, z: p.z } : null }
    }
  }

  /** Is it playing on one life (mind.hardcore)? On in hardcore worlds unless switched off. */
  oneLife () {
    const h = this.config.mind?.hardcore
    if (h === true || h === 'on') return true
    if (h === false || h === 'off') return false
    return Boolean(this.bot?.game?.hardcore)
  }

  /**
   * The one-life run it is on (begun when needed), or null when it isn't playing that way or has nothing left to
   * play with (a spectator after dying in a hardcore world).
   */
  run () {
    if (!this.oneLife() || this.dead || this.bot?.game?.gameMode === 'spectator') return null
    this.runs ||= { past: [], best: null }
    if (!this.runs.current) {
      this.runs.current = { n: (this.runs.past.at(-1)?.n || 0) + 1, startedAt: Date.now(), playedMs: 0, startDay: this.bot?.time?.day ?? null }
      this.log.info(`One life: run ${this.runs.current.n} begins.`)
      this.learning.markDirty()
    }
    return this.runs.current
  }

  /** Time alive counts while it is in the world, not while the bot is switched off. */
  runTick () {
    if (!this.bot?.entity) return
    const run = this.run()
    const now = Date.now()
    if (run) run.playedMs += Math.min(2000, now - (this._runTickAt || now))
    this._runTickAt = now
  }

  /** It died: on one life that is the run, failed. What ended it and how long it lasted is kept. */
  endRun (cause) {
    const run = this.runs?.current
    if (!run || !this.oneLife()) return null
    const minutes = Math.round(run.playedMs / 60000)
    const days = run.startDay != null && this.bot?.time?.day != null ? Math.max(0, this.bot.time.day - run.startDay) : null
    const done = { n: run.n, cause: String(cause || 'unknown causes').replace(this.bot?.username || '\u0000', 'you').slice(0, 120), minutes, days, at: Date.now() }
    this.runs.past.push(done)
    while (this.runs.past.length > 20) this.runs.past.shift()
    if (!this.runs.best || minutes > this.runs.best.minutes) this.runs.best = { n: run.n, minutes, days }
    this.runs.current = null
    this._runEnded = done
    const text = `Your one-life run ${done.n} is over: ${done.cause}, after ${fmtRun(done)}. That run failed.`
    this.log.warn(text)
    this.memory.addEvent('runFailed', text)
    safe(() => this.emotions.stimulate({ sadness: 0.3 }, 'you lost your one life'))
    this.learning.markDirty()
    return done
  }

  /** Back in the world after a death on one life: a new run where the world gives one, the end where it doesn't. */
  afterRespawn () {
    const done = this._runEnded
    if (!done || this.dead) return
    this._runEnded = null
    if (this.bot?.game?.hardcore || this.bot?.game?.gameMode === 'spectator') {
      this.log.warn('This is a hardcore world: there is no second run here. It can only watch now.')
      this.memory.addEvent('runFailed', 'This world is hardcore: you are a spectator now. There is no second run here.')
      return
    }
    const run = this.run()
    if (run) this.memory.addEvent('runStart', `Run ${run.n} starts from nothing. Last time: ${done.cause}. Not again.`)
  }

  /** One line on the run so far and how earlier ones ended (prompts, !hardcore). */
  runLine () {
    if (!this.oneLife()) return ''
    const run = this.runs?.current
    const past = this.runs?.past || []
    const parts = []
    if (run) parts.push(`Run ${run.n}, ${fmtRun({ minutes: Math.round(run.playedMs / 60000), days: run.startDay != null && this.bot?.time?.day != null ? Math.max(0, this.bot.time.day - run.startDay) : null })} alive.`)
    if (past.length) parts.push(`Earlier runs ended: ${past.slice(-3).map((p) => `${p.cause} (${fmtRun(p)})`).join('; ')}.`)
    if (this.runs?.best && past.length > 1) parts.push(`Best so far: ${fmtRun(this.runs.best)}.`)
    return parts.join(' ')
  }

  /** Does it think twice about anything that could go badly? One life, or simply a careful nature. */
  careful () { return this.oneLife() || (this.config.mind?.riskTolerance ?? 0.5) <= 0.25 }

  /** How much it is willing to risk (mind.riskTolerance), which on one life is next to nothing. */
  risk () {
    const r = this.config.mind?.riskTolerance ?? 0.5
    if (this.oneLife()) return Math.min(r, 0.15)
    return this.together?.risk(r) ?? r
  }

  /** Is fighting this player part of a game right now? 'hunt' | 'duel' | 'rival' | null (together.js). */
  fairGame (name) { return this.together?.fairGame(name) || null }

  /**
   * A thought it just had (understand.Mind): shown in the log, kept as something that happened when it matters, and
   * a reason to think the moment through when it is about a new kind of place or something it just learned.
   */
  onThought (th) {
    const weighty = th.weight >= 3 || th.kind === 'place' || th.kind === 'learned'
    if (weighty) this.log.info(`~ ${th.text}`)
    else this.log.debug(`~ ${th.text}`)
    const now = Date.now()
    if (th.kind === 'learned' || ((th.weight >= 4 || (th.kind === 'place' && th.weight >= 3)) && now - (this._thoughtEventAt || 0) > 15000)) {
      this._thoughtEventAt = now
      this.memory.addEvent(th.kind === 'learned' ? 'learned' : 'noticed', th.text)
    }
    if (th.kind === 'learned' || (th.kind === 'place' && th.weight >= 3)) {
      if (this.brain) this.brain.newThingAt = now
      safe(() => this.emotions.fromLabel?.('curious', 4))
    }
    if (th.kind === 'learned') safe(() => this.intelligence.addXp('survival', 0.5))
  }

  /**
   * How much of each telling block is in sight within a dozen blocks (understand.readScene works from this). Only
   * kinds it can see one of, or stands right next to: a dungeon behind six blocks of rock is not known about.
   */
  sceneCounts () {
    const bot = this.bot
    this._sceneIds ||= bot.registry.blocksArray.filter((b) => understand.SCENE_BLOCKS.test(b.name)).map((b) => b.id)
    const me = bot.entity.position
    const counts = {}
    const firsts = {}
    for (const p of bot.findBlocks({ matching: this._sceneIds, maxDistance: 12, count: 1200 })) {
      const name = bot.blockAt(p, false)?.name
      if (!name) continue
      counts[name] = (counts[name] || 0) + 1
      const f = (firsts[name] ||= [])
      if (f.length < 3) f.push(p)
    }
    const xray = this.intelligence.can('seeThroughWalls', 'senses') && this.config.intelligence.allowXray
    if (this.config.senses.realisticSight !== false && !xray) {
      for (const [name, list] of Object.entries(firsts)) {
        if (!list.some((p) => p.distanceTo(me) <= 3 || safe(() => this.senses.canSeeBlock(bot, p)))) delete counts[name]
      }
    }
    const lava = this.perception?.latest?.nearbyBlocks?.lava
    if (lava && lava.visible !== false) counts.lava = lava.count
    return counts
  }

  /**
   * Twice a second, whatever the body is doing: the ground ahead; and every two seconds the kind of place, what the
   * moment means and what is worth a few steps (understand.js). It waits for nothing and nothing waits for it.
   */
  mindTick () {
    const bot = this.bot
    if (!bot?.entity || this.dead || this.config.mind?.understanding === false || bot.isSleeping) return
    const me = bot.entity.position
    const vel = bot.entity.velocity
    const speed = Math.hypot(vel.x, vel.z)
    const dim = String(bot.game?.dimension || 'overworld')
    this._world ||= understand.worldOf(bot)
    const view = {
      world: this._world,
      me: { x: me.x, y: me.y, z: me.z },
      heading: speed > 0.04 ? { x: vel.x / speed, z: vel.z / speed } : null,
      health: bot.health,
      dim,
      sneaking: Boolean(bot.controlState?.sneak),
      boots: safe(() => bot.inventory.slots[bot.getEquipmentDestSlot('feet')]?.name) || ''
    }
    const s = this.perception?.latest
    const now = Date.now()
    if (s && now - (this._mindWideAt || 0) >= 2000) {
      this._mindWideAt = now
      const layout = s.layout || ''
      const mobs = {}
      for (const e of s.nearbyEntities || []) if (e.kind !== 'item' && e.kind !== 'player' && !e.perceived) mobs[e.name] = (mobs[e.name] || 0) + 1
      const ownStation = safe(() => this.places.knownStations(['crafting_table', 'furnace', 'chest', 'barrel'], me, dim, { maxDist: 16 }).some((e) => e.mine))
      view.cell = `${dim}:${Math.floor(me.x / 48)},${Math.floor(me.z / 48)}`
      view.scene = {
        counts: safe(() => this.sceneCounts()) || {},
        underground: /underground/.test(layout),
        biome: s.world?.biome || '',
        mobs,
        own: Boolean(safe(() => this.places.isHome(me, dim)) || ownStation)
      }
      const held = bot.heldItem
      const effects = Object.values(bot.entity.effects || {}).map((e) => bot.registry.effects?.[e.id]?.name).filter(Boolean).map((n) => n.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase())
      const inv = s.inventory?.items || {}
      view.moment = {
        time: bot.time?.timeOfDay, raining: bot.isRaining, thundering: (bot.thunderState ?? 0) > 0, dim, y: me.y,
        underground: /underground/.test(layout), dark: /dark/.test(layout), outdoors: /^outdoors/.test(layout),
        health: bot.health, food: bot.food, effects, biome: s.world?.biome || '',
        tool: held && held.maxDurability ? { name: held.name, uses: held.maxDurability - (held.durabilityUsed || 0) } : null,
        bedKnown: Boolean(this.places?.bed), bedHeld: Object.keys(inv).some((n) => /_bed$/.test(n)),
        inWater: Boolean(bot.entity.isInWater), digging: Boolean(bot.targetDigBlock), difficulty: bot.game?.difficulty
      }
      const pickRank = Math.max(-1, ...bot.inventory.items().filter((i) => /_pickaxe$/.test(i.name)).map((i) => materialRank(i.name)))
      view.chance = { blocks: s.nearbyBlocks, inv, pickRank, freeSlots: bot.inventory.emptySlotCount(), me: view.me }
    }
    this.mind.observe(view)
  }

  /** What it can tell about breaking the block at pos, from where it stands now (understand.Mind.beforeDig). */
  foreseeDig (pos, { asked = false } = {}) {
    const bot = this.bot
    if (!bot?.entity || this.config.mind?.understanding === false) return null
    this._world ||= understand.worldOf(bot)
    const me = bot.entity.position
    const near = (mob, r) => Object.values(bot.entities).filter((e) => e.name === mob && e.position && e.position.distanceTo(me) <= r).length
    const shriekerId = bot.registry.blocksByName.sculk_shrieker?.id
    const sensorId = bot.registry.blocksByName.sculk_sensor?.id
    const ids = [shriekerId, sensorId].filter((x) => x !== undefined)
    const p = { x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z) }
    const look = this.mind.beforeDig(this._world, p, {
      me: { x: me.x, y: me.y, z: me.z },
      health: bot.health,
      dim: String(bot.game?.dimension || 'overworld'),
      harvest: (name) => { const def = bot.registry.blocksByName[name]; return !def?.harvestTools || bot.inventory.items().some((i) => def.harvestTools[i.type]) },
      needs: (name) => { const def = bot.registry.blocksByName[name]; const n = Object.keys(def?.harvestTools || {}).map((id) => bot.registry.items[id]?.name).filter(Boolean); return (n.find((x) => /^wooden_/.test(x)) || n[0] || 'the right tool').replace(/_/g, ' ') },
      silk: Boolean(bot.heldItem?.enchants?.some((e) => e.name === 'silk_touch')),
      near,
      shriekers: ids.length ? bot.findBlocks({ matching: ids, maxDistance: 9, count: 4 }).length : 0,
      realistic: this.config.senses.realisticSight !== false
    })
    // Someone asked for exactly this: only what would kill it stops it.
    if (asked && look.stop && look.level !== 'deadly') look.stop = false
    return look
  }

  /**
   * The last look before an action that isn't digging: lying in a bed in the Nether, pouring a bucket, hitting
   * something that hits back with friends. Returns an objection ({ code, message }) or null; what it couldn't have
   * known comes back as `unknown`, to be learned once it has happened.
   */
  foresee (decision) {
    const bot = this.bot
    if (!bot?.entity || this.config.mind?.understanding === false || !decision?.action) return null
    const { name, args = {} } = decision.action
    if (name === 'respawn' && this.oneLife()) return { code: 'ONE_LIFE', message: 'You have one life: dying on purpose is never the way out. Dig, climb, build or wait instead.' }
    this._world ||= understand.worldOf(bot)
    const me = bot.entity.position
    const dim = String(bot.game?.dimension || 'overworld')
    const near = (mob, r) => Object.values(bot.entities).filter((e) => e.name === mob && e.position && e.position.distanceTo(me) <= r).length
    const base = { me: { x: me.x, y: me.y, z: me.z }, dim, health: bot.health, near, time: bot.time?.timeOfDay, thundering: (bot.thunderState ?? 0) > 0 }
    const at = () => (['x', 'y', 'z'].every((k) => Number.isFinite(Number(args[k]))) ? { x: Math.floor(Number(args.x)), y: Math.floor(Number(args.y)), z: Math.floor(Number(args.z)) } : null)
    let v = null
    if (name === 'sleepInBed') v = this.mind.beforeUse({ sleep: true }, base)
    else if (name === 'placeBlock' && at()) v = this.mind.beforePlace(this._world, at(), normalizeName(args.blockType), base)
    else if (name === 'activateBlock' && at()) { const p = at(); v = this.mind.beforeUse({ block: this._world.at(p.x, p.y, p.z)?.name || '' }, base) } else if (name === 'useItem') {
      const item = normalizeName(args.itemName)
      const t = String(args.target || '')
      const m = /^(-?\d+)[ ,]+(-?\d+)[ ,]+(-?\d+)$/.exec(t.trim())
      if (/^(water|lava)_bucket$/.test(item)) v = this.mind.beforePlace(this._world, m ? { x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) } : { x: Math.floor(me.x), y: Math.floor(me.y), z: Math.floor(me.z) }, item, base)
      else v = this.mind.beforeUse({ item }, base)
    } else if (name === 'attackTarget' && decision.source !== 'task') {
      const e = bot.entities[Number(args.entityId)]
      const provoked = e && this.lastMobHit && this.lastMobHit.id === e.id && Date.now() - this.lastMobHit.at < 15000
      if (e?.name && e.type !== 'player' && !provoked) v = this.mind.beforeUse({ mob: e.name }, base)
    }
    if (!v) return null
    if (v.stop) return { code: 'FORESEEN', message: `${v.why.charAt(0).toUpperCase()}${v.why.slice(1)}.${v.fix ? ` Better: ${v.fix}.` : ''}` }
    if (v.unknown.length) decision.unforeseen = v.unknown
    return null
  }

  /** The best few concrete options right now (strategy.js), from what it perceives and knows. */
  strategyOptions () {
    const bot = this.bot
    const s = this.perception?.latest
    if (!bot?.entity || !s) return []
    const slot = (d) => safe(() => bot.inventory.slots[bot.getEquipmentDestSlot(d)]?.name) || ''
    const step = this.goals?.current?.steps?.[this.goals.current.now]?.text
    const goalItem = [step, this.goals?.current?.text].map((t) => routines.stepCount(t, bot.registry)).find(Boolean) || null
    const view = {
      inv: s.inventory.items,
      equipped: { head: slot('head'), torso: slot('torso'), legs: slot('legs'), feet: slot('feet'), offHand: slot('off-hand') },
      health: bot.health,
      food: bot.food,
      time: bot.time?.timeOfDay,
      dim: String(bot.game?.dimension || 'overworld').replace('minecraft:', '').replace(/^the_/, ''),
      layout: s.layout,
      tier: this.intelligence.knowledgeTier(),
      oneLife: this.oneLife(),
      mainWeapon: this.mainWeapon(),
      spears: Boolean(bot.registry.itemsByName.wooden_spear),
      // Curious about the spear right now (or practising and without one): the menu may offer making one.
      trySpear: (() => {
        const pr = this.spearPractice
        if (!pr || !bot.registry.itemsByName.wooden_spear || bot.inventory.items().some((i) => /_spear$/.test(i.name))) return null
        if (pr.trying) return pr.liking >= 0.4 ? { again: true } : null
        return pr.itching() ? { again: false } : null
      })(),
      freeSlots: bot.inventory.emptySlotCount(),
      bedKnown: Boolean(this.places?.bed),
      homeKnown: Boolean(this.places?.home),
      chestKnown: Boolean(safe(() => this.containers.nearest(bot.entity.position, 1).length)),
      threat: safe(() => this.threat()),
      hidden: bot._hidden ? { method: bot._hidden.method, near: Object.values(bot.entities).filter((e) => e.kind === 'Hostile mobs' && e.position && e.position.distanceTo(bot.entity.position) < 12).length, armed: Boolean(threat.bestWeapon(bot.inventory.items().map((i) => i.name))) } : null,
      chased: Boolean(bot._escape?.last && Date.now() - bot._escape.last.at < (bot._escape.last.clear ? 45000 : 12000)),
      hideWay: safe(() => { const w = this.brain?.hideWay(); return w ? hide.METHODS[w.method].text : null }) || null,
      tools: new Set(this.executor.availableTools()),
      goalItem: goalItem && (s.inventory.items[goalItem.item] || 0) < goalItem.count ? goalItem : null,
      farm: safe(() => this.places.nearestFarm(bot.entity.position, String(bot.game?.dimension))) || null,
      home: (() => { const h = this.places?.home; return h && h.dim === String(bot.game?.dimension) ? { x: h.x, y: h.y, z: h.z, distance: Math.round(bot.entity.position.distanceTo(new Vec3(h.x, h.y, h.z))) } : null })(),
      bedDistance: (() => { const b = this.places?.bed; return b && b.dim === String(bot.game?.dimension) ? Math.round(bot.entity.position.distanceTo(new Vec3(b.x, b.y, b.z))) : null })(),
      xpLevel: bot.experience?.level ?? 0,
      portalKnown: Boolean(safe(() => this.places.nearestPortal(bot.entity.position, String(bot.game?.dimension)))),
      beenToNether: Boolean(safe(() => this.places.beenTo('nether'))),
      enchantTableKnown: Boolean(safe(() => { const id = bot.registry.blocksByName.enchanting_table?.id; return id !== undefined && bot.findBlock({ matching: id, maxDistance: 32 }) })),
      // The End road: where the stronghold is (once the eyes have led there), whether its portal is open, the dragon.
      stronghold: safe(() => { const st = this.places.stronghold; return st ? { distance: Math.round(Math.hypot(st.x - bot.entity.position.x, st.z - bot.entity.position.z)) } : null }) || null,
      endPortalOpen: Boolean(this.places?.endPortalOpen),
      framesEmpty: this.places?.framesEmpty ?? null,
      dragonKilled: Boolean(this.places?.dragonKilled),
      dragonNear: Boolean(safe(() => Object.values(bot.entities).some((e) => e.name === 'ender_dragon'))),
      riding: safe(() => (bot.vehicle ? require('./riding').vehicleKind(bot.vehicle) : null)) || null,
      household: safe(() => this.together?.view()) || null, // shared chests, a room, a group base (household.js)
      // The best unenchanted tool to enchant, when there's a table close by and it has lapis and levels to spend.
      enchantable: safe(() => {
        if ((s.inventory.items.lapis_lazuli || 0) < 1 || (bot.experience?.level ?? 0) < 5) return null
        const id = bot.registry.blocksByName.enchanting_table?.id
        if (id === undefined || !bot.findBlock({ matching: id, maxDistance: 24 })) return null
        const order = ['pickaxe', 'sword', 'chestplate', 'axe', 'leggings', 'helmet', 'boots', 'shovel']
        const tiers = ['netherite', 'diamond', 'iron']
        const cand = bot.inventory.items().filter((i) => !i.enchants?.length && tiers.includes(i.name.split('_')[0]) && order.some((o) => i.name.endsWith(`_${o}`)))
        cand.sort((a, b) => tiers.indexOf(a.name.split('_')[0]) - tiers.indexOf(b.name.split('_')[0]) || order.findIndex((o) => a.name.endsWith(o)) - order.findIndex((o) => b.name.endsWith(o)))
        return cand[0]?.name || null
      }) || null,
      ownChestNear: Boolean(safe(() => bot.findBlocks({ matching: ['chest', 'barrel', 'trapped_chest'].map((n) => bot.registry.blocksByName[n]?.id).filter((x) => x !== undefined), maxDistance: 24, count: 8 }).some((p) => this.containers.storeScore(p, { atHome: this.places.isHome(p, String(bot.game?.dimension)) }) >= 0))),
      breedable: safe(() => {
        const me = bot.entity.position
        const mobs = Object.values(bot.entities).filter((e) => e.position && e.position.distanceTo(me) < 16 && farming.BREED_FOOD[e.name])
          .map((e) => ({ id: e.id, name: e.name, baby: e.metadata?.[16] === true, protected: Boolean(safe(() => this.etiquette.protectedMob(e))) }))
        return farming.breedingPairs(mobs, s.inventory.items)[0]?.kind
      }) || null
    }
    view.skip = new Set([...(this.brain?.optionFails?.keys?.() || [])].filter((id) => this.brain.optionFailedRecently(id) >= 3))
    const opts = safe(() => strategy.options(view)) || []
    // Options that keep failing (no trees around for the wooden pickaxe...) drop down the menu, and out of it after
    // three failures in five minutes, until something else has been tried.
    const fails = (o) => this.brain?.optionFailedRecently?.(o.id) || 0
    return opts.filter((o) => fails(o) < 3).map((o, i) => ({ o, i, f: fails(o) })).sort((a, b) => (a.f > 0) - (b.f > 0) || a.i - b.i).map((x) => x.o)
  }

  /**
   * Sizing up the creatures it perceives (not ones hidden behind walls): danger and worth per creature and a verdict
   * (threat.js). Cached for half a second.
   */
  /**
   * What's around for getting things made: the blocks in sight, plus a furnace it knows of further off (its own or
   * one anyone may use), so it walks back to that one instead of building another (acquire.js only asks "is there one").
   */
  nearKnown (s) {
    const near = { ...(s?.nearbyBlocks || {}) }
    const here = this.bot?.entity?.position
    if (!here) return near
    if (!near.furnace && !near.smoker && !near.blast_furnace) {
      const e = this.places.knownStations(['furnace', 'smoker', 'blast_furnace'], here, String(this.bot.game?.dimension), { maxDist: 128 })[0]
      if (e) near[e.name] = { count: 1, nearest: { x: e.x, y: e.y, z: e.z }, distance: Math.round(Math.hypot(e.x - here.x, e.y - here.y, e.z - here.z)), remembered: true }
    }
    return near
  }

  /**
   * Which carried blocks a route may put down, set on the pathfinder before each walk (scaffold.js): spare ones
   * freely, ones a build or a request is waiting for only when it has to get away.
   */
  scaffoldPolicy (opts = {}) {
    const bot = this.bot
    const movements = bot?.pathfinder?.movements
    if (!bot?.entity || !movements) return null
    const inv = building.inventoryCounts(bot)
    const reserved = {}
    const keep = (item, n) => { if (item && n > 0) reserved[item] = Math.max(reserved[item] || 0, n) }
    if (this.builder?.current) for (const [m, n] of Object.entries(safe(() => building.remaining(this.builder.current, bot).counts) || {})) keep(m, n)
    const t = this.tasks?.active?.()
    if (t?.item) keep(t.item, t.commitCount || t.count || 64)
    if (this.brain?.obtain?.item) keep(this.brain.obtain.item, this.brain.obtain.count || 1)
    const hunted = () => {
      const th = safe(() => this.threat())
      return Boolean(th && (th.verdict === 'flee' || (bot.health <= 8 && th.list?.some((m) => m.d < 10 && m.verdict !== 'ignore' && m.verdict !== 'leave'))))
    }
    const now = this.executor?.current?.name
    const emergency = opts.emergency ?? Boolean(this.reflexes?.busy || now === 'retreat' || now === 'climbOut' || this.brain?.lastSource === 'reflex' || hunted())
    const p = scaffold.policy({ inv, reserved, emergency, baseCost: this.config.behavior.pathfinding.placeCost ?? 6 })
    scaffold.apply(movements, bot.registry, p)
    if (p.why !== this._scaffoldWhy) { this._scaffoldWhy = p.why; this.log.debug(`blocks on the way: ${p.why} (placing costs ${p.placeCost})`) }
    return p
  }

  threat (only = null) { // only: size up this one creature, seen or not (someone else pointed it out)
    const bot = this.bot
    if (!bot?.entity) return { list: [], danger: 0, verdict: 'safe' }
    if (!only && this._threat && Date.now() - this._threat.at < 500) return this._threat.value
    const me = bot.entity.position
    const kit = safe(() => combat.readKit(bot)) || {}
    const slots = ['head', 'torso', 'legs', 'feet'].map((d) => safe(() => bot.inventory.slots[bot.getEquipmentDestSlot(d)]?.name) || '')
    const armor = slots.reduce((a, n, i) => a + (ARMOR_POINTS[n.split('_')[0]]?.[i] || 0), 0)
    const foods = bot.registry.foodsByName || {}
    const foodCount = bot.inventory.items().filter((i) => foods[i.name] && !/rotten|spider_eye|poisonous|pufferfish/.test(i.name)).reduce((a, i) => a + i.count, 0)
    // Whatever hits hardest: a sword or an axe, and without one the pickaxe or shovel it carries.
    const weapon = kit.mace ? 'mace' : threat.bestWeapon(bot.inventory.items().map((i) => i.name))
    const prof = this.intelligence.combatProfile()
    const friends = Object.values(bot.players).filter((p) => p.entity && p.username !== bot.username && ['owner', 'admin', 'trusted'].includes(this.social.role(p.username)))
    const hit = this.lastMobHit && Date.now() - this.lastMobHit.at < 15000 ? this.lastMobHit.id : null
    const mobs = []
    for (const p of only ? [{ entity: only }] : safe(() => this.senses.perceive(bot, 24)) || []) {
      const e = p.entity
      if (!e?.position || e.type === 'player' || e.type === 'object' || e.type === 'orb' || !e.name || e.name === 'item') continue
      if (!threat.MOBS[e.name] && e.kind !== 'Hostile mobs') continue
      const near = friends.find((f) => f.entity.position.distanceTo(e.position) < 6)
      mobs.push({
        id: e.id,
        name: e.name,
        distance: e.position.distanceTo(me),
        protected: safe(() => this.etiquette.protectedMob(e)) || null,
        hurtMe: e.id === hit,
        nearFriend: near?.username || null,
        baby: Boolean(safe(() => e.metadata?.[16] === true))
      })
    }
    const wants = new Set([this.tasks.active()?.item, this.brain?.obtain?.item].filter(Boolean))
    const tod = bot.time?.timeOfDay ?? 6000
    const value = threat.assess(mobs, {
      health: bot.health, armor, weapon, shield: Boolean(kit.shield) && this.intelligence.can('shieldBlock', 'combat'), bow: Boolean(kit.bow || kit.crossbow), arrows: kit.arrows, skill: prof.skill, food: bot.food, foodCount, totem: Boolean(kit.totem)
    }, {
      wants, risk: this.risk(), oneLife: this.oneLife(), fear: this.emotions.values?.fear || 0, aggression: this.emotions.modifiers().aggression,
      day: tod < 12500 || tod > 23500, wearingGold: slots.some((n) => /^golden_/.test(n))
    })
    if (!only) this._threat = { at: Date.now(), value }
    return value
  }

  /** survival | creative | adventure | spectator, as the server says. */
  gameMode () { return this.bot?.game?.gameMode || 'survival' }

  /**
   * The weapon it has made its own, or null (most players: whatever sword or axe is best). Set in behavior.mainWeapon,
   * or said by its personality ("a spear main", "fights with an axe").
   */
  mainWeapon () {
    const set = String(this.config.behavior.mainWeapon || 'auto').toLowerCase()
    if (set !== 'auto') return set
    const p = this.personality || {}
    const said = require('./spear').chosenWeapon([p.setupDescription, p.description, ...(Array.isArray(p.traits) ? p.traits : []), ...(Array.isArray(p.likes) ? p.likes : [])].filter((x) => typeof x === 'string').join('. '))
    // Nothing set and nothing said: a spear it tried out of curiosity and took to is its own choice.
    return said || (this.spearPractice?.tookTo ? 'spear' : null)
  }

  /** Is its weapon fixed by a setting or its personality (so a tryout can't replace it)? */
  weaponIsSet () {
    const set = String(this.config.behavior.mainWeapon || 'auto').toLowerCase()
    if (set !== 'auto') return true
    const p = this.personality || {}
    return Boolean(require('./spear').chosenWeapon([p.setupDescription, p.description, ...(Array.isArray(p.traits) ? p.traits : []), ...(Array.isArray(p.likes) ? p.likes : [])].filter((x) => typeof x === 'string').join('. ')))
  }

  /**
   * The spear as something to try (spear.Practice). Hardly anyone uses one, but a curious player may want to see
   * how it handles: interest from seeing one carried, the wish that comes up now and then, and what it does with a
   * spear that lands in its pockets (one it made on purpose is one it means to use).
   */
  noteSpear (state) {
    const { bot, memory } = this
    const pr = this.spearPractice
    if (!pr || !bot.registry.itemsByName.wooden_spear) return
    const mind = { curiosity: this.config.mind?.curiosity ?? 0.5, traits: this.personality?.traits, playstyle: this.config.mind?.playstyle }
    for (const e of state.nearbyEntities || []) {
      if (e.kind === 'player' && /_spear$/.test(String(e.holding || '')) && pr.noteInterest(0.15, `saw:${e.name}`)) memory.addEvent('noticed', `${e.name} carries a spear. You don't see many of those.`)
    }
    const role = this.intelligence.combatProfile().spear.role
    if (role === 'none' && pr.roll(mind) && !this.spearItchNoted) {
      this.spearItchNoted = true
      memory.addEvent('thought', "You've been wondering what a spear is like to fight with. Hardly anyone uses one.")
      this.emotions.fromLabel?.('curious', 4)
    }
    if (!pr.itching()) this.spearItchNoted = false
    const has = bot.inventory.items().some((i) => /_spear$/.test(i.name))
    if (!has) { this.spearSeen = false; return }
    if (this.spearSeen) return
    this.spearSeen = true
    if (role !== 'none') return
    const meant = Date.now() - (this.spearWantedAt || 0) < 20 * 60000 || pr.itching()
    if (!meant && !pr.keeps(mind)) return
    pr.start(meant ? 'made one to try' : 'came by one')
    memory.addEvent('decided', meant
      ? "You made a spear to see how it handles. You'll try it on things that aren't dangerous and keep your usual weapon for the rest."
      : "A spear came your way and you're curious enough to try it on things that aren't dangerous.")
    this.emotions.fromLabel?.('curious', 5)
    this.log.info('Trying out a spear.')
    this.learning.markDirty()
  }

  /** Does it see its own coordinates? Only with the F3 screen: it has to know the key, and the server must not hide it. */
  coordsKnown () {
    const c = this.config.perception.coordinates
    if (this.reducedDebugInfo) return false
    if (typeof c === 'boolean') return c
    return this.intelligence.knowledgeTier() >= 1 || this.knownFacts.has(F3_FACT)
  }

  /**
   * The state as the model gets it: without F3, every position becomes relative ("dx 6, dy -2, dz -3" from
   * itself), and its own position is unknown. Actions accept dx/dy/dz then (ActionExecutor converts them).
   */
  promptState (state) {
    if (this.coordsKnown() || !this.bot?.entity) return state
    const me = this.bot.entity.position
    const rel = (v) => {
      if (Array.isArray(v)) return v.map(rel)
      if (!v || typeof v !== 'object') return v
      if (Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z) && Object.keys(v).length <= 3) {
        return { dx: Math.round(v.x - me.x), dy: Math.round(v.y - me.y), dz: Math.round(v.z - me.z) }
      }
      const out = {}
      for (const [k, val] of Object.entries(v)) out[k] = rel(val)
      return out
    }
    const s = rel(state)
    s.self.position = "unknown: you don't know how to show your coordinates (the F3 screen). Positions are relative to you: dx = east(+)/west(-), dz = south(+)/north(-), dy = up/down. Give actions dx, dy, dz instead of x, y, z."
    s.recentActions = state.recentActions // what it did, as it did it
    return s
  }

  /**
   * Plan a spoken walkthrough: a few short steps, each with a line to say and, if it helps, an action to show it or a
   * spot to look at (explain.js runs them in time).
   */
  async planExplanation (topic, tools) {
    const s = this.perception?.snapshot()
    // The game's own data on the thing (what it takes, where it's from), then know-how. Without it a small model makes it up.
    const facts = [...new Set([...(safe(() => chatcontext.topicLines(this.bot.registry, topic, this.knowledgeOpts())) || []), ...knowledge.relevantFacts(topic, 2, this.knowledgeOpts())])].slice(0, 6)
    const sys = `${personaBlock(this.personality, this.bot.username)}

A friend asked you something in Minecraft. Explain it while showing it in the game, like a friend walking them through it.
Plan 2 to 4 short steps in the order you'd do them. "say" = one short spoken sentence (under 20 words), your own voice, no emojis. "do" = what you do right then to show it, or "". Use ONLY one of these with a real item or block name: ${tools.join(', ')}.
Everything you say must come from "What you know" and what you carry: no made-up places, amounts or ingredients. If you can't show a step, leave "do" empty and just say it.
Respond with ONLY JSON: {"steps": [{"say": "...", "do": "<one of the above, or nothing>"}]}`
    const user = `What you know:
${facts.map((f) => `- ${f}`).join('\n') || '- nothing special about this'}
You carry: ${s ? Object.entries(s.inventory.items).map(([n, c]) => `${c} ${n}`).join(', ') || 'nothing' : '?'}
${s?.contraptions?.length ? `Contraptions here: ${s.contraptions.join(' | ')}\n` : ''}They asked: "${topic}"`
    return this.llm.chat([{ role: 'system', content: sys }, { role: 'user', content: user }], { priority: PRIORITY.reply, label: 'explain', maxTokens: 500 }).catch(() => null)
  }

  /** A minigame it hasn't played before on this network: read up on it in the background (Master and Impossible). */
  researchGame () {
    const r = this.research
    if (!r.allowed() || r.cfg.autoMinigames === false || !this.network.isNetwork() || this.network.inLobby()) return
    const name = this.network.pvpGame()?.name || this.network.sidebar()?.title
    if (!name || name.length < 3 || /lobby|hub/i.test(name)) return
    const topic = `${name} on ${String(this.config.server.host || '').replace(/^(play|mc|join)\./i, '')}`
    this.researched ||= new Set()
    if (this.researched.has(topic) || r.find(topic)) return
    this.researched.add(topic)
    r.research(topic, { kind: 'game' }).catch((err) => this.log.debug?.(`research failed: ${err.message}`))
  }

  /** "12 blocks north-east" (or the coordinates, when it knows F3), for places in its mental map. */
  where (p) {
    const me = this.bot?.entity?.position
    if (!me) return ''
    const d = Math.round(Math.hypot(p.x - me.x, p.z - me.z))
    if (this.coordsKnown()) return `${Math.floor(p.x)} ${Math.floor(p.y)} ${Math.floor(p.z)} (${d} blocks away)`
    if (d < 2) return 'right here'
    const ns = p.z - me.z < -d * 0.38 ? 'north' : p.z - me.z > d * 0.38 ? 'south' : ''
    const ew = p.x - me.x > d * 0.38 ? 'east' : p.x - me.x < -d * 0.38 ? 'west' : ''
    const dy = Math.round(p.y - me.y)
    return `${d} blocks ${[ns, ew].filter(Boolean).join('-')}${Math.abs(dy) >= 4 ? `, ${Math.abs(dy)} ${dy > 0 ? 'up' : 'down'}` : ''}`
  }

  /**
   * Someone in the browser clicked or circled something on its screen (viewer.js → pointing.js). It remembers what
   * was pointed out for a few minutes (state.pointedOut), and a note with it ("mine these") arrives as their words.
   */
  onPointedAt (who, desc, note) {
    const text = `${who} pointed at ${desc}${note ? ` and said "${note}"` : ''}`
    this.pointed = { text, at: Date.now() }
    this.memory.addEvent('pointed', `${text}.`)
    this.log.info(`POINT ${text}`)
    if (note) this.responder.onMessage(who, `${note} (pointing at ${desc})`, { whisper: true })
    else this.brain?.wake?.()
  }

  /** Take or leave a dropped item entity? (see pickup.js) */
  dropVerdict (entity) {
    const bot = this.bot
    if (!bot?.entity || entity?.name !== 'item') return null
    const it = safe(() => entity.getDroppedItem())
    if (!it) return null
    const origin = this.reactor?.drops.get(entity.id)
    const inv = inventorySummary(bot)
    const fresh = origin && Date.now() - origin.at < 300000
    const owner = fresh ? origin.deathOf || origin.player : null
    const hostile = Object.values(bot.entities).find((e) => e.kind === 'Hostile mobs' && e.position.distanceTo(entity.position) < 4)
    const at = bot.blockAt(entity.position)
    const pretty = (n) => String(n || '').replace(/_/g, ' ')
    const task = this.tasks.active()
    const wantedBy = this.brain?.obtain?.item === it.name ? `getting ${pretty(it.name)}`
      : task?.item && (task.item === it.name || it.name.includes(task.item)) ? `${task.from}'s request`
        : this.memory.goal && this.memory.goal.toLowerCase().includes(pretty(it.name)) ? 'your goal' : null
    return judgeDrop({
      item: it.name,
      count: it.count,
      distance: entity.position.distanceTo(bot.entity.position),
      from: fresh && origin.player ? { player: origin.player, gift: origin.gift } : null,
      deathOf: fresh ? origin.deathOf : null,
      ownDeath: Boolean(this.ownDeath && Date.now() - this.ownDeath.at < 300000 && this.ownDeath.pos.distanceTo(entity.position) < 8),
      present: owner ? Boolean(bot.players[owner]?.entity) : undefined,
      freeSlots: bot.inventory.emptySlotCount(),
      carried: inv[it.name] || 0,
      wanted: wantedBy,
      hostileNear: hostile?.name,
      hazard: at && /lava|fire/.test(at.name) ? at.name.replace(/_/g, ' ') : null
    })
  }

  /** Change a runtime setting (from !set, !emotion...). Persists across restarts. */
  applySetting (key, raw, by) {
    if (!SETTABLE[key]) return { ok: false, error: `"${key}" can't be changed in game.` }
    if (by && this.social.role(by) !== 'owner' && this.config.commands.ownerOnlySettings.some((p) => key.startsWith(p))) {
      return { ok: false, error: `only owners can change ${key}.` }
    }
    const parsed = parseSetting(key, raw)
    if (parsed.error) return { ok: false, error: parsed.error }
    if (key === 'play.mode') { // brings its own settings along, and is kept with the game it plays
      const r = this.together.play.set(parsed.value)
      this.learning.markDirty()
      return r.ok ? { ok: true, value: r.mode } : r
    }
    setPath(this.config, key, parsed.value)
    this.settingOverrides[key] = parsed.value
    this.learning.markDirty()
    this.log.info(`Setting ${key} = ${JSON.stringify(parsed.value)}${by ? ` (by ${by})` : ''}`)
    if (key.startsWith('intelligence.')) this.refreshMovements()
    return { ok: true, value: parsed.value }
  }

  resetSetting (key, by) {
    if (!SETTABLE[key]) return { ok: false, error: `"${key}" can't be changed in game.` }
    if (by && this.social.role(by) !== 'owner' && this.config.commands.ownerOnlySettings.some((p) => key.startsWith(p))) {
      return { ok: false, error: `only owners can change ${key}.` }
    }
    const value = getPath(this.baseConfig, key)
    setPath(this.config, key, value)
    delete this.settingOverrides[key]
    this.learning.markDirty()
    return { ok: true, value }
  }

  setAdmin (name, on) {
    const lower = name.toLowerCase()
    this.runtimeAdmins = this.runtimeAdmins.filter((a) => a.toLowerCase() !== lower)
    if (on) this.runtimeAdmins.push(name)
    this.learning.markDirty()
  }

  setPersonality (spec) {
    this.personality = loadPersonality(spec, this.log)
    this.config.personality = spec
    this.emotions.reset()
    this.log.info(`Personality: ${this.personality.name || '(username)'} — ${this.personality.description}`)
  }

  async start () {
    this.log.info(`Personality: ${this.personality.name || '(username)'} — ${this.personality.description}`)
    this.log.info(`Chat mode: ${this.config.chat.mode} | pvp: ${this.config.pvp.mode}`)
    await this.llm.healthCheck()
    await this.connect()
  }

  /**
   * Pick the protocol version. Auto-detect normally; if the server is newer than
   * Mineflayer supports (e.g. 26.3 while Mineflayer tops out at 26.1), connect as
   * the newest supported version and rely on ViaBackwards / ViaProxy to translate.
   */
  async resolveVersion () {
    const s = this.config.server
    if (s.version) return s.version
    const latest = mineflayer.latestSupportedVersion
    try {
      const res = await mc.ping({ host: s.host, port: s.port, closeTimeout: 5000, noPongTimeout: 5000 })
      const mods = serverMods(res)
      if (mods) this.log.warn(`This is a ${mods.loader} server with ${mods.count} mods. The bot is a vanilla client, so it only gets in if those mods are all server-side (see README "Modded servers").`)
      const protocol = res?.version?.protocol
      const latestProtocol = minecraftData.versionsByMinecraftVersion.pc[latest]?.version
      if (protocol && latestProtocol && protocol > latestProtocol) {
        this.log.warn(`Server runs "${res.version.name}" (protocol ${protocol}); Mineflayer supports up to ${latest} (protocol ${latestProtocol}).`)
        if (s.viaFallback) {
          this.log.warn(`Connecting as ${latest}. This works when the server has ViaVersion + ViaBackwards installed, or when you connect through ViaProxy (see README).`)
          return latest
        }
      }
    } catch (err) {
      this.log.debug(`Server ping failed (${err.message}); letting Mineflayer auto-detect.`)
    }
    return false
  }

  async connect () {
    const s = this.config.server
    this.llm.warmup() // loading the model takes seconds: do it while connecting
    const version = await this.resolveVersion()
    const login = loginFor(s, this.offlineOnly)
    this.log.info(`Connecting to ${s.realm ? `realm ${s.realm}` : `${s.host}:${s.port}`} as ${login.username} (${login.auth === 'microsoft' ? 'Microsoft account' : 'offline account'})${version ? ` (protocol ${version})` : ''}...`)
    const options = {
      host: s.host,
      port: s.port,
      username: login.username,
      auth: login.auth,
      version,
      checkTimeoutInterval: 60000,
      hideErrors: true,
      // Microsoft sign-in: tokens are cached so you only do this once.
      profilesFolder: path.isAbsolute(s.authFolder) ? s.authFolder : path.join(__dirname, s.authFolder),
      onMsaCode: (data) => this.log.warn(`Microsoft sign-in for the bot's account: go to ${data.verification_uri} and enter code ${data.user_code}`)
    }
    if (s.realm) {
      delete options.host
      options.realms = { pickRealm: (realms) => realms.find((r) => r.name.toLowerCase() === s.realm.toLowerCase()) || realms[0] }
    }
    const bot = mineflayer.createBot(options)
    this.stopReconnecting = false
    this.loginSentAt = 0
    this.bot = bot
    bot.loadPlugin(pathfinder)
    bot.once('inject_allowed', () => {
      libfixes.repairRegistry(bot.registry)
      libfixes.watchPassengers(bot)
      libfixes.solidBoats(bot)
      bot.pathfinder.bestHarvestTool = (block) => libfixes.bestTool(bot, block)
    })

    this.chat = new ChatManager(this)
    this.executor = new ActionExecutor({
      bot,
      config: this.config,
      chat: this.chat,
      log: this.log,
      social: this.social,
      learning: this.learning,
      memory: this.memory,
      tasks: this.tasks,
      builder: this.builder,
      intel: this.intelligence,
      parkour: this.parkour,
      recipes: this.recipes,
      containers: this.containers,
      knowledgeOpts: () => this.knowledgeOpts(),
      reflexes: this.reflexes,
      startObtain: (item, count) => this.brain.startObtain(item, count),
      dropVerdict: (entity) => this.dropVerdict(entity),
      places: this.places,
      etiquette: this.etiquette,
      network: this.network,
      voice: this.voice,
      research: this.research,
      planExplanation: (topic, tools) => this.planExplanation(topic, tools),
      answerInWords: (who, text) => {
        if (!who || !this.responder || !this.chat.allows('reply')) return false
        this.responder.pending.push({ username: who, message: text, whisper: false })
        this.responder.flush().catch((err) => this.log.warn(`Reply failed: ${err.message}`))
        return true
      },
      highlight: (pos) => this.viewer?.server && this.viewer.highlight({ blocks: [{ pos, name: '' }], entities: [] }),
      notify: (type, data) => this.onActionEvent(type, data)
    })
    this.executor.threat = () => this.threat()
    this.executor.recallView = () => this.recallView()
    this.executor.senses = this.senses
    this.executor.scaffold = (o) => this.scaffoldPolicy(o)
    // The last look before breaking a block (understand.js), and learning from what it didn't see coming.
    this.executor.risk = () => this.risk()
    this.executor.oneLife = () => this.oneLife()
    this.executor.careful = () => this.careful()
    this.executor.foresee = { dig: (pos, o) => safe(() => this.foreseeDig(pos, o)) || null, learn: (list) => safe(() => this.mind.surprise(list)) }
    // A clear line to it, whichever way it faces: something on its heels doesn't stop existing behind its back.
    this.executor.whereIs = (name) => this.whereIs(name)
    this.executor.notThere = (name) => this.whereabouts.forget(name)
    // Playing with the others (together.js): what it knows of where someone is, the duel, who it may fight as part of a game.
    this.executor.trail = (name) => this.together.trail(name)
    this.executor.duel = () => this.together.duel
    this.executor.fairGame = (name) => this.fairGame(name)
    this.executor.teammate = (name) => this.together.hunt.isMate(name)
    this.executor.barter = () => this.together.barter
    this.executor.household = this.together.home
    this.executor.canSee = (e) => (safe(() => this.senses.visibleShare(bot, e)) ?? 1) > 0
    this.reactor = new EventReactor(this)
    this.executor.drops = this.reactor.drops
    this.responder = new ChatResponder(this)
    this.brain = new Brain(this)
    this.smalltalk = new SmallTalk(this)
    this.reactor.attach(bot)
    this.network.attach(bot)
    this.together.attach(bot)
    this.svc.attach(bot)
    safe(() => require('./ender').watchCredits(bot)) // the credits after the dragon: answer them, or it never comes back
    this.senses.attach(bot)
    this.activity.detach?.()
    this.activity.attach(bot)
    this.watchBlocks(bot)
    this.attachServerHelpers(bot)

    bot.once('spawn', () => this.onFirstSpawn())
    bot.on('spawn', () => { this.dead = false; setTimeout(() => safe(() => this.afterRespawn()), 1500); safe(() => this.places.onDimension(String(bot.game?.dimension || 'overworld').replace('minecraft:', '').replace(/^the_/, ''))) })
    // Items left in the 2x2 crafting grid (a craft the server didn't finish) don't count as carried: put them back.
    bot.once('spawn', () => setTimeout(() => { if (this.bot === bot) returnGrid({ bot, log: this.log }) }, 3000))
    bot.on('death', () => {
      this.dead = true
      safe(() => this.places.trail.lift())
      this.executor.abort('died')
      this.brain.clearForced()
      this.log.warn('Died. Waiting for respawn...')
    })
    // Falling speed over the last second, to tell fall damage apart from attacks.
    bot.on('physicsTick', () => {
      const vy = bot.entity?.velocity?.y ?? 0
      this.recentFallSpeed = Math.min(vy, this.recentFallSpeed * 0.9)
    })
    this.reflexes.attach(bot) // falls, lava, drowning, flinching: every tick, no LLM
    // Servers can hide F3 coordinates (reducedDebugInfo): then it can't know them however smart it is.
    bot._client.on('login', (p) => { this.reducedDebugInfo = Boolean(p.reducedDebugInfo ?? p.worldState?.reducedDebugInfo) })
    bot._client.on('entity_status', (p) => {
      if (bot.entity && p.entityId === bot.entity.id && (p.entityStatus === 22 || p.entityStatus === 23)) this.reducedDebugInfo = p.entityStatus === 22
    })
    bot.on('game', () => this.refreshMovements()) // game mode changes: digging allowed or not
    bot.on('chat', (username, message) => this.responder.onMessage(username, message))
    bot.on('whisper', (username, message) => this.responder.onMessage(username, message, { whisper: true }))
    bot.on('kicked', (reason) => {
      const text = typeof reason === 'string' ? reason : JSON.stringify(reason)
      this.log.warn(`Kicked: ${text}`)
      if (MODDED_KICK.test(text)) {
        this.stopReconnecting = true
        this.log.warn('The server wants client mods. The bot is a vanilla client and can\'t load mods, so it can only join servers whose mods are all server-side (see README "Modded servers"). Not retrying.')
        return
      }
      if (/outdated|incompatible|version/i.test(text)) {
        this.log.warn('That looks like a version mismatch. Pin server.version, or install ViaVersion + ViaBackwards on the server / use ViaProxy (see README).')
      }
      // Never fight a real person for the same account, and don't hammer a server that doesn't want us.
      if (DUPLICATE_LOGIN.test(text)) {
        if (this.useFallback('Someone else logged in with this account (maybe you).')) return
        this.stopReconnecting = true
        this.log.warn('Someone else logged in with this account (maybe you). The bot will not reconnect and kick you off.')
      } else if (/white-?list|not allowed on this server|banned|ban\b/i.test(text)) {
        this.stopReconnecting = true
        this.log.warn('The server does not let this account in (whitelist/ban). Not retrying.')
      } else if (ONLINE_MODE_KICK.test(text)) {
        if (this.useFallback('This online-mode server refused the offline account.')) return
        this.stopReconnecting = true
        this.log.warn('This is an online-mode server: it rejected an offline account. Ask the host about FastLogin (SETUP.md "Offline Java bot on an online-mode server"), use a Java account (email as username), or a Bedrock account through ViaProxy if the server has Geyser + Floodgate.')
      } else if (/java edition account|log ?in with (your )?(java|microsoft)|microsoft\.com\/link|link your (java )?account/i.test(text)) {
        this.stopReconnecting = true
        this.log.warn('This Geyser server has no Floodgate: Bedrock players must sign in with a Java account, so a Bedrock-only account can\'t get in (see README "Geyser without Floodgate").')
      } else if (/spam|flying|too (fast|many)/i.test(text)) {
        this.reconnectAttempts += 2 // back off harder
      }
    })
    // A failed Microsoft sign-in never opens a connection, so no 'end' follows: end it here.
    let ended = false
    const end = (reason) => { if (!ended) { ended = true; this.onEnd(reason) } }
    bot.on('error', (err) => {
      const text = errText(err)
      this.log.error(`Connection error: ${text}`)
      if (/ECONNREFUSED/.test(text) && this.reconnectAttempts % 5 === 0) {
        this.log.warn(`Nothing is running at ${s.host}:${s.port}. Start the Minecraft server${s.platform === 'bedrock' ? ' / ViaProxy' : ''} first; the bot keeps retrying until it's up.`)
      }
      if (login.auth === 'microsoft' && JAVA_SIGNIN_ERROR.test(text)) {
        this.log.warn('The Java sign-in failed: that Microsoft account may not own Minecraft Java, or the sign-in expired (delete data/auth and sign in again).')
        if (s.auth !== 'microsoft') {
          // auth "auto": no usable Java account, so play as an offline account instead.
          this.offlineOnly = true
          this.reconnectNow = true
          this.log.warn(`Playing as the offline account "${offlineName(s)}" instead (works on offline-mode servers).`)
          end('Java sign-in failed')
        } else if (this.useFallback('Java sign-in failed.')) end('Java sign-in failed')
      }
    })
    bot.on('end', end)
  }

  /** Switch to the backup route (server.fallback), e.g. Bedrock through ViaProxy. True if it did. */
  useFallback (why) {
    const next = fallbackServer(this.config.server, this.config.servers)
    if (!next) return false
    const s = next.server
    this.log.warn(`${why} Switching to the backup route "${next.name}" (${s.platform}, ${s.realm ? `realm ${s.realm}` : `${s.host}:${s.port}`}). Restart the bot to go back.`)
    this.config.server = s
    this.offlineOnly = false // the backup decides its own login
    this.reconnectAttempts = 0
    this.reconnectNow = true
    return true
  }

  /** Events raised by actions (fights, gifts, kills...). */
  onActionEvent (type, data) {
    const { emotions, learning, memory } = this
    if (type === 'fightRead') { this.fightRead = { ...data, at: Date.now() }; return } // its own read of the fight (fightjudge.js)
    if (type === 'fightEnded') {
      this.intelligence.addXp('combat', data.outcome === 'win' ? 2.5 : 1.5)
      // How the spear did, when it was used: practice adds up, and a tryout ends in taking to it or giving up.
      const spearNews = this.spearPractice?.onFight(data.outcome, data.spear, { canMain: !this.weaponIsSet(), healthLost: data.healthLost || 0 })
      if (spearNews) {
        memory.addEvent(spearNews.event === 'gave_up' ? 'decided' : 'learned', spearNews.text)
        if (spearNews.event === 'took') { emotions.stimulate({ joy: 0.3 }, 'the spear has become your weapon'); this.log.info('Took to the spear: it is its main weapon now.') }
        if (spearNews.event === 'stage') emotions.stimulate({ joy: 0.12 }, 'you are getting better with the spear')
        if (spearNews.event === 'gave_up') this.log.info('Gave up on the spear.')
      }
      const game = Boolean(data.isPlayer && this.together?.inGame(data.label))
      this.together?.onFight(data)
      this.tasks.onFightEnded(data)
      this.tasks.distract(0.1)
      if (data.outcome === 'win') {
        learning.stats.kills++
        emotions.stimulate({ joy: 0.2, anger: -0.15, fear: -0.15 }, `you beat ${data.label}`)
        if (data.isPlayer && !game) this.reactor.trigger('wonFight', data)
      } else if (data.outcome === 'fled' || data.outcome === 'loss') {
        emotions.stimulate({ fear: 0.15, sadness: 0.1 }, `you lost a fight to ${data.label}`)
        if (data.outcome === 'fled' && !game) this.reactor.trigger('lostFight', data)
      }
      learning.markDirty()
      if (data.isPlayer || data.outcome !== 'win') {
        learning.reflect(`Fight against ${data.label} using the "${data.style}" style (${COMBAT_STYLES[data.style]?.desc}): ${data.outcome}. ` +
          `${data.hitsLanded ?? '?'} hits landed, ${data.hitsTaken ?? '?'} taken, ${data.healthLost ?? '?'} health lost.`)
      }
      return
    }
    if (type === 'buildDone') {
      emotions.stimulate({ joy: 0.35 }, `you finished building your ${data.name}`)
      memory.addEvent('build', `You finished building ${data.name}.`)
      this.learning.reflect(`You finished building ${data.name} (${data.placed} blocks).`)
      if (!this.together?.joint?.working) this.reactor.trigger('buildDone', data) // built with someone: together.js has the word
      return
    }
    if (type === 'gaveItem') {
      this.tasks.onGave(data.player, data.item, data.count)
      emotions.stimulate({ joy: 0.08 })
      memory.addEvent('gave', `You gave ${data.count} ${data.item} to ${data.player}.`)
      return
    }
    this.reactor.trigger(type, data)
  }

  /** Re-apply skill-dependent movement (parkour, sprinting) after an intelligence change. */
  refreshMovements () {
    const m = this.bot?.pathfinder?.movements
    if (!m) return
    const pf = this.config.behavior.pathfinding
    m.canOpenDoors = pf.openDoors !== false
    m.digCost = pf.digCost ?? 4
    m.canDig = pf.canDig && this.config.server.platform !== 'bedrock' && !/adventure|spectator/.test(this.bot.game?.gameMode || '')
    m.allowParkour = pf.allowParkour // which jumps it may use is decided by parkour.js from its skill
    m.allowSprinting = pf.allowSprinting && this.intelligence.can('sprint', 'survival')
    m.maxDropDown = 4 // the library counts to the floor below: a fall of three, the last that costs no health (gotoGoal allows more when there is no other way, never on one life)
    this.parkour.refresh(m)
  }

  /** Things that make joining other people's servers just work. */
  attachServerHelpers (bot) {
    const s = this.config.server
    // Resource packs.
    bot.on('resourcePack', () => {
      try { if (s.resourcePack === 'decline') bot.denyResourcePack(); else bot.acceptResourcePack() } catch { /* older versions */ }
    })
    const recentChat = []
    bot.on('chat', (username, message) => { recentChat.push(`${username}|${message}`); if (recentChat.length > 20) recentChat.shift() })
    const userPatterns = (s.chatPatterns || []).map((p) => { try { return new RegExp(p) } catch { return null } }).filter(Boolean)

    bot.on('messagestr', (text, position) => {
      if (position === 'game_info') return
      // Login plugins (AuthMe, nLogin, ...): answer "/register" and "/login" prompts.
      if (s.password && Date.now() - this.loginSentAt > 8000) {
        const fill = (t) => t.replace(/\{password\}/g, s.password)
        if (/\/register\b|please register|register (with|using)/i.test(text)) { this.loginSentAt = Date.now(); bot.chat(fill(s.registerCommand)); this.log.info('Registered with the server login plugin.') }
        else if (/\/login\b|please log ?in|log ?in (with|using)/i.test(text)) { this.loginSentAt = Date.now(); bot.chat(fill(s.loginCommand)); this.log.info('Logged in with the server login plugin.') }
      }
      // Plugin chat formats ("[Member] Steve: hi", "Steve » hi", "Steve -> me: psst") that don't come through as normal chat.
      const parsed = parsePluginChat(text, userPatterns)
      if (!parsed && position === 'system') safe(() => this.etiquette.serverMessage(text)) // "Rule 3: no griefing"
      if (!parsed || !bot.players[parsed.user] || parsed.user === bot.username) return
      if (recentChat.includes(`${parsed.user}|${parsed.msg}`)) return // already handled as normal chat
      recentChat.push(`${parsed.user}|${parsed.msg}`)
      this.responder.onMessage(parsed.user, parsed.msg, { whisper: parsed.whisper })
    })
  }

  onFirstSpawn () {
    const { bot, config, log } = this
    this.reconnectAttempts = 0
    log.info(`Spawned in ${bot.game.dimension} at ${bot.entity.position.floored()} (Minecraft ${bot.version}).`)
    if (config.viewer.enabled) this.viewer.start()
    // Mouse and keyboard like a person (look.js): flicks with Fitts timing, tracking in fights, WASD steering on paths.
    // With behavior.aimProfile (npm run analyze-motion on recordings of your play), it turns at your speed and accuracy.
    const aim = config.behavior.aimProfile ? safe(() => readJson(path.resolve(__dirname, config.behavior.aimProfile))) : null
    if (config.behavior.aimProfile && !Number.isFinite(aim?.aimSkill)) log.warn(`behavior.aimProfile: no usable aim measurements in ${config.behavior.aimProfile} (run npm run analyze-motion after recording some play).`)
    // With behavior.pvpProfile (npm run analyze-pvp), it strafes, crits and resets its sprint like the recorded fighter.
    const pvp = config.behavior.pvpProfile ? safe(() => readJson(path.resolve(__dirname, config.behavior.pvpProfile))) : null
    if (config.behavior.pvpProfile && !(pvp?.style?.hits >= 10)) log.warn(`behavior.pvpProfile: not enough fighting measured in ${config.behavior.pvpProfile} (it needs at least 10 hits: record some PvP, then npm run analyze-pvp).`)
    this.intelligence.pvpStyle = pvp?.style?.hits >= 10 ? pvp.style : null
    bot.setMaxListeners(Math.max(bot.getMaxListeners(), 40)) // many small layers listen to every tick
    // Keys go out as they stand at the end of a tick (natural.js): layers that disagree within one don't flood the server.
    installKeys(bot)
    // What the game's own client sends and enforces each tick, which Mineflayer leaves out (vanilla.js).
    installVanillaClient(bot, {
      enabled: () => config.behavior.vanillaClient !== false,
      aimedHits: () => config.behavior.aimedHits !== false,
      precise: () => Boolean(this.reflexes?.busy || bot._exactUntil > Date.now())
    })
    // Mounted and not steering: the look, paddle and vehicle packets a game client keeps sending (riding.js).
    require('./riding').installIdleRiding(bot, { enabled: () => config.behavior.vanillaClient !== false })
    installHumanInput(bot, {
      enabled: () => config.behavior.smoothTurning !== false,
      loose: () => config.behavior.imprecise !== false,
      keyboard: () => config.behavior.humanKeys !== false,
      skill: () => (Number.isFinite(aim?.aimSkill) ? aim.aimSkill : safe(() => this.intelligence.skill('parkour')) ?? 0.5),
      precise: () => Boolean(this.reflexes?.busy || this.executor?.current?.name === 'parkour' || bot._exactUntil > Date.now()),
      combat: () => this.executor?.current?.name === 'attackTarget',
      // Standing around (thinking, waiting): glance at people and things nearby now and then, as players do. With
      // nothing at all to do the body fidgets too ('full'); waiting on something, only the head moves ('head').
      idle: () => {
        const c = this.executor?.current?.name
        if (this.reflexes?.busy || bot.currentWindow || bot._inMenu || this.executor?.paused || this.dead) return false
        // Standing at a block, digging: the crosshair wanders over it, and at plain mining the feet shift now and then.
        if (bot.targetDigBlock && !bot.pathfinder?.isMoving?.()) return config.behavior.imprecise === false ? false : (c === 'mineBlock' ? 'work' : 'aim')
        if (bot.pathfinder?.isMoving?.() || bot.targetDigBlock) return false
        if (!c || c === 'wait') return 'full'
        return HEAD_FREE.has(c) ? 'head' : false
      },
      // Running from something, the eyes stay on the way out: a look over the shoulder turns the camera, and without
      // W toward the way it runs there is no sprint (it lost a block a second to its chaser on every look back).
      lively: () => config.behavior.lively !== false && this.executor?.current?.name !== 'retreat',
      glanceAt: () => {
        // Whoever it is walking with comes first.
        const cur = this.executor?.current
        if ((cur?.name === 'followPlayer' || cur?.name === 'guidePlayer' || cur?.name === 'moveToPlayer') && Math.random() < 0.75) {
          const who = bot.players[cur.args?.playerName]?.entity
          if (who?.position && who.position.distanceTo(bot.entity.position) < 24) return who
        }
        const seen = (safe(() => this.senses.perceive(bot, 16)) || []).filter((p) => p.how !== 'memory' && p.entity?.position)
        // Something it knows is behind it gets a look over the shoulder.
        const back = seen.find((p) => p.how === 'behind me' && (p.entity.type === 'player' || p.entity.kind === 'Hostile mobs'))
        if (back && Math.random() < 0.8) return back.entity
        const player = seen.find((p) => p.entity.type === 'player')
        if (player && Math.random() < 0.7) return player.entity
        const mob = seen.find((p) => p.entity.type !== 'player' && p.entity.name !== 'item')
        return mob && Math.random() < 0.4 ? mob.entity : null
      },
      // Anyone who knows endermen never looks one in the eyes (unless it's fighting one anyway).
      adjust: (yaw, pitch) => this.executor?.current?.name !== 'attackTarget' && this.intelligence.knowledgeTier() >= 1 ? adjustLook(bot, yaw, pitch) : [yaw, pitch]
    })
    // Changing what it holds takes a keypress, or opening the inventory for things in the backpack (hands.js).
    installHands(bot, {
      enabled: () => config.behavior.hotbar !== false,
      skill: () => safe(() => this.intelligence.skill(this.executor?.current?.name === 'attackTarget' ? 'combat' : 'survival')) ?? 0.5,
      precise: () => Boolean(this.reflexes?.busy || this.executor?.current?.name === 'parkour' || bot._exactUntil > Date.now()),
      pressure: () => ['attackTarget', 'retreat'].includes(this.executor?.current?.name),
      habit: () => config.behavior.hotbarHabit
    })
    // Experienced players sprint-jump along straight flat stretches; beginners walk (motion.js).
    installMotion(bot, {
      canSprintJump: () => config.behavior.sprintJump !== false && this.intelligence.level('parkour') >= 3 && this.intelligence.can('sprint', 'survival'),
      // Not every straight gets bounced down: more often the better it moves, always when running from something.
      chance: () => Math.min(0.9, 0.3 + 0.15 * (this.intelligence.level('parkour') - 3)),
      hurry: () => this.executor?.current?.name === 'retreat' || (bot.health ?? 20) <= 8,
      crowded: () => Object.values(bot.players).some((p) => p.entity && p.username !== bot.username && p.entity.position.distanceTo(bot.entity.position) < 5)
    })
    // The body among other things (natural.js): arrivals that slide to a stop, straight lines over open ground,
    // being pushed by whoever it bumps into, and doors closed behind it.
    installClimbing(bot) // ladders (climb.js): before the lines are straightened, it puts the route beside the ladder
    installDoorways(bot, { // doors and gates (doors.js): opened on the way through; one that stays shut is a wall
      enabled: () => config.behavior.pathfinding.openDoors !== false,
      log,
      onStuck: () => { const g = bot.pathfinder.goal; if (g) bot.pathfinder.setGoal(g) }
    })
    installNaturalStop(bot, { enabled: () => config.behavior.naturalStops !== false })
    installSmoothPaths(bot, { enabled: () => config.behavior.straightPaths !== false })
    installBodies(bot, { enabled: () => config.behavior.pushedByOthers !== false })
    installClicks(bot, { enabled: () => config.behavior.imprecise !== false })
    // Crawling where there is no room to stand (pose.js): the game's own rule, which the library leaves out.
    installPose(bot, { enabled: () => config.behavior.crawling !== false && bot.game?.gameMode !== 'spectator' })
    // Swimming (swim.js): head under and sprint across water, up for air, treading when it waits, diving for things
    // on the bottom. Installed after the keyboard layer: it reads the keys as that layer leaves them each tick.
    installSwimming(bot, {
      enabled: () => config.behavior.swimming !== 'off' && config.behavior.swimming !== false && bot.game?.gameMode !== 'spectator',
      style: () => {
        const v = config.behavior.swimming
        if (v === 'swim' || v === 'paddle') return v
        return (safe(() => this.intelligence.level('survival')) ?? 3) >= 1 ? 'swim' : 'paddle'
      },
      busy: () => Boolean(this.reflexes?.busy)
    })
    installSteps(bot, { enabled: () => !this.reflexes?.busy, onStep: (s) => log.debug(`step from ${s.from} to ${s.to.x},${s.to.y},${s.to.z}: ${s.way.via ? 'round the corner, ' : ''}${s.way.jumpAt === null ? 'walking' : `jumping after ${s.way.jumpAt}`}${s.way.sprint ? ', at a run' : ''} (${s.ticks} ticks)`) }) // the step the route library stands still in front of (steps.js); after everything else that has a hand on the keys
    installDoors(bot, {
      enabled: () => config.behavior.closeDoors !== false,
      log,
      glance: (point, ms) => (bot._human?.glance ? bot._human.glance(point, ms) : bot.lookAt(point)),
      shouldClose: (block) => {
        const dim = String(bot.game?.dimension)
        const mine = safe(() => this.places.isHome(block.position, dim))
        const theirs = !mine && Boolean(safe(() => this.etiquette.builtUp(block.position)))
        const night = (bot.time?.timeOfDay ?? 0) > 12500
        return Math.random() < (mine ? 0.95 : theirs ? 0.85 : night ? 0.6 : 0.35)
      }
    })

    const pf = config.behavior.pathfinding
    const movements = new Movements(bot)
    movements.canDig = pf.canDig && config.server.platform !== 'bedrock' && !/adventure|spectator/.test(bot.game?.gameMode || '') // no block breaking through ViaBedrock or in adventure
    // Parkour and sprinting are skills too.
    movements.allowParkour = pf.allowParkour
    movements.canOpenDoors = pf.openDoors !== false
    movements.digCost = pf.digCost ?? 4
    movements.placeCost = pf.placeCost ?? 6
    movements.entityCost = pf.entityCost ?? 4
    movements.allowSprinting = pf.allowSprinting && this.intelligence.can('sprint', 'survival')
    // Good guest: don't dig through other players' builds while pathfinding.
    if (config.behavior.noGrief) {
      for (const b of bot.registry.blocksArray) {
        if (/planks$|glass|_bricks$|wool$|concrete|terracotta$|_door$|_bed$|lantern|bookshelf|carpet$|_sign$|_stairs$|_slab$|_fence$|_fence_gate$|_wall$|torch$|smooth_|chiseled_|quartz|_trapdoor$/.test(b.name)) movements.blocksCantBreak.add(b.id)
      }
    }
    movements.allow1by1towers = pf.allow1by1towers
    // Never tunnel through containers or beds that other players placed.
    for (const name of ['chest', 'trapped_chest', 'barrel', 'furnace', 'crafting_table', 'ender_chest']) {
      const id = bot.registry.blocksByName[name]?.id
      if (id !== undefined) movements.blocksCantBreak.add(id)
    }
    avoidHazards(movements, bot.registry) // tripwires, magma, berry bushes, powder snow, campfires...
    // Out of deep water at a sheer bank, which the planner can't do by itself (swim.js).
    attachDoors(movements, { shut: (p) => Boolean(bot._doorways?.shut(p)) })
    attachSteps(movements)
    attachWaterMoves(movements, require('mineflayer-pathfinder/lib/move'), { enabled: () => config.behavior.swimming !== 'off' && config.behavior.swimming !== false })
    this.learning.movement.attach(movements) // steer around places where we died or got stuck
    this.parkour.attach(movements, bot) // skill-limited jumps, learns from every jump
    bot.pathfinder.setMovements(movements)
    bot.pathfinder.thinkTimeout = pf.thinkTimeoutMs

    this.perception = new Perception(this)

    // While it works it still looks up: a monster it has noticed gets dealt with before it lands a hit.
    this.intervals.push(setInterval(() => { safe(() => this.brain?.noticeDanger()); safe(() => this.trailTick()) }, 500))
    // And it keeps reading where it is: the ground ahead, the kind of place, what the hour means, what is worth a
    // few steps. Twice a second, whatever the body is busy with (understand.js).
    this._world = null
    this.intervals.push(setInterval(() => { safe(() => this.mindTick()); safe(() => this.brain?.noticeChance()); safe(() => this.runTick()); safe(() => this.together.tick()) }, 500))

    // Periodic tick (every ~2s): fresh snapshot, body-language reading, feelings decay, forgiveness.
    this.intervals.push(setInterval(() => {
      if (!bot.entity || this.dead) return
      try {
        const state = this.perception.snapshot()
        safe(() => this.notePlayers()) // where the others are, for when they're out of sight (whereabouts.js)
        safe(() => this.noteThings()) // chests, beds, signs, doors: what stands where
        safe(() => this.noteSightings(state)) // trees, ores, water, animals, villages: where they were (places.js)
        safe(() => this.learnFromWatching(state)) // seeing others play teaches a little
        safe(() => this.together.slowTick(state)) // the country it is in, promises whose moment has come
        safe(() => this.noteSpear(state)) // curiosity about the spear, and a spear it now carries
        if (Date.now() - (this.gameResearchAt || 0) > 20000) { this.gameResearchAt = Date.now(); safe(() => this.researchGame()) }
        if (Date.now() - (this.signRulesAt || 0) > 10000) { this.signRulesAt = Date.now(); safe(() => this.etiquette.readSigns(bot.entity.position)) } // "no griefing" signs become rules
        this.reactor.observe(state)
        this.social.observe(state)
        this.social.tickRecovery()
        this.emotions.tick()
        this.tasks.tick()
        this.learning.movement.tick(pf.allowParkour)
        this.longMemory?.consolidate(this.llm, PRIORITY.reflect).catch(() => {})
      } catch (err) {
        log.debug(`perception tick failed: ${err.message}`)
      }
    }, config.perception.intervalMs))

    this.brain.start()
    this.smalltalk.start()
    // Something to work toward from the first second; the planner refines it when it gets round to it.
    setTimeout(() => safe(() => this.goals.ensureStart(inventorySummary(bot))), 1500)
  }

  onEnd (reason) {
    this.log.warn(`Disconnected: ${reason || 'unknown reason'}`)
    this.brain?.stop()
    this.smalltalk?.stop()
    this.executor?.abort('disconnected')
    this.llm.clear('disconnected')
    this.learning.save()
    for (const id of this.intervals.splice(0)) clearInterval(id)
    const switched = this.reconnectNow
    this.reconnectNow = false
    if (this.shuttingDown || this.stopReconnecting || (!this.config.server.reconnect && !switched)) return

    const s = this.config.server
    const delay = switched ? 3000 : Math.min(s.maxReconnectDelayMs, s.reconnectDelayMs * 2 ** this.reconnectAttempts)
    this.reconnectAttempts++
    this.log.info(`Reconnecting in ${Math.round(delay / 1000)}s (attempt ${this.reconnectAttempts})...`)
    setTimeout(() => {
      if (!this.shuttingDown) this.connect().catch((err) => this.log.error(`Reconnect failed: ${errText(err)}`))
    }, delay)
  }

  /** Lines typed into the terminal: "!command" runs an owner command, anything else is said in chat. */
  attachConsole () {
    if (!process.stdin.isTTY) return
    const rl = readline.createInterface({ input: process.stdin })
    const prefix = this.config.behavior.commandPrefix
    rl.on('line', (line) => {
      const text = line.trim()
      if (!text) return
      if (text.startsWith(prefix)) {
        this.responder?.handleCommand('@console', text.slice(prefix.length).trim(), false)
          .catch((err) => this.log.warn(err.message))
      } else if (this.bot?.entity) {
        this.bot.chat(text)
      }
    })
    this.log.info(`Console ready: type to chat, or ${prefix}help for commands.`)
  }

  shutdown () {
    if (this.shuttingDown) return
    this.shuttingDown = true
    this.log.info('Shutting down...')
    this.viewer?.stop()
    this.brain?.stop()
    this.smalltalk?.stop()
    this.executor?.abort('shutdown')
    this.llm.clear('shutdown')
    this.llm.close()
    this.learning.close()
    try { this.bot?.quit('Bye!') } catch { /* already gone */ }
    setTimeout(() => process.exit(0), 1000).unref()
  }
}

// ===========================================================================
// Entry point
// ===========================================================================

/** The session's log file (logfile.js): everything from here on also goes there. Null when it's off or can't be written. */
function openLogFile (config, log) {
  if (config.logging.file === false) return null
  const file = new logfile.LogFile({
    dir: logfile.dirFor(__dirname, config), keep: config.logging.keepFiles, maxMb: config.logging.maxFileMb,
    scrub: logfile.scrubber({ secrets: logfile.secretsOf(config), hosts: logfile.hostsOf(config) })
  })
  if (!file.open(logfile.headerFor({ config, defaults: DEFAULT_CONFIG, root: __dirname, version: require('./package.json').version }))) { log.warn(`No log file this time: ${file.error}`); return null }
  logfile.attach(log, file)
  log.tally = file.tally // the Agent counts what it does in there
  log.info(`Saving this session to ${path.relative(__dirname, file.file)} ("npm run log" shows it).`)
  setInterval(() => file.summary(), 10 * 60000).unref()
  return file
}

function main () {
  const bootLog = createLogger('info')
  let config
  try {
    config = loadConfig(bootLog)
  } catch (err) {
    bootLog.error(err.message)
    process.exit(1)
  }
  const log = createLogger(config.logging.level)
  const file = openLogFile(config, log)
  logfile.watchStalls(log, { onStall: (ms) => { if (log.tally) log.tally.still = Math.max(log.tally.still, ms) } })
  const agent = new Agent(config, log)

  process.on('SIGINT', () => agent.shutdown())
  process.on('SIGTERM', () => agent.shutdown())
  // Closing the window (Windows) or losing the terminal: save first, like Ctrl+C.
  process.on('SIGHUP', () => agent.shutdown())
  if (process.platform === 'win32') process.on('SIGBREAK', () => agent.shutdown())
  process.on('exit', () => file?.close())
  process.on('unhandledRejection', (err) => log.error(`Unhandled rejection: ${err?.stack || err}`))
  process.on('uncaughtException', (err) => log.error(`Uncaught exception: ${err?.stack || err}`))

  agent.attachConsole()
  agent.start().catch((err) => {
    log.error(`Startup failed: ${err.message}`)
    process.exit(1)
  })
}

if (require.main === module) main()

module.exports = { Agent, Brain, ChatResponder, Perception, ChatManager, EventReactor, OllamaClient, loadConfig, deepMerge, parsePluginChat, loginFor, fallbackServer, serverMods, errText, stripThinking, sampleDecisionPrompt, usesCompactPrompt, instructionFromText, analysisSchema, pruneState, stableFirst, unknownSettings, readJson, buildTrainedPrompt, DEFAULT_CONFIG }
