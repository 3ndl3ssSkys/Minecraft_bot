# Combat in Minecraft Java 26.1: mechanics, numbers, and what players at each skill level do

Scope: Java Edition 26.1 (released 2026-03-24, protocol 775, per [mcmeta 26.1 version.json](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/version.json)). Researched 2026-12-06.

How to read the source labels:

- **[DATA 26.1]** = the game's own generated data for 26.1 (item components, enchantments, tags) as mirrored by misode/mcmeta. Primary. Where I diffed it against 1.21.11 it says so.
- **[CODE 26.1.2]** / **[CODE 1.21.11]** = unchanged vanilla lines visible as context in PaperMC's patch files for that branch (lines without a `+`). Primary for the lines quoted. Paper has no `26.1` branch, only `ver/26.1.2`; treat as "26.1 line".
- **[REIMPL]** = MinestomPvP, an open-source re-implementation of vanilla combat built against Minestom 26.1.1 (commit 0572a23). Secondary, but it is code, and it agrees with the Paper context wherever both exist.
- **[WIKI digest]** / **[GUIDE digest]** = a web-search digest of that page. I could not open any wiki, Mojang or guide page from this session (only raw.githubusercontent.com and npm resolve), so these are second-hand and are marked as such.
- Bot verdicts use: **matches / differs (right value) / could not verify**.

Limits of this pass: the shared web-search budget ran out partway through, so several player-habit questions (crystal PvP detail, fight decision guides, strafe timing data, most mob-by-mob technique) have thin sourcing. That is stated in each Gaps list.

---

## 1. Attack cooldown, damage, crits, sweeps, sprint hits, reach, invulnerability, and 1.21.x / 26.1 changes

### Takeaway
The melee core is unchanged from 1.9 through 26.1: damage scales as `0.2 + 0.8·s²` with cooldown charge `s`, a hit above 0.9 charge can be a crit (×1.5, needs falling and **not sprinting**), a sprint-knockback hit, or a sweep (only one of the three), and a hurt target ignores equal-or-smaller damage for 10 ticks. What changed around 26.1 is plumbing: attacks have their own packet, the server checks reach against the held item's `attack_range`, and it ignores plain attack packets while a spear is in hand.

### Cited Findings

**Weapon numbers (26.1; identical in 1.21.11 for everything in this table).** Attack damage = player base 1 + the item's modifier; cooldown ticks = 20 / attack speed. — [DATA 26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json), diffed against [DATA 1.21.11](https://raw.githubusercontent.com/misode/mcmeta/1.21.11-summary/item_components/data.json)

| Weapon | Damage wood / stone / copper / iron / gold / diamond / netherite | Attack speed | Cooldown |
| --- | --- | --- | --- |
| Sword | 4 / 5 / 5 / 6 / 4 / 7 / 8 | 1.6 (all) | 12.5 ticks = 625 ms |
| Axe | 7 / 9 / 9 / 9 / 7 / 9 / 10 | 0.8 / 0.8 / **0.8** / 0.9 / 1.0 / 1.0 / 1.0 | 1250 / 1250 / **1250** / 1111 / 1000 / 1000 / 1000 ms |
| Pickaxe | 2 / 3 / 3 / 4 / 2 / 5 / 6 | 1.2 (all) | 16.67 ticks = 833 ms |
| Shovel | 2.5 / 3.5 / 3.5 / 4.5 / 2.5 / 5.5 / 6.5 | 1.0 (all) | 1000 ms |
| Hoe | 1 (all) | 1 / 2 / 2 / 3 / 1 / 4 / 4 | 1000 / 500 / 500 / 333 / 1000 / 250 / 250 ms |
| Spear (jab) | 1 / 2 / 2 / 3 / 1 / 4 / 5 | 1.538 / 1.333 / 1.176 / 1.053 / 1.053 / 0.952 / 0.870 | 13 / 15 / 17 / 19 / 19 / 21 / 23 ticks = 650 / 750 / 850 / 950 / 950 / 1050 / 1150 ms |
| Mace | 6 (1 + 5) | 0.6 | 33.3 ticks = 1667 ms |
| Trident (melee) | 9 (1 + 8) | 1.1 | 18.2 ticks = 909 ms |
| Fist / other items | 1 | 4.0 (attribute default) | 5 ticks = 250 ms |

- Durability (26.1): wood 59, stone 131, copper 190, iron 250, gold 32, diamond 1561, netherite 2031 for swords, tools and spears alike; mace 500, trident 250, shield 336, bow 384, crossbow 465. — [DATA 26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json)
- Axes, pickaxes, shovels and hoes lose 2 durability per attack (`weapon.item_damage_per_attack: 2`); swords, spears, mace and trident use the default. — [DATA 26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json)
- Attribute ranges in minecraft-data 26.1: attack speed default 4.0, attack knockback 0–5, knockback resistance 0–1, armor 0–30, toughness 0–20, sweeping damage ratio 0–1. — [PrismarineJS/minecraft-data, data/pc/26.1/attributes.json (local npm copy 3.119.0)](https://github.com/PrismarineJS/minecraft-data/tree/master/data/pc/26.1)

**Cooldown and damage scaling.**
- Charge is `clamp((ticksSinceLastAttack + 0.5) / (20 / attackSpeed), 0, 1)`; vanilla looks half a tick ahead. — [azalea attack.rs (client re-implementation, tracks 26.3)](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-client/src/plugins/attack.rs); same in [REIMPL VanillaAttackCooldownFeature](https://github.com/TogAr2/MinestomPvP/blob/master/src/main/java/io/github/togar2/pvp/feature/cooldown/VanillaAttackCooldownFeature.java)
- The player's attack reads `attackStrengthScale = getAttackStrengthScale(0.5F)`, scales enchantment damage linearly (`magicBoost = attackStrengthScale * (enchanted − base)`), and scales base damage by `baseDamageScaleFactor()`. — [CODE 26.1.2 Player.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/player/Player.java.patch); same lines in [CODE 1.21.11](https://raw.githubusercontent.com/PaperMC/Paper/ver/1.21.11/paper-server/patches/sources/net/minecraft/world/entity/player/Player.java.patch)
- Base damage multiplier is `0.2 + s² · 0.8`; enchantment damage is multiplied by `s`. — [REIMPL VanillaAttackFeature lines 228–229](https://github.com/TogAr2/MinestomPvP/blob/master/src/main/java/io/github/togar2/pvp/feature/attack/VanillaAttackFeature.java); the same formula with the +0.5 offset is given by [craftdex damage page (GUIDE digest, labelled 26.3)](https://craftdex.net/mechanics/damage). The search digest also surfaced older wiki history text describing a "linear 50–100%" 1.9 snapshot formula; that is history, not the current rule.
- `fullStrengthAttack = attackStrengthScale > 0.9F` gates crits, sprint knockback and sweeps. — [CODE 26.1.2 Player.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/player/Player.java.patch). The wiki states this as "an attack cooldown of 84.8% or above". — [minecraft.wiki Melee attack (WIKI digest)](https://minecraft.wiki/w/Melee_attack)

**Critical hits.**
- `criticalAttack = fullStrengthAttack && canCriticalAttack(entity)`, then `baseDamage *= 1.5F`; the mace's fall bonus (`getAttackDamageBonus`) is added before the ×1.5, enchantment damage after. — [CODE 26.1.2 Player.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/player/Player.java.patch)
- Conditions: strong hit, falling (vertical velocity < 0), not on ground, not climbing, no Blindness, not riding, and in 1.9+ **not sprinting**. — [REIMPL VanillaCriticalFeature](https://github.com/TogAr2/MinestomPvP/blob/master/src/main/java/io/github/togar2/pvp/feature/attack/VanillaCriticalFeature.java). Guides add "not in water". — [mc-mod.net crit requirements (GUIDE digest)](https://www.mc-mod.net/how-to-calculate-critical-hit-damage-requirements/)
- "Sprint-knockback attacks cannot be performed at the same time as critical hits or sweep attacks." — [minecraft.wiki Melee attack (WIKI digest)](https://minecraft.wiki/w/Melee_attack)

**Sprint knockback and whether attacking cancels sprint.**
- A sprinting strong hit adds one knockback level. — [REIMPL VanillaAttackFeature line 268](https://github.com/TogAr2/MinestomPvP/blob/master/src/main/java/io/github/togar2/pvp/feature/attack/VanillaAttackFeature.java)
- Yes, it still cancels sprint, in both 1.21.11 and 26.1.2: inside `if (knockbackAmount > 0.0F)` the attacker's horizontal velocity is multiplied by 0.6 and `this.setSprinting(false)` runs. So it happens on hits that carry knockback (a sprint hit or a Knockback enchantment), not on every swing. — [CODE 26.1.2 Player.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/player/Player.java.patch); [CODE 1.21.11](https://raw.githubusercontent.com/PaperMC/Paper/ver/1.21.11/paper-server/patches/sources/net/minecraft/world/entity/player/Player.java.patch)
- Base knockback strength is 0.4 horizontal, 0.5 extra per knockback level; the target's velocity becomes `old/2 − push` horizontally and, on the ground, `min(0.4, old.y/2 + power)` vertically; all scaled by `1 − knockback_resistance`. — [CODE 26.1.2 LivingEntity.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/LivingEntity.java.patch); [REIMPL KnockbackSettings](https://github.com/TogAr2/MinestomPvP/blob/master/src/main/java/io/github/togar2/pvp/feature/knockback/KnockbackSettings.java)

**Sweep attacks.**
- A sweep needs: strong hit, not a crit, not a sprint hit, on the ground, moving slower than walking speed that tick, and a sword in hand. — [REIMPL VanillaSweepingFeature](https://github.com/TogAr2/MinestomPvP/blob/master/src/main/java/io/github/togar2/pvp/feature/attack/VanillaSweepingFeature.java)
- It hits entities in the target's box grown by 1.0 × 0.25 × 1.0 that are within 3 blocks of the attacker (`distanceToSqr < 9.0`), with 0.4 knockback. — [CODE 26.1.2 Player.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/player/Player.java.patch); [REIMPL VanillaSweepingFeature](https://github.com/TogAr2/MinestomPvP/blob/master/src/main/java/io/github/togar2/pvp/feature/attack/VanillaSweepingFeature.java)
- Sweep damage is `1 + ratio × attack damage`; Sweeping Edge sets the ratio to level / (level + 1): 0.5, 0.667, 0.75. — [DATA 26.1 sweeping_edge.json](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/sweeping_edge.json); [REIMPL VanillaSweepingFeature](https://github.com/TogAr2/MinestomPvP/blob/master/src/main/java/io/github/togar2/pvp/feature/attack/VanillaSweepingFeature.java)
- Sweeping Edge goes only on swords (`enchantable/sweeping` = `#swords`). — [DATA 26.1 tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/item/enchantable/sweeping.json)

**Reach.**
- The default `attack_range` is min 0, max 3.0 (creative 5.0), hitbox margin 0.3, mob factor 1.0. Only the seven spears override it in 26.1. — [CODE 26.1.2 AttackRange.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/item/component/AttackRange.java.patch); [DATA 26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json)
- Server check in 26.1.2: `player.isWithinAttackRange(mainHandItem, targetBounds, 3.0)` (the held item's range against the target's bounding box, with 3.0 of slack). In 1.21.11 it was `isWithinEntityInteractionRange(entityOrPart, 3.0)`. — [CODE 26.1.2 ServerGamePacketListenerImpl.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/server/network/ServerGamePacketListenerImpl.java.patch); [CODE 1.21.11](https://raw.githubusercontent.com/PaperMC/Paper/ver/1.21.11/paper-server/patches/sources/net/minecraft/server/network/ServerGamePacketListenerImpl.java.patch)

**Invulnerability ticks.**
- On a full hit `invulnerableTime = 20` and `hurtTime = 10`. While `invulnerableTime > 10` (and the damage type is not `bypasses_cooldown`) a new hit is dropped if `damage <= lastHurt`; a bigger one deals only the difference. — [CODE 26.1.2 LivingEntity.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/LivingEntity.java.patch); same logic in [REIMPL VanillaDamageFeature](https://github.com/TogAr2/MinestomPvP/blob/master/src/main/java/io/github/togar2/pvp/feature/damage/VanillaDamageFeature.java)

**Changes in 1.21.x, 1.21.11 and 26.1.**
- 1.21.5: weapon, tool, armor and shield behaviour moved to data components (`weapon`, `tool`, `blocks_attacks`); `weapon.can_disable_blocking` became `disable_blocking_for_seconds` (snapshot 25w04a). — [NeoForge 1.21.5 primer (digest)](https://docs.neoforged.net/primer/docs/1.21.5); [Mojang 25w04a notes (digest)](https://minecraft.net/en-us/article/minecraft-snapshot-25w04a)
- 1.21.11 (9 Dec 2025, protocol 774): spears, Lunge, the `attack_range`, `piercing_weapon`, `kinetic_weapon`, `minimum_attack_charge`, `swing_animation` components, and player action `STAB`. — [Mojang 1.21.11 notes (digest)](https://feedback.minecraft.net/hc/en-us/articles/41809981427213-Minecraft-Java-Edition-1-21-11-Mounts-of-Mayhem); [packetevents DiggingAction](https://raw.githubusercontent.com/retrooper/packetevents/2.0/api/src/main/java/com/github/retrooper/packetevents/protocol/player/DiggingAction.java)
- 26.1 protocol: three new serverbound play packets versus 1.21.11: `attack` (0x01, just `entityId`), `spectate_entity`, `set_game_rule`. `use_entity` lost its `mouse` field and is now `target, hand, location (lpVec3), sneaking`. — [PrismarineJS/minecraft-data, data/pc/26.1/protocol.json vs data/pc/1.21.11/protocol.json (local npm copy 3.119.0)](https://github.com/PrismarineJS/minecraft-data/tree/master/data/pc/26.1); confirmed by [azalea s_attack.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-protocol/src/packets/game/s_attack.rs) and [azalea s_interact.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-protocol/src/packets/game/s_interact.rs)
- minecraft-data flags this as feature `attackUsesOwnPacket` for 26.1, and Mineflayer 4.39 `bot.attack` writes the `attack` packet when the flag is set. — [PrismarineJS/minecraft-data features.json (local npm copy 3.119.0)](https://github.com/PrismarineJS/minecraft-data/blob/master/data/pc/common/features.json)
- 26.1.2 server: `handleAttack` does nothing when the main-hand item has `piercing_weapon` (`if (!mainHandItem.has(DataComponents.PIERCING_WEAPON))`). In 1.21.11 vanilla `onAttack` had no such check. — [CODE 26.1.2 ServerGamePacketListenerImpl.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/server/network/ServerGamePacketListenerImpl.java.patch); [CODE 1.21.11](https://raw.githubusercontent.com/PaperMC/Paper/ver/1.21.11/paper-server/patches/sources/net/minecraft/server/network/ServerGamePacketListenerImpl.java.patch)
- 26.1: "Updated the dismount speed thresholds for Spears to match Bedrock." — [Mojang 26.1 notes (digest)](https://feedback.minecraft.net/hc/en-us/articles/44551668333837-Minecraft-Java-Edition-26-1). The data diff shows exactly this and nothing else among combat components (see section 2).
- No sword, axe, mace, trident, shield, bow, crossbow or armor component changed between 1.21.11 and 26.1. — diff of [DATA 26.1](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json) and [DATA 1.21.11](https://raw.githubusercontent.com/misode/mcmeta/1.21.11-summary/item_components/data.json)

### Inferences
- How invulnerability limits clicking: a target can take a full hit at most every 10 ticks (2 per second). A sword recharges in 12.5 ticks, so waiting for the cooldown costs nothing against the cap, while spam-clicking lands 0.2–0.4× hits that are then mostly swallowed by the 10-tick window and reset the attacker's cooldown each time. This follows from the two code facts above.
- "84.8%" (wiki) and "charge > 0.9 with the +0.5 tick look-ahead" (code) describe the same gate from two angles; I could not reproduce the exact 84.8 figure from the formula, so treat the code form as authoritative.
- On a Mineflayer bot the sprint flag is server-side after a knockback hit: the server sets it false and only an explicit start-sprinting packet restores it. A W-tap (release and re-press) is therefore what re-arms the next knockback hit, same as for a real client.

**Bot values (combat.js `attackCooldown`, melee loop):**

| Bot value | Verdict |
| --- | --- |
| Sword 625 ms | matches |
| Trident 910 ms | matches (909) |
| Mace 1670 ms | matches (1667) |
| Axes: wooden/stone 1250, iron 1110, others 1000 | **differs for copper**: `copper_axe` is attack speed 0.8 = 1250 ms; the regex `^(wooden|stone)_` sends it to 1000. Rest matches. |
| Pickaxe 830, shovel 1000 | matches |
| Hoe 500 flat | differs by tier (wood/gold 1000, stone/copper 500, iron 333, diamond/netherite 250); low impact |
| Other items 250 ms | matches (attack speed 4) |
| `cooldown * 0.9` when the target is blocking | matches the gate only loosely: a hit is "strong" above 0.9 charge, but the axe's shield disable does not need charge at all (section 3) |
| Jump crit while the `sprint` control is held (`wantForward` sets sprint, then it jumps and swings while falling) | **differs**: a crit requires not sprinting. With sprint re-armed by the W-tap the falling hit is a sprint-knockback hit, not a crit. Release sprint before the falling swing, or choose per hit: knockback hit or crit. |
| `velocity.y < −0.05` and off the ground for a crit | matches (falling, not on ground) |
| Swing allowed at `d <= 3.2`, melee zone under 3.4 (feet-to-feet distance) | could not verify exactly: reach is 3.0 from the eyes to the target's box; 3.2 centre-to-centre is about 2.9 to the box edge on level ground, so it is plausible |
| W-tap: forward and sprint released for 90 ms after a hit | matches the guides' "re-press within 2–3 ticks" (section 5) |
| Beginners swing at 50% of cooldown (`cooldownDiscipline` 0.5 + 0.5·skill) | consistent with the formula (0.4× damage at half charge); the habit itself is unmeasured |
| 26.1 `attack` packet | matches: Mineflayer 4.39 switches on `attackUsesOwnPacket` |

### Gaps
- `baseDamageScaleFactor()` and `canCriticalAttack()` bodies were not visible in any primary source I could reach; the formula and the crit list rest on the re-implementation and guide digests.
- The "not in water" crit condition and anything about Slow Falling or Levitation is from guides only.
- I could not open Mojang's 26.1 notes; the protocol diff covers packets, but other 26.1 combat notes (if any) are unread. feedback.minecraft.net and minecraft.net do not resolve from this session.
- Whether 26.1.0 (not just 26.1.2) already ignores attack packets with a spear in hand is unconfirmed.

---

## 2. Spears (1.21.11 "Mounts of Mayhem"): mechanics, packets, mobs, and how rare they are

### Takeaway
A jab is a full-charge-only stab from 2.0 to 4.5 blocks sent as player action `STAB` (id 7 from 1.21.11 through 26.2, id 8 from 26.3), and a charge is "hold use": damage = multiplier × closing speed in blocks per second, with separate speed gates for damage (4.6), knockback (5.1) and dismounting (9–14 in 26.1, raised from 7–10 in 1.21.11). Every per-tier number in the bot's `SPEARS` table matches the 26.1 data; the things to fix are around it (the +1 in `jabDps`, the "plain attacks" fallback, and the 26.3 action id).

### Cited Findings

**Per-tier data (26.1).** — [DATA 26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json)

| Spear | Jab damage | Attack speed / cooldown | Durability | Charge multiplier | Delay before the charge bites | Damage window | Knockback window | Dismount window | Dismount min speed 26.1 (1.21.11) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Wooden | 1 | 1.538 / 13 t | 59 | 0.7 | 15 t | 300 t | 200 t | 100 t | 14.0 (unchanged) |
| Stone | 2 | 1.333 / 15 t | 131 | 0.82 | 14 t | 275 t | 180 t | 90 t | 13.0 (10.0) |
| Copper | 2 | 1.176 / 17 t | 190 | 0.82 | 13 t | 250 t | 165 t | 80 t | 12.0 (9.0) |
| Iron | 3 | 1.053 / 19 t | 250 | 0.95 | 12 t | 225 t | 135 t | 50 t | 11.0 (8.0) |
| Golden | 1 | 1.053 / 19 t | 32 | 0.7 | 14 t | 275 t | 170 t | 70 t | 13.0 (10.0) |
| Diamond | 4 | 0.952 / 21 t | 1561 | 1.075 | 10 t | 200 t | 130 t | 60 t | 10.0 (7.5) |
| Netherite | 5 | 0.870 / 23 t | 2031 | 1.2 | 8 t | 175 t | 110 t | 50 t | 9.0 (7.0) |

- All spears share: damage needs `min_relative_speed` 4.6; knockback needs `min_speed` 5.1; `forward_movement` 0.38; `use_effects` `can_sprint: true`, `speed_multiplier: 1.0` (no slowdown while holding the charge); `minimum_attack_charge: 1.0`; damage type `minecraft:spear`; swing animation `stab` lasting exactly the cooldown. — [DATA 26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json)
- Reach: `min_reach` 2.0, `max_reach` 4.5, creative 2.0–6.5, `hitbox_margin` 0.125, `mob_factor` 0.5. — [DATA 26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json). Mojang's note says the same in words: a mob's spear range is half the player's, and mobs can deal damage, dismount and knock back at lower speeds than players. — [Mojang 1.21.11 notes (digest)](https://feedback.minecraft.net/hc/en-us/articles/41809981427213-Minecraft-Java-Edition-1-21-11-Mounts-of-Mayhem)
- The only 1.21.11 → 26.1 difference in any spear component is the dismount `min_speed` column above (wooden unchanged). — diff of [DATA 26.1](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json) and [DATA 1.21.11](https://raw.githubusercontent.com/misode/mcmeta/1.21.11-summary/item_components/data.json); Mojang: "to match Bedrock" — [Mojang 26.1 notes (digest)](https://feedback.minecraft.net/hc/en-us/articles/44551668333837-Minecraft-Java-Edition-26-1)
- The `kinetic_weapon` fields are: contact cooldown ticks, delay ticks, dismount / knockback / damage conditions (each `max_duration_ticks`, `min_speed`, `min_relative_speed`), forward movement, damage multiplier. — [Paper API KineticWeapon, ver/26.1.2](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-api/src/main/java/io/papermc/paper/datacomponent/item/KineticWeapon.java)

**Jab versus charge, in Mojang's and the wiki's words.**
- The jab is a low-damage attack with knockback on a quick press of attack; the charge is used by holding the use button, and its damage depends on the material, the view angle and the velocity of both player and target. — [Mojang 25w41a / 1.21.11 notes (digest)](https://feedback.minecraft.net/hc/en-us/articles/40290141596301-Minecraft-Java-Edition-Snapshot-25w41a)
- "The damage done by the charge attack is its damage multiplier multiplied by the velocity of the attacker relative to the target in blocks per second." A charge can hit while the user stands still if the target runs onto it. — [minecraft.wiki Spear (WIKI digest)](https://minecraft.wiki/w/Spear)
- Three stages while holding: engaged (damage, knockback and dismount), tired (damage and knockback), disengaged (damage only). — [Sportskeeda spear overview (GUIDE digest)](https://www.sportskeeda.com/minecraft/minecraft-spear-update-everything-need-know); these map onto the three window columns in the table.
- A charge that spears five mobs gives the "Mob Kabob" advancement (trigger `spear_mobs`, count 5), so one charge pierces several targets. — [DATA 26.1 advancement](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/advancement/adventure/spear_many_mobs.json)
- Spear damage is in the `no_knockback` damage-type tag (knockback is applied by the stab code on its own flag), and counts as a player attack. — [DATA 26.1 no_knockback tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/damage_type/no_knockback.json); [is_player_attack tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/damage_type/is_player_attack.json)
- The server's stab routine is `stabAttack(slot, target, baseDamage, dealsDamage, dealsKnockback, dismounts)`; it scales by `baseDamageScaleFactor()` and can deflect redirectable projectiles when it deals knockback. — [CODE 26.1.2 Player.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/player/Player.java.patch)

**Lunge (26.1 data).** — [DATA 26.1 lunge.json](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/lunge.json)
- Max level III, spears only (`enchantable/lunge` = `#spears`).
- Effect runs after a piercing attack (the jab): a horizontal impulse along the look direction of 0.458 blocks/tick per level (0.458 / 0.916 / 1.374), 4 exhaustion per level (4 / 8 / 12), 1 durability, a lunge sound.
- Requirements: not riding anything, not gliding on an elytra, not in water, and for survival players a food level of at least 7.
- Guides: Lunge III "burst speed 27.48" (= 1.374 × 20, consistent with the data), and the standard combo is jab to lunge, then immediately lower the spear so the charge uses the lunge's speed. — [gamertagmythras spear guide (GUIDE digest)](https://gamertagmythras.com/blog/minecraft/minecraft-spear-guide)

**Enchantments and loot.**
- Spears take the sword-family melee enchantments (they are in `enchantable/melee_weapon` and `sharp_weapon`: Sharpness, Knockback, Fire Aspect and the like) plus Lunge, but not Sweeping Edge. — [DATA 26.1 tags melee_weapon](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/item/enchantable/melee_weapon.json), [sharp_weapon](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/item/enchantable/sharp_weapon.json)
- Chest loot with spears in 26.1: stone (ocean ruins), iron (buried treasure), copper and iron (village weaponsmith), diamond (bastion treasure, end city). — [DATA 26.1 loot tables](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/loot_table/chests/underwater_ruin_small.json)

**Mobs.**
- "Zombies, Husks, Zombified Piglins and Piglins know how to charge with a Spear." — [Mojang 1.21.11 notes (digest)](https://feedback.minecraft.net/hc/en-us/articles/41809981427213-Minecraft-Java-Edition-1-21-11-Mounts-of-Mayhem)
- Piglins prefer two weapons: crossbow and golden spear. — [DATA 26.1 piglin_preferred_weapons](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/item/piglin_preferred_weapons.json)
- New undead in the 26.1 tags: `parched` (a skeleton), `camel_husk` and `zombie_nautilus` (zombies). — [DATA 26.1 skeletons tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/skeletons.json), [zombies tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/zombies.json)

**Packets.**
- The serverbound player-action enum gained `STAB` in 1.21.11. Wire ids before 26.3: 0 start dig, 1 abort, 2 finish, 3 drop stack, 4 drop item, 5 release use item, 6 swap hands, **7 stab**. In 26.3 a new `CHANGE_DESTROY_DIRECTION` was inserted at 1, so every id after 0 moves up one and **stab becomes 8**. — [packetevents DiggingAction](https://raw.githubusercontent.com/retrooper/packetevents/2.0/api/src/main/java/com/github/retrooper/packetevents/protocol/player/DiggingAction.java)
- The packet layout is the same in 1.21.11 and 26.1: `status varint, location position, face i8, sequence varint`. minecraft-data gives `status` as a bare varint with no named values, so it neither confirms nor denies id 7. — [PrismarineJS/minecraft-data protocol.json for 1.21.11 and 26.1 (local npm copy 3.119.0)](https://github.com/PrismarineJS/minecraft-data/tree/master/data/pc/26.1)
- azalea's enum (tracking 26.3) still lists only ids 0–6, i.e. it has neither the stab nor the new 26.3 entry. Absence there is not evidence. — [azalea s_player_action.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-protocol/src/packets/game/s_player_action.rs)
- A held use (the charge) starts with `use_item` (`hand, sequence, rotation`) and ends with player action 5 `RELEASE_USE_ITEM`; both exist unchanged in 26.1. — [PrismarineJS/minecraft-data protocol.json 26.1 (local npm copy 3.119.0)](https://github.com/PrismarineJS/minecraft-data/tree/master/data/pc/26.1); [packetevents DiggingAction](https://raw.githubusercontent.com/retrooper/packetevents/2.0/api/src/main/java/com/github/retrooper/packetevents/protocol/player/DiggingAction.java)
- On 26.1.2 a normal `attack` packet is ignored while the main hand holds a piercing weapon. — [CODE 26.1.2 ServerGamePacketListenerImpl.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/server/network/ServerGamePacketListenerImpl.java.patch)

**How rare, and how users fight.**
- No usage statistics exist in anything I found. Player opinion on Mojang's feedback site splits: "useless in survival when compared to the sword", "useless in daily combat", damage "too low" next to the mace; against that, "basically no mob can hit you when using the spear" and complaints that it is a cheap "horizontal mace". — [feedback post "Spear feels too weak in 25w41a" (digest)](https://feedback.minecraft.net/hc/en-us/community/posts/40274197022861/comments/40430717075853); [feedback post "THE SPEAR WILL RUIN PVP" (digest)](https://feedback.minecraft.net/hc/en-us/community/posts/40765596211469-THE-SPEAR-WILL-RUIN-PVP)
- Guides sell it on reach ("4.5 blocks against 3", several targets at once) and on speed: sprint-charge, horse, elytra dive. — [gamertagmythras spear guide (GUIDE digest)](https://gamertagmythras.com/blog/minecraft/minecraft-spear-guide); [gurugamer spear guide (GUIDE digest)](https://gurugamer.com/pc-console/ultimate-guide-to-the-minecraft-spear-25720)
- Rough charge figures quoted by one guide: sprinting at 5.6 blocks/s about 3–6 HP, a fast horse at 14 blocks/s about 10–17 HP, elytra with rockets at 33.5 blocks/s about 23–40 HP. Two guides disagree on the netherite elytra figure (41 versus 37). — [minecraft-guides.com spear page (GUIDE digest)](https://www.minecraft-guides.com/vanilla/weapons/spear/); [gamertagmythras (GUIDE digest)](https://gamertagmythras.com/blog/minecraft/minecraft-spear-guide)
- In competitive PvP the spear's main use was as half of an "attribute swap": swap hotbar slots within the attack so the spear's reach (or the mace's smash) applies to another weapon's hit ("reach-hitting", "lunge swapping", "breach swapping", "stun slamming"). Forum posts say Mojang then changed the order of hotbar / attack / use handling and broke these. — [feedback thread on the attribute-swap patch (digest)](https://feedback.minecraft.net/hc/en-us/community/posts/46288972778893)

### Inferences
- Charge damage by the wiki formula, on foot at sprint speed (about 5.6 blocks/s) against a standing target: wooden 3.9, iron 5.3, diamond 6.0, netherite 6.7. Walking (about 4.3 blocks/s) is under the 4.6 gate and deals nothing unless the target is closing. This agrees with the bot's comment that "a sprint on foot only stings".
- Dismounting on 26.1 needs the attacker itself to move at 9–14 blocks/s, so it is a horse, dive or elytra move; a sprint on foot never dismounts. On 1.21.11 the gates were 7–10.
- `minimum_attack_charge: 1.0` reads as "the jab is refused until the cooldown is full", so a spear cannot be spam-jabbed the way a sword can be spam-swung.
- Lunge cannot fire while gliding or in water, so "Lunge plus elytra" combos work by lunging on the ground first; the charge itself has no such restriction.
- Spears are rare by every qualitative signal (weak jab, feedback complaints, guides needing to argue for it), which supports the bot's `spear.role` design. It is an inference, not a measurement.

**Bot values (spear.js, combat.js):**

| Bot value | Verdict |
| --- | --- |
| `SPEARS.*.jab` 1 / 2 / 2 / 3 / 1 / 4 / 5 | matches (26.1 and 1.21.11) |
| `cooldownMs` 650 / 750 / 850 / 950 / 950 / 1050 / 1150 | matches |
| `charge` 0.7 / 0.82 / 0.82 / 0.95 / 0.7 / 1.075 / 1.2 | matches |
| `delayMs` 750 / 700 / 650 / 600 / 700 / 500 / 400 | matches (15 / 14 / 13 / 12 / 14 / 10 / 8 ticks) |
| `MIN_REACH` 2.0, `MAX_REACH` 4.5 | matches |
| `STAB = 7` in `block_dig` | matches for 1.21.11 through 26.2. **On a native 26.3 server it is 8**; through ViaBackwards as 26.1 the translation layer handles it. |
| `block_dig` fields `{ status, location, face, sequence }` | matches the packet layout; what position and face the vanilla client sends with a stab could not be verified |
| `jabDps = (jab + 1) / cooldown` | **differs**: `jab` already includes the player's base 1, so the +1 overstates every tier by one damage (wooden reads 2, is 1) |
| "Gives up on the jab after 4 that hit nothing, then plain attacks" | **differs on 26.1.2**: the server ignores attack packets while a spear is the main-hand item, so the fallback must switch to another weapon first |
| Lunge needs `food > 6` | matches (data: food level at least 7) |
| Lunge reach `MAX_REACH + 2.5 × level` | could not verify; the data gives an impulse (0.458 blocks/tick per level), not a distance |
| Charge on foot only as an opener from 7–16 blocks; dives any time | consistent with the 4.6 / 5.1 gates and the windows |
| Charge re-use after 6 s (`sinceChargeMs > 6000`) | could not verify; the data has per-hit contact cooldown and stage windows of 8.75–15 s, no re-use lockout that I could see |
| Mounted lance passes knock riders off | needs own speed of 9–14 blocks/s on 26.1 by tier; check the horse's speed against the tier |
| `role()`: most players never use one | could not verify by data; consistent with opinion sources |

### Gaps
- Whether the charge's hits are computed from the client's packets or wholly on the server, and what the client sends each tick while holding, is unverified. `KineticWeapon` and `PiercingWeapon` are not patched by Paper, so no vanilla lines were visible.
- Rounding in the charge formula, whether Sharpness and Strength add to a charge, and whether the stage windows count from the start of the hold or from after the delay are unverified. One guide cites an open report that Strength and Weakness do not change charge damage.
- `piercing_weapon` defaults (`deals_knockback`, `dismounts`) are not in the generated data because the spears use the defaults; I could not read the codec.
- Which mobs spawn holding spears and at what chance (parched, camel husk riders, zombie horsemen) is unconfirmed; two mod pages claim zombies get iron and piglins golden spears, which is not a vanilla source.
- A snapshot note (25w43a) is quoted as "Lunge no longer causes durability damage" and "needs at least 6 hunger points", while the 26.1 data has 1 durability and food at least 7. The data is what 26.1 does; the notes may describe a different mechanic or an earlier state.
- Which version patched attribute swapping is unknown (forum posts only, no patch note read).

---

## 3. Shields

### Takeaway
A shield starts blocking 5 ticks (0.25 s) after use is pressed, blocks anything arriving from the front half that is not in the `bypasses_shield` tag, and any axe hit disables it for exactly 5 seconds with no chance roll and no need for a charged swing. Mace smashes and spear hits are blocked like any other melee; the warden's sonic boom, magic, fall and fire-type damage and Piercing arrows are not.

### Cited Findings
- 26.1 shield component: `block_delay_seconds: 0.25`, `bypassed_by: #minecraft:bypasses_shield`, item damage `threshold 3, base 1, factor 1`, durability 336, off-hand equippable. Unchanged from 1.21.11. — [DATA 26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json)
- Every axe has `weapon.disable_blocking_for_seconds: 5.0`; no other vanilla item has it (mace and swords have an empty `weapon`). — [DATA 26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json)
- The disable puts the blocking item on an item cooldown and stops its use; the shield's own `disable_cooldown_scale` multiplies the weapon's seconds (0 would make it immune). — [CODE 26.1.2 BlocksAttacks.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/item/component/BlocksAttacks.java.patch); [Paper API BlocksAttacks](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-api/src/main/java/io/papermc/paper/datacomponent/item/BlocksAttacks.java)
- "Regardless of whether your axe hit is fully charged, their shield is instantly put on a 5-second cooldown." — [mctrainer.club axe guide (GUIDE digest)](https://mctrainer.club/guides/pvp/axe). Older text describing a 25% chance plus Efficiency and sprint bonuses is from earlier versions. — [MC-99688 and wiki history (digest)](https://bugs-legacy.mojang.com/browse/MC-99688)
- `bypasses_shield` in 26.1 = everything in `bypasses_armor` (on fire, in wall, cramming, drown, fly into wall, generic, wither, dragon breath, starve, fall, ender pearl, freeze, stalagmite, magic, indirect magic, void, generic kill, **sonic boom**, world border) plus cactus, campfire, dry out, falling anvil, falling stalactite, hot floor, in fire, lava, lightning, sweet berry bush. `mace_smash`, `spear`, `player_attack`, `mob_attack`, arrows, tridents, fireballs and explosions are **not** in it. — [DATA 26.1 bypasses_shield](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/damage_type/bypasses_shield.json); [bypasses_armor](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/damage_type/bypasses_armor.json)
- Direction: blocked when the attack comes from within 90° of where the defender faces (horizontal dot product test). Arrows with Piercing above 0 are not blocked. — [REIMPL VanillaBlockFeature](https://github.com/TogAr2/MinestomPvP/blob/master/src/main/java/io/github/togar2/pvp/feature/block/VanillaBlockFeature.java); the wiki tutorial says the same about pillagers with Piercing. — [minecraft.wiki Tutorial:Combat (WIKI digest)](https://minecraft.wiki/w/Tutorial:Combat)
- A blocked melee hit (not a projectile) pushes the attacker back with 0.5 knockback. — [CODE 26.1.2 LivingEntity.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/LivingEntity.java.patch)
- A blocked ravager is stunned, and has a 50% chance to stop and roar afterwards; a shield "loses about a third of its durability" in sustained fights and drains fast under constant attack. — [minecraft.wiki Tutorial:Combat (WIKI digest)](https://minecraft.wiki/w/Tutorial:Combat)

### Inferences
- The shield only wears when the blocked hit is 3 damage or more (threshold 3), then by 1 + the damage, so weak mob hits are free to block.
- The disable shows on the hotbar as the normal item-cooldown sweep over the shield, since it is an item cooldown; that is the "cooldown display".
- A mace smash is fully blocked by a raised shield, which is why mace players pair it with an axe disable first ("stun slam", section 6).

**Bot values:**

| Bot value | Verdict |
| --- | --- |
| Shield raise delay 5 ticks | matches (0.25 s in 26.1) |
| Axe disables a shield for 5 s | matches; guaranteed, any axe, any charge |
| Waits `cooldown × 0.9` before the axe hit on a blocker | differs in habit: the disable needs no charge, and players swap to the axe and click 2–3 times at once (section 5) |
| Shield up toward archers under 16 blocks, toward creepers, vindicators | consistent with the wiki tutorial |
| Totem replaces the shield in the off hand at 8 health | could not verify the threshold (section 8) |

### Gaps
- The exact vanilla blocking angle, and whether damage types can be only partly reduced by the default shield, were not read from vanilla code.
- I found no source on how long players hold a shield up or how often they lower it to bait an axe.

---

## 4. Mace

### Takeaway
The mace is a 6-damage, 1.67-second weapon whose smash adds 4 per block for the first 3 blocks fallen, 2 per block for the next 5, then 1 per block, needs more than 1.5 blocks of fall, is usually also a crit, and cancels the wielder's fall damage. Density adds 0.5 per block per level, Breach removes 15% of armor effectiveness per level, Wind Burst relaunches the wielder.

### Cited Findings
- Base: +5 attack damage (6 total), attack speed 0.6, durability 500, repaired with breeze rods. — [DATA 26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json)
- "A successful smash attack causes a mace to deal 4 HP extra damage for each of the first 3 blocks fallen, 2 HP extra damage for each of the next 5 blocks fallen, and 1 HP extra damage for each block fallen after that." Smash attacks are usually critical hits, so base and smash damage are both increased by 50%; the bonus is theoretically unlimited. — [minecraft.wiki Mace (WIKI digest)](https://minecraft.wiki/w/Mace)
- The smash applies after falling more than 1.5 blocks, and not while gliding with an elytra. — [chunkscan mace guide (GUIDE digest)](https://chunkscan.com/mace); the Wind Burst data uses the same threshold (`fall_distance min 1.5`, not flying). — [DATA 26.1 wind_burst.json](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/wind_burst.json)
- On a smash the wielder's vertical speed is set to 0.01 and fall damage from the current fall is ignored (`setIgnoreFallDamageFromCurrentImpulse`); nearby entities are pushed away with 0.7 upward. — [CODE 26.1.2 MaceItem.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/item/MaceItem.java.patch)
- Density: +0.5 damage per fallen block per level, max V. — [DATA 26.1 density.json](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/density.json)
- Breach: armor effectiveness −0.15 per level, max IV. Density and Breach are mutually exclusive (same exclusive set). — [DATA 26.1 breach.json](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/breach.json)
- Wind Burst: max III, after a smash an explosion of radius 3.5 at the attacker with knockback multiplier 1.2 / 1.75 / 2.2. — [DATA 26.1 wind_burst.json](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/wind_burst.json). Guides disagree on the height: 7 / 14 / 21 blocks or 8 / 16 / 24. — [Beebom (GUIDE digest)](https://beebom.com/best-mace-enchantments-minecraft/amp/); [CurseForge blog (GUIDE digest)](https://blog.curseforge.com/the-best-mace-enchantments-in-minecraft/)
- Wind charge: 0.5 s use cooldown. — [DATA 26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json)
- Techniques players describe: wind charge under yourself, then hit on the way down; the attribute-swap version (wind charge up holding a sword, switch to the mace for the hit); "pearl catching" (throw a pearl, then a wind charge that hits the pearl, for quick height). — [PlanetMinecraft "mace techniques", 1 Mar 2026 (GUIDE digest)](https://www.planetminecraft.com/blog/mace-techniques/)
- A feedback complaint that wind charge plus mace "frequently creates unavoidable one-taps". — [feedback post (digest)](https://feedback.minecraft.net/hc/en-us/community/posts/41890405645709/comments/41894114031117)
- The mace's smash damage type is blocked by shields (not in `bypasses_shield`). — [DATA 26.1 bypasses_shield](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/damage_type/bypasses_shield.json)

### Inferences
- Worked example from the wiki rule: an 8-block fall adds 3×4 + 5×2 = 22; with the crit, (6 + 22) × 1.5 = 42 before armor. With Density V the bonus gains 0.5 × 5 × 8 = 20 more.
- The bot's gate "mace only for Hardcore+, good mace for Master/Impossible" is a design choice; nothing in the mechanics contradicts it, and the technique sources agree it is an advanced weapon.

**Bot values:** mace cooldown 1670 ms **matches**. The bot's smash code was not read line by line in this pass (only that it requires falling with a height advantage over 1.2 blocks and a 3.4 reach); the 1.5-block minimum fall is the value to check it against: **could not verify**.

### Gaps
- The exact vanilla `getAttackDamageBonus` code was not visible; the 4 / 2 / 1 tiers are from the wiki digest and third-party calculators.
- Elytra plus mace: one guide says the smash does not apply while gliding, so the technique would be to stop gliding before the hit. Not confirmed against code.
- Whether a wind-charge launch counts as fall distance for the bonus is claimed by one calculator only.

---

## 5. Strafing and movement in melee, by skill level

### Takeaway
Guides agree on the building blocks (sprint reset by W-tap or S-tap, crits by hitting while falling, strafing to be hard to hit, swapping to an axe to drop a shield and straight back to the sword) but give almost no timings, and I found no measured data on strafe durations at all. The bot's strafe numbers can be neither confirmed nor contradicted.

### Cited Findings
- W-tap: let go of W and attack, then press it again; "re-pressing W within 2–3 ticks". It is the standard sprint reset because it is simple and gives fine control over forward movement. — [AstroWorld W-tapping guide (GUIDE digest)](https://guide.astroworldmc.com/minecraft-w-tapping-guide); [Lunar Client modern combat article (GUIDE digest)](https://www.lunarclient.com/news/lunar-client-and-minecraft-pvp-mastering-modern-combat)
- S-tap: press S after the hit; it creates more separation than a W-tap because you actively move away. — [AstroWorld W-tapping guide (GUIDE digest)](https://guide.astroworldmc.com/minecraft-w-tapping-guide)
- "Reset after successful hits, not automatically after every click"; reset earlier against low-ping opponents and a little later against laggy ones; sprint resetting does not bypass the attack cooldown. — [AstroWorld (GUIDE digest)](https://guide.astroworldmc.com/minecraft-w-tapping-guide); [Hypixel "All 11 sprint-reset methods" thread (digest; a 1.8-era source)](https://hypixel.net/threads/all-11-sprint-reset-methods-in-existance.4014543/)
- Holding W and pressing A or D does not reset sprint; strafing alone is not a sprint reset. — [Hypixel sprint-reset thread (digest)](https://hypixel.net/threads/all-11-sprint-reset-methods-in-existance.4014543/)
- Crits: +50%, only while falling; they "can be combined with sprint resetting and done while continuously holding W". — [Lunar Client article (GUIDE digest)](https://www.lunarclient.com/news/lunar-client-and-minecraft-pvp-mastering-modern-combat)
- Strafing: lateral A/D movement that makes you harder to hit; "unpredictability is the key", avoid a consistent pattern. — [MineFun PvP mechanics guide (GUIDE digest)](https://minefun-f0j.pages.dev/blog/pvp-combat-mechanics-guide.html). Circling the opponent while staying out of their line of sight. — [Sportskeeda PvP tips (GUIDE digest)](https://sportskeeda.com/minecraft/7-tips-beat-players-minecraft-pvp). An older 1.8 tutorial calls circle and 45-degree strafes "not very important". — [Instructables 1.8 PvP tips (GUIDE digest)](https://instructables.com/How-to-Get-Good-at-18-PVP-in-Minecraft-7-Tips-Java)
- Getting hit: tap S right as you are hit, then return to normal movement. — [MineFun (GUIDE digest)](https://minefun-f0j.pages.dev/blog/pvp-combat-mechanics-guide.html)
- Axe versus shield: "hotkey to your axe and spam click 2–3 times, then immediately swap back to sword"; learn when the opponent will raise the shield; as a defender, do not hold the shield up permanently, lower it to bait the axe swing and raise it again. — [minecraft.wiki Tutorial:PvP (Java Edition) (WIKI digest)](https://minecraft.wiki/w/Tutorial:PvP_(Java_Edition))
- Being too close when swapping to the axe gets you hit before the axe connects. — [mctrainer.club axe guide (GUIDE digest)](https://mctrainer.club/guides/pvp/axe)
- Knockback is "not a recommended enchantment for the majority of PvP kits"; in netherite SMP PvP Knockback I can help combos at the cost of the opponent backing out more easily. — [minecraft.wiki Tutorial:PvP (Java Edition) (WIKI digest)](https://minecraft.wiki/w/Tutorial:PvP_(Java_Edition))
- Block-hitting belongs to 1.8 combat: it appears only in the 1.7/1.8-era guides, and MinestomPvP implements sword blocking only as its "legacy" feature. — [REIMPL LegacyVanillaBlockFeature](https://github.com/TogAr2/MinestomPvP/blob/master/src/main/java/io/github/togar2/pvp/feature/block/LegacyVanillaBlockFeature.java); [Hypixel complete PvP guide, 1.7/1.8 (digest)](https://hypixel.net/threads/guide-complete-pvp-guide-for-all-ladders-with-videos-and-pictures.2152006/)
- Against mobs: with a skeleton, circle, strike and block, and avoid sprint hits because the knockback gives it a free shot; with a creeper, step in, hit, step back, or shoot it. — [minecraft.wiki Tutorial:Combat (WIKI digest)](https://minecraft.wiki/w/Tutorial:Combat)

### Inferences
What each level does, synthesised from the mechanics in section 1 and the guides above. The level boundaries are my reading, not a sourced taxonomy.

| Level | What they do in melee |
| --- | --- |
| Beginner | Spam-clicks (most hits land at 0.2–0.4× damage and many are swallowed by the 10-tick immunity). Walks straight at mobs or backs away in a line while swinging. Jumps a lot, crits by accident. No shield or holds it up and never lowers it. Sword only. No deliberate strafe. |
| Average | Waits roughly for the cooldown. Sprint-hits first, then keeps holding W. Jump-crits mobs on purpose. Uses a shield against skeletons and creepers. Side-steps loosely. Runs when low, eats in the open. |
| Good | Times every swing to the cooldown. Sprint-resets after hits that land (W-tap). Chooses between a knockback hit (sprinting) and a crit (falling, sprint released). Strafes with changing direction and rhythm. Axe on a raised shield, 2–3 clicks, back to sword. Lowers their own shield to bait the axe. |
| Expert | All of that, plus spacing by S-tap and timed resets adjusted to ping, crit chains, shield-disable into mace or crit ("stun slam"), hotbar swaps inside the attack window where the version allows, wind charge and pearl movement, and resets (section 9). |

- Since a crit needs sprint released and a knockback hit needs it held, "W-tap after every hit" and "jump-crit every hit" cannot both be on for the same swing. Good players alternate deliberately.
- Jump crits are still worth it in 1.9+ against mobs and for burst damage, but each jump commits the player to a predictable arc and gives up the knockback hit; guides present both, which is why the choice separates skill levels.

**Bot values (`strafeStep`):**

| Bot value | Verdict |
| --- | --- |
| Side held 330–650 ms, log-normal spread, growing to a cap of 1.9 s | could not verify: no measured data found |
| 84% chance to swap sides at each switch | could not verify |
| Pauses of 80–480 ms with 6–30% chance by skill | could not verify |
| Uneven, non-metronome pattern | matches the only qualitative guidance ("unpredictability is the key") |
| W-tap 90 ms | matches "2–3 ticks" (100–150 ms), on the short side |
| `style.wtap` and `style.crit` both active on the same hit | differs (see section 1): pick one per hit |
| Sprint-rushing skeletons | differs from the wiki tutorial's advice not to sprint-hit skeletons (knockback gives a free shot) |

### Gaps
- No source gives strafe hold times, A-to-D switch intervals or pause lengths for Minecraft PvP. The only millisecond figures found were keyboard hardware debounce (5–10 ms), which is not strafe timing. The user's own recordings (`npm run record`, `analyze-motion`) are the realistic way to get this.
- "Hit selecting", "jump reset", crit chaining and "p-crits" were named in my queries but not defined by any digest that came back; the wiki PvP tutorial likely defines them, but I could not open it.
- I found nothing measured on how average players fight mobs (walking backwards, click rates); the table above is inference.

---

## 6. Mob-specific technique

### Takeaway
What I could source covers about half the list, mostly from the wiki's combat tutorial: shields for skeletons, pillagers, drowned tridents, blazes and ravagers; hit-and-step-back or a bow for creepers; a low ceiling, water and no arrows for endermen; kill witches and evokers first; avoid the warden; bedrock traps for the wither; beds on the perch for the dragon. Breeze, bogged, creaking, hoglins, guardians and shulkers have little or nothing sourced.

### Cited Findings
- Creeper: approach, strike, step back before the explosion; or shoot from range; or attack from a 3–4 block pillar. — [minecraft.wiki Tutorial:Combat (WIKI digest)](https://minecraft.wiki/w/Tutorial:Combat)
- Skeleton: circle, strike and block until it dies; avoid sprint hits unless a hazard is nearby; Smite helps. Another guide: hold the shield and zigzag in. — [minecraft.wiki Tutorial:Combat (WIKI digest)](https://minecraft.wiki/w/Tutorial:Combat)
- Enderman: do not look at it; stand under a low ceiling if attacked; they teleport away from arrows, so a bow does not work; fire and water make them teleport. — [minecraft.wiki Tutorial:Combat (WIKI digest)](https://minecraft.wiki/w/Tutorial:Combat)
- Witch: splash potions are almost useless against them; kill them first so they cannot heal. — [minecraft.wiki Tutorial:Combat (WIKI digest)](https://minecraft.wiki/w/Tutorial:Combat)
- Phantom: cats keep them from swooping. — [minecraft.wiki Tutorial:Combat (WIKI digest)](https://minecraft.wiki/w/Tutorial:Combat)
- Ghast: pull it in with a fishing rod for the sword, or shoot from an explosion-proof shelter. — [minecraft.wiki Tutorial:Combat (WIKI digest)](https://minecraft.wiki/w/Tutorial:Combat)
- Wither skeleton: fight from a 2-block-high space it cannot enter. — [minecraft.wiki Tutorial:Combat (WIKI digest)](https://minecraft.wiki/w/Tutorial:Combat)
- Guardian: if you must melee, corner it or lure it within reach. — [minecraft.wiki Tutorial:Combat (WIKI digest)](https://minecraft.wiki/w/Tutorial:Combat)
- Pillager: a timed shield stops the arrows unless the crossbow has Piercing; counter-attack while it reloads. — [minecraft.wiki Tutorial:Combat (WIKI digest)](https://minecraft.wiki/w/Tutorial:Combat)
- Ravager: block with a shield (it is stunned, 50% chance it then stops to roar); otherwise dodge the charge and hit from the side or behind. — [minecraft.wiki Tutorial:Combat (WIKI digest)](https://minecraft.wiki/w/Tutorial:Combat); [gurugamer dangerous mobs (GUIDE digest)](https://gurugamer.com/pc-console/top-10-most-dangerous-mobs-in-minecraft-and-how-to-beat-them-26730)
- Drowned with a trident: shield to deflect it, shoot from range, use cover. — [minecraft.wiki Tutorial:Combat (WIKI digest)](https://minecraft.wiki/w/Tutorial:Combat)
- Blaze: a shield blocks its hits completely. — [minecraft.wiki Tutorial:Combat (WIKI digest)](https://minecraft.wiki/w/Tutorial:Combat)
- Evoker: kill it first so it cannot summon more vexes; attack from range because of the fangs. — [Sportskeeda evoker tips (GUIDE digest)](https://www.sportskeeda.com/minecraft/top-5-tips-defeat-evoker-minecraft)
- Piglin brute: bow from high ground, avoid melee; lava works. — [gurugamer dangerous mobs (GUIDE digest)](https://gurugamer.com/pc-console/top-10-most-dangerous-mobs-in-minecraft-and-how-to-beat-them-26730)
- Warden: avoid it; sneak past; pearls or cover to get away; if fighting, stay at range (bow, trident, rockets). — [Sportskeeda warden guide (GUIDE digest)](https://www.sportskeeda.com/minecraft/how-defeat-warden-minecraft); [Beebom warden guide (GUIDE digest)](https://beebom.com/how-defeat-warden-minecraft/amp/). Its sonic boom ignores shields, armor and enchantments. — [DATA 26.1 bypasses_armor](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/damage_type/bypasses_armor.json), [bypasses_enchantments](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/damage_type/bypasses_enchantments.json)
- Breeze: the only mob in `deflects_projectiles`, so arrows are useless; its wind charges mainly throw you into other trial-spawner mobs. — [DATA 26.1 deflects_projectiles](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/deflects_projectiles.json); [Sportskeeda breeze guide (GUIDE digest)](https://www.sportskeeda.com/minecraft/how-fight-breeze-minecraft)
- Undead in 26.1 (Smite, inverted healing and harming): skeleton, stray, wither skeleton, skeleton horse, bogged, **parched**, zombie horse, **camel husk**, zombie, zombie villager, zombified piglin, zoglin, drowned, husk, **zombie nautilus**, wither, phantom. — [DATA 26.1 undead tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/undead.json), [skeletons](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/skeletons.json), [zombies](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/zombies.json), [inverted_healing_and_harm](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/inverted_healing_and_harm.json)
- Wither: in Java it cannot break bedrock; the common method is to trap it under bedrock (dig to the bedrock layer, or jam it under the End's exit portal) so it cannot move or shoot, then melee it; regeneration potions or golden apples; Strength II and a sword once it is at half health. Sources disagree on whether armor matters. — [Sportskeeda wither tips (GUIDE digest)](https://www.sportskeeda.com/minecraft/top-5-tips-defeat-wither-minecraft); [minecraft.wiki Tutorial:Defeating the wither (WIKI digest)](https://minecraft.wiki/w/Tutorial:Defeating_the_wither/Getting_rid_of_a_rogue_wither)
- Ender dragon one-cycle: place beds by the perch and detonate them when the head is inside the blast; typically under 7 beds, 4–5 for practised runners; stand behind the bedrock pillar to shield yourself; do not let it fly too low before detonating. — [speedrunmc End fight guide (GUIDE digest)](https://speedrunmc.netlify.app/guide/end_fight); [speedrun.com bed method guide (GUIDE digest)](https://www.speedrun.com/mc/guide/ouuq8)

### Inferences
- The undead list matters for splash healing and harming, which are inverted for exactly this tag in 26.1.

**Bot values (`MOB_TACTICS`, `UNDEAD`):**

| Bot value | Verdict |
| --- | --- |
| `creeper: hitAndRun, preferBow` | matches |
| `skeleton / stray / bogged: ranged, shieldUp` | matches; add "no sprint hits" |
| `pillager: shieldUp` | matches; counter-attack during the reload is the missing half |
| `blaze: preferBow` | consistent; a shield blocks its fireballs too |
| `ghast: onlyRanged` | matches (rod pull is the alternative) |
| `witch: rush`, `evoker: rush` | matches |
| `breeze: noProjectiles` | matches (data tag) |
| `enderman: noProjectiles` | matches |
| `warden: flee` | matches |
| `phantom: waitForSwoop` | could not verify (only the cat tip was sourced) |
| `ender_dragon: onlyRanged` | differs from player practice: beds on the perch (and melee on the perched head) are the standard kill |
| `wither: preferBow` | partly: guides favour trapping it under bedrock and meleeing; bow for the first half is plausible but was not sourced |
| `UNDEAD` set | **differs**: missing `parched`, `camel_husk`, `zombie_nautilus` (26.1 tag) |
| No entries for piglin brute, ravager, hoglin, vindicator shield timing, drowned trident | gaps in the table rather than wrong values; sourced advice is above for brute, ravager, drowned |

### Gaps
- Nothing sourced for: spiders (beyond "they poison"), baby zombies, bogged specifics, the creaking (heart), vindicators beyond "like a brute", hoglins, shulkers, guardians' laser. The search budget ran out before the per-mob wiki pages could be queried.
- Wither phases (armored below half health, immune to arrows) and Smite on the wither are general knowledge that no digest confirmed.
- Enderman boat and water tricks were not confirmed beyond "fire and water make them teleport".

---

## 7. Ranged

### Takeaway
The bot's projectile constants agree with what could be checked: a bow at full draw (1 second) fires at 3.0 blocks/tick and is then a "critical" arrow, crossbows fire at 3.15 after a 25-tick load, tridents at 2.5, with 0.05 gravity and 0.99 drag per tick for arrows.

### Cited Findings
- Bow: `power = (s² + 2s) / 3` with `s` = seconds drawn, capped at 1 (reached at 1.0 s); under 0.1 nothing fires; the arrow leaves at `power × 3.0`; `pow == 1` makes it a critical arrow. — [CODE 26.1.2 BowItem.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/item/BowItem.java.patch); [REIMPL VanillaBowFeature](https://github.com/TogAr2/MinestomPvP/blob/master/src/main/java/io/github/togar2/pvp/feature/projectile/VanillaBowFeature.java)
- Arrow damage = base damage × speed in blocks/tick, rounded up; a critical arrow adds a random 0 to damage/2 + 1; Power adds 0.5 × level + 0.5 to base damage. — [REIMPL AbstractArrow](https://github.com/TogAr2/MinestomPvP/blob/master/src/main/java/io/github/togar2/pvp/entity/projectile/AbstractArrow.java); [minecraft.wiki Arrow (WIKI digest)](https://minecraft.fandom.com/wiki/Arrow). Guides quote 6–11 HP at full critical charge. — [switchbladegaming arrow article (GUIDE digest)](https://www.switchbladegaming.com/minecraft/how-arrows-work/)
- Arrow physics: gravity 0.05 blocks/tick² (the wiki's 20 blocks/s²), velocity × 0.99 per tick; damage uses speed at impact. — [CODE 26.1.2 AbstractArrow.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/projectile/arrow/AbstractArrow.java.patch); [minecraft.wiki Arrow (WIKI digest)](https://minecraft.fandom.com/wiki/Arrow)
- Crossbow: arrows at 3.15, fireworks at 1.6; load time 25 ticks, minus 5 per Quick Charge level. — [REIMPL VanillaCrossbowFeature](https://github.com/TogAr2/MinestomPvP/blob/master/src/main/java/io/github/togar2/pvp/feature/projectile/VanillaCrossbowFeature.java)
- Piercing arrows pass through up to level + 1 entities and are not stopped by shields. — [CODE 26.1.2 AbstractArrow.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/projectile/arrow/AbstractArrow.java.patch); [REIMPL VanillaBlockFeature](https://github.com/TogAr2/MinestomPvP/blob/master/src/main/java/io/github/togar2/pvp/feature/block/VanillaBlockFeature.java)
- Trident: thrown at 2.5; melee 9 at speed 1.1. — [CODE 26.1.2 TridentItem.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/item/TridentItem.java.patch); [DATA 26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json)
- Splash potions: thrown at 0.5 with a −20° pitch offset; snowballs, eggs and pearls at 1.5. — [REIMPL VanillaPotionFeature](https://github.com/TogAr2/MinestomPvP/blob/master/src/main/java/io/github/togar2/pvp/feature/potion/VanillaPotionFeature.java); [REIMPL VanillaMiscProjectileFeature](https://github.com/TogAr2/MinestomPvP/blob/master/src/main/java/io/github/togar2/pvp/feature/projectile/VanillaMiscProjectileFeature.java)
- Cooldowns: ender pearl 1.0 s, wind charge 0.5 s, chorus fruit 1.0 s. — [DATA 26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json)
- Projectile-type damage (reduced by Projectile Protection): arrow, trident, mob projectile, fireballs, wither skull, thrown, wind charge. — [DATA 26.1 is_projectile](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/damage_type/is_projectile.json)
- Players and fists can redirect fireballs and wind charges by hitting them. — [DATA 26.1 redirectable_projectile](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/redirectable_projectile.json); [CODE 26.1.2 Player.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/player/Player.java.patch)

### Inferences
- Leading a target: a full-draw arrow covers about 3 blocks per tick at first, so at 30 blocks the flight is roughly 10–11 ticks; a sprinting player (0.28 blocks/tick) moves about 3 blocks in that time. The bot's solver iterates the same per-tick model.

**Bot values (`PROJECTILES`, ranged loop):**

| Bot value | Verdict |
| --- | --- |
| Arrow 3.0 / gravity 0.05 / drag 0.99 | matches |
| Crossbow 3.15 / 0.05 / 0.99 | matches |
| Splash 0.5 / 0.05 | speed matches; gravity could not verify; note the −20° launch offset |
| Pearl and snowball 1.5 / 0.03 | speed matches; gravity could not verify |
| Wind charge 1.5, no gravity | could not verify |
| Bow draw 1050 ms | matches (full power at 1000 ms) |
| Crossbow load 1300 ms | matches the 1250 ms base; Quick Charge I–III would be 1000 / 750 / 500 ms |

### Gaps
- No source on how good players aim (lead habits, flick versus track with a bow), tipped arrows, or firework crossbows in practice.
- Gravity for thrown items and wind charge physics were not in any source I could read.

---

## 8. Healing and saves in a fight

### Takeaway
The item numbers are confirmed from 26.1 data; the habits (totem in the off hand, double-handing in crystal PvP, pearl out and heal) are confirmed only as short definitions from the wiki tutorial. Crystal PvP itself is barely sourced here.

### Cited Findings
- Golden apple: 4 hunger, 9.6 saturation, always edible; Regeneration II for 100 ticks and Absorption I for 2400 ticks. — [DATA 26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json)
- Enchanted golden apple: Regeneration II 400 ticks, Resistance I 6000, Fire Resistance 6000, Absorption IV 2400. — [DATA 26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json)
- Totem of undying: clears all effects, then Regeneration II 900 ticks, Absorption II 100 ticks, Fire Resistance 800 ticks. — [DATA 26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json). The totem check runs on lethal damage in `checkTotemDeathProtection`. — [CODE 26.1.2 LivingEntity.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/LivingEntity.java.patch)
- Foods: cooked beef 8 hunger / 12.8 saturation, golden carrot 6 / 14.4, bread 5 / 6. Milk clears all effects; a honey bottle clears poison and takes 2.0 s to drink. — [DATA 26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json)
- Healing and harming are inverted for everything in the `undead` tag. — [DATA 26.1 inverted_healing_and_harm](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/inverted_healing_and_harm.json)
- Crystal PvP: "a style of PVP that mainly uses end crystals and respawn anchors. Has significantly higher skill ceiling than most kits." "Double-handing": holding a totem in the main hand as well as the off hand to survive two lethal hits in quick succession. Some servers' SMP kits ban crystal PvP. — [minecraft.wiki Tutorial:PvP (Java Edition) (WIKI digest)](https://minecraft.wiki/w/Tutorial:PvP_(Java_Edition))
- Crystal PvP started from using end-crystal explosions against players in survival; it is the one tier-list kit with a customisable inventory. — [PvPTiers whitepaper, Crystal PvP (digest)](https://pvptiers.gitbook.io/pvptiers-whitepaper/tier-list/kits/crystal-pvp)
- A typical crystal loadout per one guide: 2–3 stacks of end crystals, 2 stacks of obsidian, Speed, Strength and Instant Health potions (a store-promotion page). — [RPG Stash Donut SMP crystal tutorial (GUIDE digest)](https://www.rpgstash.com/blog/donut-smp-crystal-pvp-tutorials)
- Unbreaking and Mending are "essential" on armor because "armor durability is a key factor in high-power gear PvP". — [minecraft.wiki Tutorial:PvP (Java Edition) (WIKI digest)](https://minecraft.wiki/w/Tutorial:PvP_(Java_Edition))
- Watch the health bar and back off for a few seconds to regenerate; golden apples for small heals plus a temporary health boost; low hunger stops both regeneration and sprinting, which makes escapes fail. — [Sportskeeda PvP tips 2022 (GUIDE digest)](https://www.sportskeeda.com/minecraft/top-5-minecraft-tips-get-better-pvp-2022); [minecraft.wiki PvP tutorial (WIKI digest)](https://minecraft.wiki/w/Tutorial:Player_versus_Player)
- An old break-away recipe: several knockback hits, then splash Speed II on yourself while the enemy is in the air and leave. — [Minecraft Forum comprehensive PvP guide, about 12 years old (digest)](https://www.minecraftforum.net/forums/minecraft-java-edition/survival-mode/2293314-the-comprehensive-guide-to-pvp-and-factions-in)

### Inferences
- The off-hand choice by play style follows from the mechanics: a shield is worth it wherever axes are rare (mobs, low-gear fights); a totem is the only thing that beats burst damage (mace smashes, crystals), so high-gear PvP players keep it in the off hand permanently instead of swapping it in at low health.
- The bot's "totem to the off hand at 8 health" is a late swap by that standard: one mace smash or crystal takes a player from full to dead with no moment at 8.

**Bot values:**

| Bot value | Verdict |
| --- | --- |
| Totem swap to off hand at `hp <= 8` | could not verify a threshold; high-gear players keep it there all the time |
| `fightjudge` reserves: totem 10, apple 6, potion 5 (health-equivalents) | could not verify; the data gives the effects (apple: Regeneration II 5 s + 4 absorption; totem: Regeneration II 45 s + 8 absorption for 5 s), the conversion to "health" is the bot's own |
| After plain food, hold off 3 s; after an apple or potion 0.6 s | could not verify |
| Undead rule for splash potions | matches, apart from the three missing mobs (section 6) |

### Gaps
- Crystal PvP basics beyond the definitions (obsidian placement, anchor charging with glowstone, surround, mining through obsidian), cobwebs, water and lava buckets and flint and steel in PvP: nothing sourced; the one targeted search returned other games and the budget then ran out.
- Regeneration and Instant Health amounts per level are not in the item data and were not sourced here.
- How often players eat while backing off against mobs is unmeasured.

---

## 9. Judgment: pushing while low, resetting, bluffing

### Takeaway
I found almost nothing written about fight decisions. The one usable statement is the wiki tutorial's framing that defensive play is for the underdog, in chases and at low health. The bot's `fightjudge` logic cannot be checked against sources.

### Cited Findings
- "Defensive strategies vary from offensive strategies as players using defense are typically the underdog in a given situation. Defensive strategies also apply in chases between players and situations where a player has low health." — [minecraft.wiki Tutorial:Player versus Player (WIKI digest)](https://minecraft.fandom.com/wiki/Tutorials/Player_versus_Player)
- "Keep an eye on the health bar and retreat for a few seconds to regain health." — [Sportskeeda PvP tips 2022 (GUIDE digest)](https://www.sportskeeda.com/minecraft/top-5-minecraft-tips-get-better-pvp-2022)
- Knockback I makes combos easier but also easier for the opponent to back out of, i.e. disengaging is a recognised part of netherite SMP fights. — [minecraft.wiki Tutorial:PvP (Java Edition) (WIKI digest)](https://minecraft.wiki/w/Tutorial:PvP_(Java_Edition))
- Armor durability decides long high-gear fights. — [minecraft.wiki Tutorial:PvP (Java Edition) (WIKI digest)](https://minecraft.wiki/w/Tutorial:PvP_(Java_Edition))

### Inferences
- With totems, golden apples and durability as the real resources of a high-gear fight, "health is low" is a weaker signal than "no totem, no apples left, armor about to break". `fightjudge` already weighs reserves, which fits this better than a pure health threshold.

**Bot values:** every `fightjudge` threshold (hurt at `max(retreatHealth + 1, 8)`, win chance `0.58 − 0.3·risk`, hopeless after 4 s) is **could not verify**.

### Gaps
- No guide on when to push versus reset, no material on bluffing in chat, and no data on how often players win after resetting. The targeted search returned only general tips; no further searches were possible.

---

## 10. Armor

### Takeaway
All armor values are unchanged from 1.21.11 to 26.1. Copper sits between leather and chainmail (10 armor points, no toughness). The reduction formula and the 20-point enchantment cap are as they have been since 1.9.

### Cited Findings
- Armor points (helmet / chestplate / leggings / boots = total), toughness per piece, durability: — [DATA 26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json)

| Material | Points | Toughness per piece | Knockback resistance | Durability H / C / L / B |
| --- | --- | --- | --- | --- |
| Leather | 1 / 3 / 2 / 1 = 7 | 0 | 0 | 55 / 80 / 75 / 65 |
| Copper | 2 / 4 / 3 / 1 = 10 | 0 | 0 | 121 / 176 / 165 / 143 |
| Chainmail | 2 / 5 / 4 / 1 = 12 | 0 | 0 | 165 / 240 / 225 / 195 |
| Iron | 2 / 6 / 5 / 2 = 15 | 0 | 0 | 165 / 240 / 225 / 195 |
| Golden | 2 / 5 / 3 / 1 = 11 | 0 | 0 | 77 / 112 / 105 / 91 |
| Diamond | 3 / 8 / 6 / 3 = 20 | 2 (8 total) | 0 | 363 / 528 / 495 / 429 |
| Netherite | 3 / 8 / 6 / 3 = 20 | 3 (12 total) | 0.1 per piece (0.4 total) | 407 / 592 / 555 / 481 |
| Turtle helmet | 2 | 0 | 0 | 275 |

- No armor item's components changed between 1.21.11 and 26.1. — diff of [DATA 26.1](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json) and [DATA 1.21.11](https://raw.githubusercontent.com/misode/mcmeta/1.21.11-summary/item_components/data.json)
- Formula: `damage × (1 − clamp(armor − damage / (2 + toughness/4), armor × 0.2, 20) / 25)`. — [REIMPL VanillaArmorFeature](https://github.com/TogAr2/MinestomPvP/blob/master/src/main/java/io/github/togar2/pvp/feature/armor/VanillaArmorFeature.java); the same form (`min(20, max(armor/5, armor − 4·damage/(toughness + 8)))/25`) from calculators. — [minecraftmaps armor calculator (GUIDE digest)](https://www.minecraftmaps.com/tools/armor-protection-calculator). The game calls it through `CombatRules.getDamageAfterAbsorb(…, armor, toughness)` unless the damage type bypasses armor. — [CODE 26.1.2 LivingEntity.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/LivingEntity.java.patch)
- Enchantment protection: total factor clamped to 20, damage × (1 − factor / 25), so 80% at most. — [REIMPL VanillaArmorFeature](https://github.com/TogAr2/MinestomPvP/blob/master/src/main/java/io/github/togar2/pvp/feature/armor/VanillaArmorFeature.java)
- Factor per level (26.1 data): Protection 1 (max IV, all damage except what bypasses invulnerability); Feather Falling 3 (max IV, fall damage, boots); Blast Protection 2 (max IV, explosions, plus 0.15 explosion knockback resistance per level); Projectile Protection 2 (max IV, projectile damage). Protection, Blast and (by the same set) the other specialised protections are mutually exclusive. — [DATA 26.1 protection.json](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/protection.json), [feather_falling.json](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/feather_falling.json), [blast_protection.json](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/blast_protection.json), [projectile_protection.json](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/projectile_protection.json)
- Thorns: 15% chance per level (max III) to deal 1–5 damage to the attacker, costing 2 durability. — [DATA 26.1 thorns.json](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/thorns.json)
- Sharpness: +1 at level I, +0.5 per level after (so +3 at V); Knockback +1 level per level (max II); Fire Aspect 4 s of fire per level (max II). — [DATA 26.1 sharpness.json](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/sharpness.json), [knockback.json](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/knockback.json), [fire_aspect.json](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/fire_aspect.json)
- Only the warden's sonic boom bypasses enchantments. Fall damage bypasses armor points and toughness, so only Feather Falling and Protection reduce it. — [DATA 26.1 bypasses_enchantments](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/damage_type/bypasses_enchantments.json), [bypasses_armor](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/damage_type/bypasses_armor.json)
- "Fire and Projectile Protection have no use in PvP, since sacrificing Protection for one of the two is never worth it." — [minecraft.wiki Tutorial:PvP (Java Edition) (WIKI digest)](https://minecraft.wiki/w/Tutorial:PvP_(Java_Edition))

### Inferences
- Feather Falling IV alone is factor 12 (48% off fall damage); with Protection IV on all four pieces (16) the cap of 20 is reached, so fall damage is reduced by exactly 80%.
- Full Protection IV (factor 16) gives 64% on top of armor against ordinary damage; the 20 cap is only reached with a specialised enchantment on top.
- Netherite's 0.4 knockback resistance scales every knockback by 0.6, including sprint hits and the 0.5 push after hitting a shield.

**Bot values:** the bot's fall-damage code (`reflexes.fallDamage`, Feather Falling / Protection EPF) and `threat.js` armour factors were not read in this pass: **could not verify**; the numbers to check them against are above.

### Gaps
- `CombatRules` itself was not visible as vanilla code; the formula rests on the re-implementation plus calculator digests.
- Armor trims having no stat effect and the turtle helmet's Water Breathing were not sourced here; the turtle helmet's component data shows only armor 2.
- Fire Protection and the full contents of the armor exclusive set were not fetched.
