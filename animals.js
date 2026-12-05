'use strict'

/**
 * animals.js — pets and rides.
 *
 *   tameAnimal   a wolf with bones, a cat with raw fish, a parrot with seeds (feeding until it takes), a horse,
 *                donkey, mule or llama by getting on until it stops throwing it off. Never someone else's pet.
 *   mountUp      get on a boat, minecart, horse, pig... (a seat next to a friend, or its own horse).
 *   dismount     get off.
 *
 * Steering a boat or a horse isn't something this client can do (the game moves vehicles on the rider's side and
 * Mineflayer doesn't simulate it), so riding is for being a passenger, taming, and sitting still.
 */

const TAME_FOOD = { wolf: ['bone'], cat: ['cod', 'salmon'], ocelot: ['cod', 'salmon'], parrot: ['wheat_seeds', 'melon_seeds', 'pumpkin_seeds', 'beetroot_seeds'] }
const TAME_BY_RIDING = new Set(['horse', 'donkey', 'mule', 'llama', 'trader_llama', 'camel'])
const RIDEABLE = /^(boat|.*_boat|.*_raft|.*_chest_boat|chest_boat|minecart|horse|donkey|mule|pig|strider|camel|llama|happy_ghast)$/
const ALIAS = { dog: 'wolf', dogs: 'wolf', wolves: 'wolf', kitty: 'cat', kitten: 'cat', cats: 'cat', horses: 'horse', pony: 'horse', parrots: 'parrot', llamas: 'llama', donkeys: 'donkey' }

/** The animal a request means ("dog" → wolf), or null if it isn't one that can be tamed. */
function tameKind (word) {
  const w = String(word || '').toLowerCase().trim().replace(/\s+/g, '_')
  const k = ALIAS[w] || w
  return TAME_FOOD[k] || TAME_BY_RIDING.has(k) ? k : null
}

/**
 * What taming this needs from what it carries: { how: 'feed', food, have } | { how: 'ride' } | { missing: text }.
 */
function tamePlan (kind, inv = {}) {
  if (TAME_BY_RIDING.has(kind)) return { how: 'ride' }
  const foods = TAME_FOOD[kind]
  if (!foods) return { missing: `a ${kind} can't be tamed` }
  const food = foods.find((f) => (inv[f] || 0) > 0)
  return food ? { how: 'feed', food, have: inv[food] } : { missing: `${foods[0].replace(/_/g, ' ')} (${kind === 'wolf' ? 'skeletons drop bones' : kind === 'parrot' ? 'seeds come from grass' : 'raw cod or salmon from fishing'})` }
}

function install (ACTIONS, h, SHORT = {}) {
  const { argString, ActionError, sleep, gotoGoal, goals, findInventoryItem, throwIfAborted } = h
  const invCounts = (bot) => { const c = {}; for (const i of bot.inventory.items()) c[i.name] = (c[i.name] || 0) + i.count; return c }
  const protectedBy = (ctx, e) => { try { return ctx.etiquette?.protectedMob?.(e) || null } catch { return null } }
  const nearest = (bot, pred, max = 24) => Object.values(bot.entities).filter((e) => e !== bot.entity && e.position && e.position.distanceTo(bot.entity.position) < max && pred(e))
    .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0]

  ACTIONS.tameAnimal = {
    description: 'Tame an animal nearby so it is yours: a wolf (bones), a cat (raw cod or salmon), a parrot (seeds), or a horse, donkey, mule or llama (by getting on until it accepts you). Never someone else\'s pet.',
    params: { animal: 'wolf | cat | parrot | horse | donkey | mule | llama' },
    async run (ctx, args) {
      const { bot } = ctx
      const kind = tameKind(argString(args, 'animal'))
      if (!kind) throw new ActionError('UNKNOWN', `You can't tame a "${args.animal}". Tameable: wolf, cat, parrot, horse, donkey, mule, llama.`)
      const plan = tamePlan(kind, invCounts(bot))
      if (plan.missing) throw new ActionError('MISSING_ITEM', `To tame a ${kind} you need ${plan.missing}.`)
      const target = nearest(bot, (e) => e.name === kind && !protectedBy(ctx, e))
      if (!target) throw new ActionError('NOT_FOUND', nearest(bot, (e) => e.name === kind) ? `That ${kind} already belongs to someone.` : `No ${kind} within 24 blocks.`)
      if (plan.how === 'feed') {
        let fed = 0
        for (let i = 0; i < Math.min(12, plan.have); i++) {
          throwIfAborted(ctx)
          if (!bot.entities[target.id]) break
          await gotoGoal(ctx, new goals.GoalFollow(target, 2), { timeoutMs: 12000, label: `the ${kind}` }).catch((e) => { if (e.code === 'ABORTED') throw e })
          const food = findInventoryItem(bot, plan.food)
          if (!food) break
          await bot.equip(food, 'hand')
          await bot.lookAt(target.position.offset(0, (target.height || 0.8) * 0.7, 0), true)
          await bot.activateEntity(target).catch(() => {})
          fed++
          await sleep(500)
          if (protectedBy(ctx, target)) { // tamed: the game marks it as owned
            ctx.memory?.addEvent?.('pet', `You tamed a ${kind}. It's yours now.`)
            return `Tamed the ${kind} with ${fed} ${plan.food.replace(/_/g, ' ')}. It's yours now.`
          }
        }
        throw new ActionError('NOT_YET', `Fed the ${kind} ${fed} ${plan.food.replace(/_/g, ' ')} and it still isn't tame. It can take a few more.`)
      }
      // Horses and the like: get on, get thrown off, get on again, until it lets you stay.
      for (let i = 0; i < 8; i++) {
        throwIfAborted(ctx)
        await gotoGoal(ctx, new goals.GoalFollow(target, 2), { timeoutMs: 12000, label: `the ${kind}` }).catch((e) => { if (e.code === 'ABORTED') throw e })
        if (bot.heldItem) await bot.unequip('hand').catch(() => {})
        bot.mount(target)
        await sleep(2500)
        if (bot.vehicle && protectedBy(ctx, target)) break
        if (bot.vehicle) { await sleep(3000); if (bot.vehicle) break } // still on after a while: it has accepted it
      }
      if (!bot.vehicle) throw new ActionError('NOT_YET', `The ${kind} keeps throwing you off. Try again (it gets easier each time).`)
      bot.dismount()
      ctx.memory?.addEvent?.('pet', `You tamed a ${kind}. It needs a saddle to ride.`)
      return `Tamed the ${kind}: it lets you stay on now. It needs a saddle to be ridden.`
    }
  }

  ACTIONS.mountUp = {
    description: 'Get on something nearby: a boat, minecart, horse, pig, camel... (e.g. the seat next to a friend in their boat). You can sit and ride along; you can\'t steer it yourself.',
    params: { target: 'optional: boat | minecart | horse | ... or an entity id (default: the nearest thing you can ride)' },
    async run (ctx, args) {
      const { bot } = ctx
      if (bot.vehicle) return 'You are already riding something.'
      const want = argString(args, 'target', { def: '' }).toLowerCase()
      const id = Number(want)
      const e = Number.isInteger(id) && bot.entities[id] ? bot.entities[id] : nearest(bot, (x) => RIDEABLE.test(x.name || '') && (!want || (x.name || '').includes(want)), 16)
      if (!e) throw new ActionError('NOT_FOUND', `Nothing to get on within 16 blocks${want ? ` (no ${want})` : ''}.`)
      await gotoGoal(ctx, new goals.GoalFollow(e, 2), { timeoutMs: 15000, label: `the ${e.name}` }).catch((err) => { if (err.code === 'ABORTED') throw err })
      bot.mount(e)
      for (let i = 0; i < 20 && !bot.vehicle; i++) await sleep(100)
      if (!bot.vehicle) throw new ActionError('FAILED', `Couldn't get on the ${String(e.name).replace(/_/g, ' ')} (full, or it won't let you).`)
      return `Got on the ${String(e.name).replace(/_/g, ' ')}.`
    }
  }

  ACTIONS.dismount = {
    description: 'Get off whatever you are riding.',
    params: {},
    async run (ctx) {
      const { bot } = ctx
      if (!bot.vehicle) return 'You are not riding anything.'
      bot.dismount()
      for (let i = 0; i < 20 && bot.vehicle; i++) await sleep(100)
      return 'Got off.'
    }
  }

  SHORT.tameAnimal = 'tame a wolf (bones), cat (raw fish), parrot (seeds) or horse (get on it)'
  SHORT.mountUp = 'get on a boat, minecart or animal nearby (as a passenger)'
  SHORT.dismount = 'get off what you are riding'
}

module.exports = { install, tameKind, tamePlan, TAME_FOOD, RIDEABLE }
