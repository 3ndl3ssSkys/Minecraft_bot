'use strict'
/**
 * A throwaway local Minecraft server (flying-squid) for live tests.
 *
 *   npm install --no-save flying-squid@1.12.0
 *   node test/tools/test-server.js [version=1.16.5] [port=25599] [stone]
 *
 * Superflat world, everyone op (so /give and /tp work). Known quirks — see
 * test/tools/README.md: players only see players who join AFTER them, no PvP
 * damage, no item tossing, no sneak/invisibility metadata, no block-break
 * sound events, and on 1.21.4 broken inventories and no other-player entities.
 */
const mcServer = require('flying-squid')
const version = process.argv[2] || '1.16.5'
const port = Number(process.argv[3] || 25599)
// A third argument "stone" puts 30 blocks of stone under the grass (the plain superflat is 3 blocks of dirt on
// bedrock, so nothing can be dug for there).
const ground = process.argv[4] === 'stone' ? { middleId: require('minecraft-data')(version).blocksByName.stone.id, middleThickness: 30 } : {}
const serv = mcServer.createMCServer({
  motd: 'bot test', port, 'max-players': 10, 'online-mode': false, logging: false,
  gameMode: 0, difficulty: 1, generation: { name: 'superflat', options: { worldHeight: 80, ...ground } },
  kickTimeout: 60000, plugins: {}, modpe: false, 'view-distance': 4, 'player-list-text': { header: '', footer: '' },
  'everybody-op': true, 'max-entities': 100, version
})
// flying-squid keeps a /give count as text ("16"), so a later pickup or /give
// appends to it ("161"), and a count over 127 can't be written: the server then
// drops the rest of that placement without a word. Keep counts as numbers.
serv.on('newPlayer', (player) => {
  const update = player.inventory.updateSlot.bind(player.inventory)
  player.inventory.updateSlot = (slot, item) => {
    if (item && typeof item.count !== 'number') item.count = Math.min(64, Number(item.count) || 1)
    return update(slot, item)
  }
})
console.log(`test server ${version} on port ${port}`)
