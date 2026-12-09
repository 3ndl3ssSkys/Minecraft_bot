# Movement and swimming physics of the vanilla Java client (target: 26.1), checked against the bot's values

Method and limits (read first):

- **Sources used.** Verbatim vanilla lines come from the *context and removed lines* of mod-loader patch files: NeoForge branch `26.1.x` (= vanilla **26.1** code) and Paper `main` (= vanilla **26.3**), plus one full decompiled file for **1.8.x** (MCP-919). Everything else is from three independent re-implementations of the client tick: **azalea** (Rust client, `main` targets 26.3), **Grim** anticheat branch `2.0` (predicts the vanilla client for 1.8–26.3, with explicit per-version switches) and **Botcraft** (C++ client, version macros up to 26.x). When Grim has no version switch at 26.1 for a rule, I treat the rule as unchanged in 26.1.
- **Could not be fetched:** `mcpk.wiki` and `feedback.minecraft.net` do not resolve from this session; `minecraft.wiki` only through search digests. **The session's web-search budget ran out part-way**, so the wiki figures for air/Respiration/turtle helmet and the mcpk formulas could not be looked up; those are marked "could not verify".
- **Numbers marked "derived"** are my own tick-by-tick simulations of the cited rules (20 ticks/s; b/t = blocks per tick). They are inferences, not quotes.
- Units: Minecraft pitch is positive looking down; `lookY = −sin(pitch)`.
- Confidence scale: **high** = verbatim vanilla 26.x lines or three implementations agree; **medium** = one or two re-implementations; **low** = digest or memory.

## Swimming: when it starts and stops, drag, acceleration, gravity, look-following, sneak, and the real sprint-swim speed

### Takeaway
All of the bot's swim constants match the game in 26.1 (drag 0.8 / 0.9, acceleration 0.02, vertical drag 0.8, no fluid gravity while sprinting, the 0.085 / 0.06 look pull, sneak −0.04), and the bot's 3.92 m/s horizontal sprint-swim speed is right: the "5.6 m/s" digest was wrong (the wiki's own Swimming page says 3.918 m/s, 5.305 with Depth Strider III). Higher totals only come from the vertical part of the look pull (diving at 45° is about 6 m/s along the path) and from Depth Strider / Dolphin's Grace; the physics library's Depth Strider code is wrong and is in effect switched off on 26.1.

### Cited Findings

Start and stop of the swimming state
- **Vanilla 26.1, verbatim** (`Entity.updateSwimming`): if already swimming → stays swimming while `isSprinting() && isInWater() && !isPassenger()`; otherwise starts when `isSprinting() && isUnderWater() && !isPassenger() && level().getFluidState(blockPosition).is(FluidTags.WATER)`. So: starting needs the sprint flag, the **eyes** under water and water at the **feet** block; continuing only needs sprint + touching water (eyes may be out). Confidence high, 26.1. — [NeoForge 26.1.x Entity.java.patch](https://raw.githubusercontent.com/neoforged/NeoForge/26.1.x/patches/net/minecraft/world/entity/Entity.java.patch)
- The feet-in-water condition was added in 1.17 ("to fix player glitching between two swimming states while swimming with feet in air and eyes in water"); no swimming at all for ≤ 1.12.2 clients; never while flying or in a vehicle. — [Grim PlayerBaseTick.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/predictionengine/PlayerBaseTick.java)
- **Vanilla 26.1, verbatim** (`LocalPlayer.shouldStopSwimSprinting`): `!this.isSprintingPossible(true) || !this.isInWater() || !this.input.hasForwardImpulse() && !this.onGround() && !this.input.keyPresses.shift()`. So a swim-sprint ends when sprinting is no longer possible (hunger etc.), when the body leaves the water, or when forward is released while off the ground and not holding sneak. Collisions are **not** in this list. Confidence high, 26.1. — [NeoForge 26.1.x LocalPlayer.java.patch](https://raw.githubusercontent.com/neoforged/NeoForge/26.1.x/patches/net/minecraft/client/player/LocalPlayer.java.patch)
- Same rule in Botcraft: swimming sprint stops if `(!on_ground && !sneak && (forward ≤ 1e-5 || (food ≤ 6 && !may_fly))) || !in_water`; a non-swimming sprint stops on `forward ≤ 1e-5`, food ≤ 6, horizontal collision, or `in_water && !under_water`. — [Botcraft PhysicsManager.cpp](https://raw.githubusercontent.com/adepierre/Botcraft/master/botcraft/src/Game/Physics/PhysicsManager.cpp)
- Starting a sprint in water needs the eyes under water: `can_start_sprinting` includes `(!is_in_water || is_underwater)`; under water any forward impulse is enough (on land forward must be > 0.8). — [azalea movement.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-client/src/plugins/movement.rs); [Botcraft PhysicsManager.cpp](https://raw.githubusercontent.com/adepierre/Botcraft/master/botcraft/src/Game/Physics/PhysicsManager.cpp)
- Hunger: sprinting (and so swimming) is refused at food ≤ 6 unless the player can fly; riding a camel is also exempt. — [Grim SprintA.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/checks/impl/sprint/SprintA.java)
- Server-side view: Grim flags a sprint flag when the player has been touching water for two ticks with the eyes out of water and is **not** swimming (so "sprinting with the head out" is only legal as a continued swim). — [Grim SprintG.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/checks/impl/sprint/SprintG.java)
- "Eyes under water" is tested at `eyeY − 0.1111111` (1/9 block below the eye), against the fluid surface of that block; unchanged in the 26.1 fluid-interaction rewrite. — [Grim EntityFluidInteraction.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/predictionengine/EntityFluidInteraction.java); [Grim PlayerBaseTick.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/predictionengine/PlayerBaseTick.java)
- "Touching water" (1.13+) is the bounding box shrunk by 0.001 against the fluid's real surface height (`fluid_max_y < aabb.min.y → not touching`), i.e. in water as long as the feet are below the surface. — [azalea fluids.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-physics/src/fluids.rs)
- Wiki digest (older wording, lower confidence): "Sprint-swimming ends on collisions with solid blocks, sneaking, or attacking a mob" and "also ends if the hunger bar decreases to 6 or below". The collision/sneak part contradicts the 26.1 code above. — [Minecraft Wiki, Swimming](https://minecraft.wiki/w/Swimming) (digest); contradicted by [NeoForge 26.1.x LocalPlayer.java.patch](https://raw.githubusercontent.com/neoforged/NeoForge/26.1.x/patches/net/minecraft/client/player/LocalPlayer.java.patch)

Water movement per tick (LivingEntity.travelInWater)
- Horizontal drag: `0.9` if the **sprinting flag** is set, else `0.8`; acceleration `0.02` per tick × input; vertical drag `0.8`; order is accelerate → move → drag. Confirmed for 1.13+ through 26.3. Confidence high. — [azalea travel.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-physics/src/travel.rs); [Grim MovementTicker.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/predictionengine/movementtick/MovementTicker.java); [Botcraft PhysicsManager.cpp](https://raw.githubusercontent.com/adepierre/Botcraft/master/botcraft/src/Game/Physics/PhysicsManager.cpp)
- Inputs are multiplied by 0.98 before use (and by 0.2 while using an item, by the sneaking-speed attribute 0.3 while crouching/crawling). — [azalea movement.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-client/src/plugins/movement.rs)
- Gravity in water: after the drag, `vy −= gravity/16` (= 0.005) **unless sprinting** (`if gravity != 0 && !sprinting`); special case: when moving down and `|vy − 0.005| ≥ 0.003` and `|vy − gravity/16| < 0.003` the result is set to exactly `−0.003`. The exemption is tied to the sprinting flag, not to the swimming pose. Confidence high. — [azalea travel.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-physics/src/travel.rs); [Grim FluidFallingAdjustedMovement.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/utils/nmsutil/FluidFallingAdjustedMovement.java)
- Look-following while swimming (Player.travel, before the water move): `d = lookY; e = d < −0.2 ? 0.085 : 0.06; if (d ≤ 0 || jumping || fluid at (x, y + 1.0 − 0.1, z) is not empty) vy += (d − vy) × e`. Confidence high (Grim and Botcraft agree, constants identical to the bot's). — [Grim PredictionEngineWater.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/predictionengine/predictions/PredictionEngineWater.java); [Botcraft PhysicsManager.cpp](https://raw.githubusercontent.com/adepierre/Botcraft/master/botcraft/src/Game/Physics/PhysicsManager.cpp)
- The horizontal push uses the **yaw only** (`move_relative` with the look direction's yaw); pitch never reduces horizontal acceleration. — [azalea travel.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-physics/src/travel.rs)
- Sneak in water: **vanilla 26.1, verbatim** `goDownInWater(): setDeltaMovement(getDeltaMovement().add(0.0, −0.04F, 0.0))`; applied each tick while touching water with sneak held and not flying (1.13+ clients only). Confidence high. — [NeoForge 26.1.x LivingEntity.java.patch](https://raw.githubusercontent.com/neoforged/NeoForge/26.1.x/patches/net/minecraft/world/entity/LivingEntity.java.patch); [Grim PlayerBaseTick.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/predictionengine/PlayerBaseTick.java)
- Depth Strider (1.21+ = attribute `water_movement_efficiency`, 0..1, one third per level): `eff ×= 0.5` when not on ground; `drag += (0.54600006 − drag) × eff`; `speed += (movementSpeedAttribute − speed) × eff`. Dolphin's Grace then sets drag to `0.96`. Confidence high. — [azalea travel.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-physics/src/travel.rs); [Grim MovementTicker.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/predictionengine/movementtick/MovementTicker.java); [Grim PacketEntitySelf.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/utils/data/packetentity/PacketEntitySelf.java)
- The physics library the bot uses: water inertia 0.8, liquid acceleration 0.02, water gravity `gravity/16`, `vel.y += 0.04` on jump in water, out-of-liquid impulse 0.3; **Depth Strider uses `acceleration += (0.7 − acceleration) × strider/3`** (not the movement-speed attribute), reads the enchantment from the boots' NBT (`Enchantments` / `ench`), and has no sprint drag, no swim state, no sneak sink. — [prismarine-physics index.js](https://github.com/PrismarineJS/prismarine-physics/blob/master/index.js) (read from the local `node_modules` copy)

What the wiki and speed tables say
- Minecraft Wiki, Swimming page (search digest): "sprint-swimming allows the player to move at around **3.918** meters/second", "**5.305** meters/second with Depth Strider III". — [Minecraft Wiki, Swimming](https://minecraft.wiki/w/Swimming) (digest)
- Same page (digest): 2.20 blocks/s on still water's surface, 1.97 blocks/s when partially submerged. — [Minecraft Wiki, Swimming](https://minecraft.wiki/w/Swimming) (digest)
- Sprinting on land: about 5.612 m/s (this is where a "5.6" figure belongs). — [Minecraft Wiki, Sprinting](https://minecraft.wiki/w/Sprinting) (digest)
- Transportation table (digest): Dolphin's Grace 8.0 m/s listed; tutorial page: sprint-swimming with a dolphin 9.8 m/s, 18.78 m/s with Depth Strider I, 36.75 m/s with Depth Strider III. — [Minecraft Wiki, Transportation](https://minecraft.wiki/w/Transportation) (digest); [Minecraft Wiki, Tutorial:Transportation methods](https://minecraft.wiki/w/Tutorial:Transportation_methods) (digest)
- Depth Strider: each level cuts the water slowdown by a third; level 3 lets the player move in water as fast as walking on land; horizontal only. — [Minecraft Wiki (Fandom copy), Depth Strider](https://minecraft.fandom.com/wiki/Depth_strider) (digest)

### Inferences
Derived speeds (simulation of the rules above; steady state, still water)

| Case | b/t | m/s | Check |
| --- | --- | --- | --- |
| Wading / paddling, no sprint: 0.02 × 0.98 / (1 − 0.8) | 0.098 | **1.96** | wiki 1.97 |
| Sprint-swimming, level look: 0.0196 / (1 − 0.9) | 0.196 | **3.92** | wiki 3.918 |
| Sprint-swim + Depth Strider I / II / III (off ground) | 0.236 / 0.255 / 0.265 | 4.73 / 5.10 / **5.31** | wiki 5.305 (III) |
| Wading + Depth Strider III, feet on the bottom | 0.216 | 4.32 | = walking speed, as the wiki says |
| Dolphin's Grace, no Depth Strider | 0.49 | **9.8** | wiki 9.8 |
| Dolphin's Grace + sprint + Depth Strider I / III | 0.94 / 1.84 | 18.78 / 36.75 | wiki 18.78 / 36.75 |
| Rising with jump held (not swimming): 0.035 / 0.2 | 0.175 | 3.5 up | — |
| Sinking, no keys | 0.025 | 0.5 down | — |
| Sinking with sneak (not sprinting) | 0.225 | 4.5 down | — |
| Swimming straight down (pitch +90): 0.085 / 0.268 | 0.317 | 6.3 down | — |
| Swimming straight up (pitch −90), water overhead | 0.242 | 4.8 up | — |
| Swimming 30° / 45° down, forward held | — | 3.92 horizontal + 3.2 / 4.5 down = **5.0 / 6.0 along the path** | — |

- **The 3.92 vs 5.6 question is resolved in favour of the bot.** The code path gives 3.92 m/s horizontally, the wiki's Swimming page gives 3.918, and every Depth Strider / dolphin figure in the wiki tables is reproduced exactly by the same formula, so the formula is the one the game uses. There is no hidden code path that makes level swimming faster. Path speed above 3.92 exists only when the swimmer also moves vertically (the look pull adds a vertical speed on top of an unreduced horizontal one): about 5 m/s at 30° down, 6 m/s at 45° down.
- Because horizontal acceleration ignores pitch, a diving player who holds forward keeps the full 3.92 m/s horizontally whatever the pitch.

Bot-value verdicts (swimming)

| Bot value | Verdict | Notes |
| --- | --- | --- |
| Water drag 0.8, 0.9 while sprinting/swimming | **matches** (26.1, high) | Tied to the sprint flag. |
| In-water acceleration 0.02 per tick | **matches** (high) | × 0.98 input. |
| Vertical drag 0.8 | **matches** (high) | |
| No gravity while swimming, fluid gravity otherwise | **matches** (high) | Exactly: no fluid gravity while the *sprint flag* is set; otherwise −0.005 after drag. The library lacks the −0.003 clamp rule (tiny effect on slow sinking only). |
| `if lookY ≤ 0 or jump or water at y+0.9: vy += (lookY − vy) × (lookY < −0.2 ? 0.085 : 0.06)` | **matches** (high) | Vanilla applies it after the +0.04 of jump and before the move; `swim.js` applies it after the library's tick, so with jump held the result differs by 0.04 × e ≈ 0.003 b/t per tick. Negligible. |
| Sneak sinks 0.04 a tick | **matches** (26.1 verbatim) | Vanilla applies it whenever touching water; `swim.js` only when not on the ground (no visible difference). |
| Sprint-swim speed ≈ 3.92 m/s | **matches** (high) | Wiki 3.918. The 5.6 digest was wrong. |
| Swim starts with sprint + eyes under water | **matches, one rule missing** | Vanilla also needs water at the feet block (1.17+). `swim.js` also asks for forward and food > 6, which is what the sprint rules amount to. |
| Swim continues with eyes out while sprinting in water | **matches** (26.1 verbatim) | |
| "Eyes under water" tested at the eye point | **differs slightly** | Vanilla tests 0.111 below the eye. `swim.js` `submerged(y + 0.4 or 1.62)` tests the eye itself, so it thinks the eyes are out 0.111 blocks too early. Right value: under water while `eyeY − 0.1111 <` surface. |
| Depth Strider in the bot | **differs** | The library reads boots NBT, which 1.20.5+ items don't have, so on 26.1 it sees level 0 and uses plain water physics; `swim.js` then rescales only the drag. Result: slower than a real player with Depth Strider boots (never faster, so no server problem). If the library ever did see the level, its `0.7` constant would give absurd speeds; the right term is `speed += (movementSpeed − 0.02) × eff` with movementSpeed 0.1 (0.13 sprinting). |

### Gaps
- I could not read Mojang's `Player.travel` itself for 26.1 (the look-pull lines are not in any patch context I found). The constants come from Grim and Botcraft, which agree with each other and with the bot.
- The wiki's "2.20 blocks/s on still water's surface" figure is not reproduced by the simple formula (1.96); it probably includes the bobbing in and out of the water with jump held. Not verified.
- Whether a "minor" horizontal collision angle (walking into a wall at a shallow angle) keeps a land sprint: the flag exists (`horizontal_collision && !minor_horizontal_collision`), the angle threshold was not found in a source.
- mcpk.wiki could not be reached; no parkour-wiki statement on swimming was checked.

## Holding jump in water: the rise, the bob, how deep the body rides, the hop onto a bank, and how players stay afloat

### Takeaway
Holding jump adds +0.04 a tick while the feet are in water; in deep water that makes a standing player bob through the surface (feet from about 0.44 below to 0.19 above it, head always out) with a period of about 13 ticks, and a blocked swimmer hops out at 0.3. The bot's library uses the pre-1.13 "in water" test, so the same key gives a lower bob there, and the bot's own treading keeps the body far lower than a player who simply holds space.

### Cited Findings
- **Vanilla 26.1, verbatim** `jumpInLiquid: setDeltaMovement(getDeltaMovement().add(0.0, 0.04F, 0.0))`. — [NeoForge 26.1.x LivingEntity.java.patch](https://raw.githubusercontent.com/neoforged/NeoForge/26.1.x/patches/net/minecraft/world/entity/LivingEntity.java.patch)
- **Vanilla 26.1, verbatim** jump dispatch in `aiStep`: `if (!inWaterAndHasFluidHeight || this.onGround() && !(fluidHeight > fluidJumpThreshold)) { if (!this.isInLava() || …) { if ((this.onGround() || inWaterAndHasFluidHeight && fluidHeight <= fluidJumpThreshold) && this.noJumpDelay == 0) { this.jumpFromGround(); this.noJumpDelay = 10; } } else jumpInLiquid(LAVA) } else jumpInLiquid(WATER)`, and `noJumpDelay = 0` when jump is not held. So: in water deeper than the threshold, or off the ground, jump is +0.04 per tick; standing on the bottom in water at most 0.4 deep it is a normal 0.42 jump. — [NeoForge 26.1.x LivingEntity.java.patch](https://raw.githubusercontent.com/neoforged/NeoForge/26.1.x/patches/net/minecraft/world/entity/LivingEntity.java.patch)
- The fluid jump threshold is 0.4 for a player (0 for entities with eye height below 0.4). — [azalea travel.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-physics/src/travel.rs)
- Leaving the water at a bank: after the water move, `if horizontal_collision && is_free(bounding box moved by (vx, vy + 0.6 − y + oldY, vz)) → vy = 0.3`; "free" means no block collision and no liquid in the moved box. — [azalea travel.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-physics/src/travel.rs)
- Out of the water (feet above the surface) normal air physics apply: `vy = (vy − 0.08) × 0.98`, horizontal drag 0.91. — [azalea travel.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-physics/src/travel.rs)
- Under-water ladders: colliding horizontally while on a climbable sets `vy = 0.2` (1.14+ clients). — [azalea travel.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-physics/src/travel.rs); [Grim MovementTicker.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/predictionengine/movementtick/MovementTicker.java)
- The library's water test is the old one: the player box shrunk by 0.401 at top and bottom (`getPlayerBB(pos).contract(0.001, 0.401, 0.001)`), and jump adds 0.04 whenever that test says "in water". — [prismarine-physics index.js](https://github.com/PrismarineJS/prismarine-physics/blob/master/index.js) (local copy)

### Inferences
- **Derived, vanilla, jump held in deep still water, standing pose** (surface 8/9 of a block above the top water block's floor): steady rise 0.175 b/t (3.5 m/s) until the feet pass the surface, then gravity takes over. The feet oscillate between **0.44 below and 0.19 above the surface**, period about 13 ticks; the eyes stay 1.18–1.81 above the surface, so the player always breathes. A real player holding space therefore rides high and bobs visibly; this is the normal "waiting in a lake" look.
- **Derived, the bot's library with jump held**: because its "in water" test ends when the feet are still about 0.29 below the surface, the bob is lower: feet between **1.02 below and 0.05 below the surface**, eyes 0.6–1.57 above it. Positions sent to a vanilla server are still legal (vanilla servers do not replay client physics), but the motion is not what a vanilla client produces.
- **The bot's own treading** (`swim.js`: press jump when the feet are more than 0.45 below the top water block's floor, release above 0.3) holds the feet about 1.2–1.3 below the surface, "head out, shoulders in". A real client cannot hold that depth by holding a key; it would need rhythmic taps. Verdict: **differs** from what players do. To look like a player: hold jump and let the game's bob happen (with correct 1.13+ water detection that bob is the high one above).
- The bot's comment that holding jump "throws it half out of the water with every stroke" describes vanilla correctly; that is what players look like.

Bot-value verdicts (jump in water)

| Bot value | Verdict | Notes |
| --- | --- | --- |
| +0.04 a tick with jump in water | **matches** (26.1 verbatim) | Missing nuance: on the bottom in water ≤ 0.4 deep, vanilla does a normal 0.42 jump with the 10-tick jump delay. |
| 0.3 hop when colliding with a bank | **matches** (high) | Test offset 0.6, needs no block and no liquid in the lifted box. |
| "In water" test near the surface | **differs** | Library: box shrunk 0.401 (pre-1.13). Vanilla 1.13+: box shrunk 0.001 against the true fluid height. Right rule: in water while `feetY + 0.001 <` water surface. |
| Staying afloat = holding jump | **matches in principle, differs in shape** | See the two bobs above. |

### Gaps
- No source describing what players do to stay afloat was found (search budget ran out); "they hold space" is common knowledge, not a cited fact.
- The bob numbers are my simulation for a still source column; flowing water and waterlogged blocks were not modelled.

## Air: supply, drowning, refill rate, Respiration, turtle helmet, breathing while surface-swimming, bubble columns, air pockets

### Takeaway
Air is lost only while the eye point (0.111 below the eyes) is in water and not in a bubble column, and drowning deals 2 damage each time the counter reaches −20; a sprint-swimmer riding at the surface with level look has its eyes under water and does lose air, and only breathes when the feet come within about 0.29 blocks of the surface. The refill rate (+4 a tick), the 300-tick maximum, Respiration and the turtle helmet could not be confirmed from a source in this session.

### Cited Findings
- **Vanilla 26.1, verbatim** (LivingEntity.baseTick): air is consumed when `this.isEyeInFluid(FluidTags.WATER) && !level.getBlockState(BlockPos.containing(getX(), getEyeY(), getZ())).is(Blocks.BUBBLE_COLUMN)`, and then only if the entity can drown (`!canBreatheUnderwater()` …). — [NeoForge 26.1.x LivingEntity.java.patch](https://raw.githubusercontent.com/neoforged/NeoForge/26.1.x/patches/net/minecraft/world/entity/LivingEntity.java.patch)
- NeoForge's replacement hook, written to "closely replicate the logic found right after the call site in LivingEntity#baseTick": the eye in no fluid, **or the block at the eye being a bubble column**, counts as air and refills; Water Breathing, creatures that can't drown and invulnerable (creative) players neither lose nor regain air; refill is `min(air + refill, maxAir)`; the amounts are vanilla's `air − decreaseAirSupply(air)` and `increaseAirSupply(air) − air`. — [NeoForge 26.1.x CommonHooks.java](https://raw.githubusercontent.com/neoforged/NeoForge/26.1.x/src/main/java/net/neoforged/neoforge/common/CommonHooks.java)
- Drowning: "actively drowning … happens when their air supply reaches −20. When this is true, the entity will take damage, spawn particles, and reset their air supply to 0"; "the default amount of damage is 2 (1 heart)"; 8 bubble particles. So after the bar is empty: one hit of 2 every 20 ticks. — [NeoForge 26.1.x LivingDrownEvent.java](https://raw.githubusercontent.com/neoforged/NeoForge/26.1.x/src/main/java/net/neoforged/neoforge/event/entity/living/LivingDrownEvent.java)
- Eye heights by pose: standing 1.62, crouching 1.27, swimming / gliding / riptide 0.4 (× the scale attribute on 1.20.5+). — [Grim Pose.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/utils/enums/Pose.java)
- The eye-in-water point is `eyeY − 0.1111111` (see the swimming section). — [Grim EntityFluidInteraction.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/predictionengine/EntityFluidInteraction.java)
- Bubble columns move a body inside them: up columns `vy = min(0.7, vy + 0.06)`, down columns `vy = max(−0.3, vy − 0.03)`. — [Botcraft PhysicsManager.cpp](https://raw.githubusercontent.com/adepierre/Botcraft/master/botcraft/src/Game/Physics/PhysicsManager.cpp); [azalea lib.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-physics/src/lib.rs)
- Doors as air pockets (Java): "Doors in Java Edition can be used as air pockets underwater because they can't be waterlogged"; a November 2025 wiki copy says the same and adds that it does not work in Bedrock, where doors can be waterlogged. A 1.21.4-era Java bug report describes sugar cane under water giving an air pocket "much like how doors behave when placed underwater". — [Minecraft Wiki, Wooden Door](https://minecraft.wiki/w/Birch_door) (digest); [Minecraft Wiki copy, Door (2025-11)](https://wiki.ronlab.site/content/minecraftwiki_en_all_maxi_2025-11/Door) (digest); [MC-279821](https://bugs-legacy.mojang.com/browse/MC-279821) (digest)
- Conflicting statement on refill: a Forge forum thread says "if the player is in air, minecraft automatically restores 1 oxygen per tick" and consumes 1 per tick when submerged. — [Forge forums, topic 125158](https://forums.minecraftforge.net/topic/125158-how-to-cancel-the-oxygen-consumption-event) (digest); the bot assumes +4 per tick (unverified, see Gaps)

### Inferences
- **Does a surface sprint-swimmer breathe?** With eye height 0.4 and the test point 0.111 lower, the eyes are out only when the feet are higher than `surface + 0.111 − 0.4`, i.e. more than **0.60 above the top water block's floor (within 0.29 of the surface)**. Derived by simulation: a swimmer looking 5°–25° up with no jump comes to rest with its feet 0.19–0.5 above that floor (the look pull stops once there is no water at y + 0.9, and there is no gravity while sprinting), which leaves the **eyes under water: it loses air the whole time**. Looking about 30°–40° up carried it to 0.6–0.73 in my runs (eyes out, still touching water, still swimming), but the outcome depends on the approach speed, so it is not a dependable way to breathe. With jump held it leaves the water every stroke; the swim state then ends (`isInWater` false) and the sprint is cancelled once the body is back in water with the eyes out.
- So the bot's design (ride at `RIDE = 0.1` with a slight up-look, kick up with jump for a breath, paddle with the head out when air is low) is consistent with the game: riding there costs air, and a breath needs the face lifted. The 0.111 offset means the lift must be 0.111 higher than `swim.js` currently assumes.
- Bubble columns: with the eye block a bubble column, air refills even though the body is in water. Confirmed for 26.1 by the verbatim line.
- Door air pockets still exist in Java per the wiki copies from 2025; nothing found says 26.1 changed it. Confidence medium (digests, not 26.1 code).

Bot-value verdicts (air)

| Bot value | Verdict | Notes |
| --- | --- | --- |
| 300 ticks of air | **could not verify** from a source this session | Widely known as 15 s; low-risk. |
| Air returns +4 a tick at the surface | **could not verify** | Vanilla passes `increaseAirSupply(air) − air`; the number is not in any file I could read. One forum digest says +1. Easy to measure on the user's vanilla server (watch `bot.oxygenLevel` after surfacing). |
| Drowning damage timing | **matches the usual description**: 2 damage when the counter hits −20, then reset to 0 (26.1 NeoForge docs) | First hit one second after the bar empties, then every second. |
| Eyes at 0.4 in the swimming pose | **matches** (high) | Test point is 0.289 above the feet (0.4 − 0.111). |
| Bubble column gives air | **matches** (26.1 verbatim) | The block at the eye must be the bubble column. |
| Door on the floor as an air pocket | **matches** per wiki digests (medium) | Java only. |

### Gaps
- Respiration (chance per level not to lose air), the turtle helmet (Water Breathing for 10 s after the head goes under, from memory) and the exact `increaseAirSupply` value: not verified; the search budget ran out before a source could be found.
- Signs: not verified. From memory, signs have been waterloggable in Java since 1.13, so a sign alone holds no air; I found no source either way.
- Whether air is evaluated on the client at all is irrelevant to the bot (the server owns the air value and sends it), but the timing of the refill packet was not checked.

## Mining under water: the two 5× penalties and Aqua Affinity

### Takeaway
The bot's assumption is right: with the eyes in water the speed is multiplied by the `submerged_mining_speed` attribute (0.2 by default, so 5× slower; Aqua Affinity raises it and removes only this penalty), and independently the speed is divided by 5 when not on the ground; the two multiply to 25× slower when floating under water without Aqua Affinity.

### Cited Findings
- Speed chain (1.21+ client and server): tool speed, + `mining_efficiency` if the tool speed is above 1, × Haste / Conduit Power (`1 + 0.2 × level`), × Mining Fatigue (0.3 / 0.09 / 0.0027 / 0.00081; from 26.3 `0.3^level`), × `block_break_speed`; then `if eye in water: speed ×= submerged_mining_speed`; then `if (!onGround) speed /= 5`; damage per tick = speed / hardness / (30 if the tool can harvest, else 100). — [Grim BlockBreakSpeed.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/utils/nmsutil/BlockBreakSpeed.java)
- Before 1.21 the same place read: eye in water and no Aqua Affinity → `speed /= 5`. — [Grim BlockBreakSpeed.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/utils/nmsutil/BlockBreakSpeed.java)
- Default player attribute `submerged_mining_speed` = 0.2 (range 0–20), tracked from 1.21. — [Grim PacketEntitySelf.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/utils/data/packetentity/PacketEntitySelf.java)
- azalea's mining code has the same chain (efficiency, haste, fatigue table, `block_break_speed`, divisor 30 / 100) with the water part left as a TODO. — [azalea mining.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-entity/src/mining.rs)

### Inferences
- "Head under water" for mining is the same eye-in-water test as for air (0.111 below the eye), not "body in water". A player standing on the bottom with only the legs in water has no penalty; a sprint-swimmer at the surface with eyes out and feet off the ground has only the ÷5 for being airborne.
- The source that "disagreed about what Aqua Affinity removes" is wrong if it claimed Aqua Affinity removes the floating penalty: the ÷5 for not being on the ground has no enchantment or attribute attached in this code.
- Practical consequence for the bot: mining while floating costs 5× more time than standing on the bottom; a player sinks to the floor (or stands on a block) before digging.

Bot-value verdicts (mining)

| Bot value | Verdict | Notes |
| --- | --- | --- |
| 5× slower with the head under water without Aqua Affinity | **matches** (high; 1.21+ as attribute 0.2) | Aqua Affinity removes exactly this. |
| 5× slower when not on the ground | **matches** (high) | Independent of water and of Aqua Affinity; multiplies with the first. |

### Gaps
- The exact Aqua Affinity modifier on the attribute in 26.1 (I expect ×4 added-multiplied, giving 1.0) was not read from data files.

## Walking: speeds, friction, air control, jump, step height, sprint rules, changes in 1.21.x through 26.1

### Takeaway
All the walking numbers the bot uses match (4.317 / 5.612 / 1.295 m/s, sprint-jump about 7.1, friction 0.546, jump 0.42, step 0.6) and its measured arrival speeds are exactly the sprint-release sequence; nothing in the movement code changed at 26.1 itself. The sprint rules changed in 1.21.4 (sneaking and item use ended a sprint) and were reverted in 1.21.5, so in 26.1 they only prevent starting one; 26.2 adds friction and air-drag attributes.

### Cited Findings
- Ground move per tick: `inertia = blockFriction × 0.91` on ground, `0.91` in air; acceleration on ground `= movementSpeed × 0.21600002 / friction³`, in air `0.02` (`0.025999999` while sprinting, 1.19.4+ uses the current sprint flag); then `vy −= gravity (0.08)`; then `vx, vz ×= inertia`, `vy ×= 0.98`. — [azalea travel.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-physics/src/travel.rs); [azalea lib.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-physics/src/lib.rs); [Grim BlockProperties.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/utils/nmsutil/BlockProperties.java)
- Base `movement_speed` 0.1; sprinting is an attribute modifier of +0.3 "add multiplied total" (0.13). — [Grim PacketEntitySelf.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/utils/data/packetentity/PacketEntitySelf.java); [azalea attributes.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-entity/src/attributes.rs)
- Inputs: × 0.98; × 0.2 while using an item (not as a passenger); × `sneaking_speed` (0.3; Swift Sneak +0.15 per level, capped at 1) while crouching or crawling. — [azalea movement.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-client/src/plugins/movement.rs); [Grim PacketEntitySelf.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/utils/data/packetentity/PacketEntitySelf.java)
- Small-speed cut-off at the start of each tick: components below 0.003 are zeroed (0.005 on 1.8 clients); for players on 1.21.5+ the horizontal pair is zeroed together when `vx² + vz² < 9.0E-6`. — [azalea lib.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-physics/src/lib.rs); [Grim PredictionEngine.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/predictionengine/predictions/PredictionEngine.java)
- Jump: `jump_strength` attribute 0.42 (1.20.5+), × block jump factor (honey 0.5), + 0.1 per Jump Boost level; from 1.21.2 `vy = max(jumpPower, vy)`; sprint-jump adds 0.2 along the yaw; 10-tick delay between ground jumps while the key is held, reset when released. — [Grim JumpPower.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/utils/nmsutil/JumpPower.java); [azalea lib.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-physics/src/lib.rs)
- Step height: attribute 0.6 (0.5 on pre-1.8 clients). — [Grim PacketEntity.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/utils/data/packetentity/PacketEntity.java); [Grim PacketEntitySelf.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/utils/data/packetentity/PacketEntitySelf.java)
- The block that sets friction is the one 0.5 below the feet (the supporting block on 1.20+), not one block below. — [Grim BlockProperties.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/utils/nmsutil/BlockProperties.java); [azalea lib.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-physics/src/lib.rs)
- **Sprint rules, newest client (azalea's port of `LocalPlayer.canStartSprinting` / `shouldStopRunSprinting`, targets 26.3).** Start: not already sprinting, forward impulse > 0.8, enough food, not using an item, no Blindness, not a passenger, not gliding, not moving slowly (crouching or crawling), not in water — each of the last four waived when under water. Stop: Blindness, passenger of a vehicle that can't sprint, forward impulse lost, not enough food, `horizontal_collision && !minor_horizontal_collision`, `in water && !underwater`. Sneaking and item use are **not** in the stop list. — [azalea movement.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-client/src/plugins/movement.rs)
- Double-tap forward: a 7-tick window; food rule `food > 6 || may_fly`. — [Botcraft PhysicsManager.cpp](https://raw.githubusercontent.com/adepierre/Botcraft/master/botcraft/src/Game/Physics/PhysicsManager.cpp)
- Attacking: **vanilla 26.3, verbatim** inside `if (knockbackAmount > 0.0F)` of `Player.attack`: `this.setDeltaMovement(this.getDeltaMovement().multiply(0.6, 1.0, 0.6)); this.setSprinting(false);` (Paper adds an option to disable the interruption). A knockback hit (which a sprint hit is) slows the attacker to 60 % horizontally and clears the sprint flag. — [Paper Player.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/main/paper-server/patches/sources/net/minecraft/world/entity/player/Player.java.patch)
- Sprint changes 1.21.4 → 1.21.5: snapshot 24w44a made the player lose sprint "when performing slowing actions" (fix for MC-152728), shipped in 1.21.4; snapshot 25w04a lists MC-152728 ("The player continues sprinting when performing actions that slow them down") and MC-271065 (diagonal crouch movement) under **reverted** fixes; elytra sprint cancellation was left behind in 25w04a and fixed in 25w05a. — [Minecraft Java Edition Snapshot 25w04a](https://feedback.minecraft.net/hc/en-us/articles/33685490447373-Minecraft-Java-Edition-Snapshot-25w04a) (digest); [Sportskeeda, snapshot reverts movement nerfs](https://sportskeeda.com/minecraft/new-minecraft-snapshot-reverts-infamous-movement-nerfs) (digest); [MC-279725](https://bugs-legacy.mojang.com/browse/MC-279725) (digest); [MC-279688](https://bugs-legacy.mojang.com/browse/MC-279688) (digest)
- Botcraft still applies "stop sprinting when crouching fix in 1.21.4+" (gliding, Blindness or moving slowly → sprint off) for every version above 1.21.3, i.e. it does not model the 1.21.5 revert. — [Botcraft PhysicsManager.cpp](https://raw.githubusercontent.com/adepierre/Botcraft/master/botcraft/src/Game/Physics/PhysicsManager.cpp); contradicted for 1.21.5+ by [azalea movement.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-client/src/plugins/movement.rs)
- Grim's sprint checks (what a strict server tolerates): no sprint at food ≤ 6; no sprint while slowed by sneaking or by using an item **when in water**; no sprint started after Blindness; no sprint a tick after a hard horizontal collision (land only); no sprint while gliding; no sprint with eyes out while touching water unless swimming. — [Grim SprintA](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/checks/impl/sprint/SprintA.java), [SprintB](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/checks/impl/sprint/SprintB.java), [SprintC](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/checks/impl/sprint/SprintC.java), [SprintD](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/checks/impl/sprint/SprintD.java), [SprintE](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/checks/impl/sprint/SprintE.java), [SprintG](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/checks/impl/sprint/SprintG.java)
- Version switches near 26.1 in Grim's movement code: none at 26.1 for walking, jumping, water or sprinting; **26.2** adds `friction_modifier` and `air_drag_modifier` attributes (and `movementSpeed` used directly when block friction ≤ 0.6), changes bed bounce (0.66 → 0.75); 26.3 adds further block and vehicle rules. — [Grim BlockProperties.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/utils/nmsutil/BlockProperties.java); [Grim MovementTicker.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/predictionengine/movementtick/MovementTicker.java)
- Position packets: one per client tick; a position is sent when the move since the last sent one exceeds 2.0E-4 (squared compare) or every 20 ticks; rotation is added when it changed; an on-ground-only packet when just that flag changed; the flags carry `on_ground` and `horizontal_collision`. Since 1.21.2 key states go in a separate `player_input` packet. — [azalea movement.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-client/src/plugins/movement.rs)
- The bot's library: ground acceleration `speed × 0.1627714 / inertia³` with `inertia = slipperiness × 0.91`, airborne 0.02 (+30 % sprinting), jump 0.42, sprint-jump 0.2, step 0.6, cut-off 0.003, honey jump factor **0.4**, friction block taken one block below. — [prismarine-physics index.js](https://github.com/PrismarineJS/prismarine-physics/blob/master/index.js) (local copy)

### Inferences
Derived from the rules above (slipperiness 0.6):

| Case | b/t | m/s |
| --- | --- | --- |
| Walk: 0.1 × 0.98 / (1 − 0.546) | 0.2159 | **4.317** |
| Sprint: 0.13 × 0.98 / 0.454 | 0.2806 | **5.612** |
| Sneak: × 0.3 | 0.0648 | **1.295** |
| Sprint-jumping on flat ground, jump held | 0.356 | **7.11** |
| Forward + strafe (input length 1.0 instead of 0.98) | — | 4.405 walking, 5.727 sprinting |

- Slide after releasing the keys from a sprint (distance moved in each following tick): **0.1532, 0.0837, 0.0457, 0.0249, 0.0136**, 0.0074, 0.0041, then 0 (cut-off); total about 0.33 blocks. From a walk: 0.1179, 0.0644, 0.0351, 0.0192, 0.0105, 0.0057, 0.0031, 0; total about 0.26. The bot's measured 0.153, 0.084, 0.046, 0.025, 0.014 is the sprint sequence to three decimals.
- In 26.1 the practical sprint rules are: starting needs sprint key (or double-tap), forward, food > 6, not sneaking, not using an item, no Blindness; a running sprint ends on releasing forward, hard wall collision, food ≤ 6, Blindness, entering water with the head out, or a knockback hit (the client re-sprints at once if the key is still held). Starting to sneak or to use an item during a sprint does not end it (it just slows the input), because the 1.21.4 change was reverted in 1.21.5. Confidence medium: azalea's port and the changelog digests agree; Botcraft disagrees but visibly was not updated for the revert.

Bot-value verdicts (walking)

| Bot value | Verdict | Notes |
| --- | --- | --- |
| Walk 4.317, sprint 5.612, sneak 1.295 m/s | **matches** (high) | |
| Sprint-jump ≈ 7.1 m/s | **matches** (derived 7.11) | |
| Ground friction 0.6 × 0.91 = 0.546; arrival speeds 0.153, 0.084, 0.046, 0.025, 0.014 | **matches** exactly (sprint release) | Then 0.0074, 0.0041, 0. |
| Air control 0.02 (0.026 sprinting), air drag 0.91 / 0.98 | **matches** (high) | |
| Jump velocity 0.42 | **matches** | 1.21.2+: `max(0.42, vy)`; library sets it flat (differs only when already rising faster). |
| Step height 0.6 | **matches** | |
| Sprint needs hunger above 6 | **matches** (high) | |
| Sprint cancelled by collisions | **matches** for hard collisions on land; **not** while swimming | |
| Sprint cancelled by attacking | **matches** for knockback hits (26.3 verbatim) | Velocity × 0.6 too. |
| Sprint cancelled by sneaking / using items | **differs for 26.1**: they block starting a sprint, they do not end one (1.21.4 only) | Medium confidence. |
| Sprint cancelled by Blindness | **matches** on current clients (azalea); older clients only blocked starting | |
| Honey block jump factor (library 0.4) | **differs**: 0.5 | Not asked, found in passing. |

### Gaps
- The Mojang changelog pages for 1.21.5 and 26.1 could not be opened (host not reachable; search budget exhausted), so "no sprint or movement change at 26.1" rests on Grim's version switches, not on patch notes.
- mcpk.wiki formulas (45° strafe, momentum threshold by version) could not be read; the numbers above are derived from code instead.
- The "minor horizontal collision" angle was not found.

## Entity pushing: the real formula

### Takeaway
The game pushes two overlapping bodies apart by `0.05 × (dx, dz) / √(max(|dx|, |dz|))` per tick: the push grows with the square root of the **distance between centres** (largest axis), not of the overlap, and there is no push at all when the centres are closer than 0.01. The bot's code in `natural.js` already implements exactly this; only its written description ("scaled by the square root of the overlap") is wrong.

### Cited Findings
- Full method, **1.8.x decompiled** (`Entity.applyEntityCollision`): `d0 = other.x − this.x; d1 = other.z − this.z; d2 = abs_max(d0, d1); if (d2 >= 0.01) { d2 = sqrt(d2); d0 /= d2; d1 /= d2; d3 = 1/d2; if (d3 > 1) d3 = 1; d0 *= d3; d1 *= d3; d0 *= 0.05; d1 *= 0.05; d0 *= (1 − entityCollisionReduction); … this.addVelocity(−d0, 0, −d1); other.addVelocity(d0, 0, d1); }`, skipped for rider/vehicle pairs and no-clip entities; a ridden entity is not pushed. — [MCP-919 Entity.java](https://raw.githubusercontent.com/Marcelektro/MCP-919/master/src/minecraft/net/minecraft/entity/Entity.java)
- **Vanilla 26.3, verbatim** start of the same method (`Entity.push(Entity)`): `if (!this.isPassengerOfSameVehicle(entity)) { if (!entity.noPhysics && !this.noPhysics) { double xa = entity.getX() − this.getX(); double za = entity.getZ() − this.getZ(); double dd = Mth.absMax(xa, za);` — same structure and same first step as 1.8; `push(xa, ya, za)` adds to the velocity when the values are finite. — [Paper Entity.java.patch](https://raw.githubusercontent.com/PaperMC/Paper/main/paper-server/patches/sources/net/minecraft/world/entity/Entity.java.patch)
- Grim does not predict this push exactly; it widens its allowed movement per nearby entity instead. — [Grim UncertaintyHandler.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/predictionengine/UncertaintyHandler.java)
- azalea and Botcraft leave entity pushing unimplemented ("TODO: pushEntities", "TODO: pushed by other entities"). — [azalea lib.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-physics/src/lib.rs); [Botcraft PhysicsManager.cpp](https://raw.githubusercontent.com/adepierre/Botcraft/master/botcraft/src/Game/Physics/PhysicsManager.cpp)

### Inferences
- For two players (width 0.6) the centres are always less than 1 apart when the boxes overlap, so `1/√d > 1` is clamped to 1 and the push on each body is `0.05 × (dx, dz) / √max(|dx|, |dz|)` blocks per tick, added to velocity. Along one axis that is `0.05 × √distance`: 0.039 at 0.6 apart (just touching), 0.027 at 0.3, 0.016 at 0.1, nothing below 0.01. The direction is not the normalised line between the centres; the larger axis is normalised to the square root and the smaller keeps its ratio.
- Bot verdict: **the code matches** (`natural.js` `pushFrom`: `d = max(|dx|, |dz|)`, none below 0.01, `d = √d`, `scale = min(1, 1/d) × 0.05 / d`); **the description differs** — replace "scaled by the square root of the overlap" with "scaled by the square root of the distance between the centres, so closer bodies are pushed less".
- Confidence that the tail of the method (after `absMax`) is unchanged in 26.x: medium-high. The head is verbatim-identical in 26.3 and Paper would show a patch hunk if it touched the rest, but I did not see the remaining lines.

### Gaps
- Which entities push the local player on the client (only other players, or mobs too) and the cramming rule were not checked.
- The modern replacement for `entityCollisionReduction` (removed after 1.8) was not checked.

## Turn speed: limits on a real client and what servers see

### Takeaway
A real client has no limit on how fast it turns; the only structure in its rotation is that every change is a whole number of mouse steps whose size is set by the sensitivity (0.15° per count at the default 100 %), and the server receives at most one rotation per tick. Vanilla servers check nothing here; anticheats look for step-size violations, exact 360° snaps and repeated identical rotations.

### Cited Findings
- Sensitivity step: a rotation delta is `counts × (s × 0.6 + 0.2)³ × 8 × 0.15` degrees, where `s` is the sensitivity slider value 0–1 (Grim inverts it as `sensitivity = (cbrt(step / 0.15 / 8) − 0.2) / 0.6`); the smallest possible step is `0.2³ × 8 × 0.15 = 0.0096°`. — [Grim AimProcessor.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/checks/impl/aim/processor/AimProcessor.java); [Grim GrimMath.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/utils/math/GrimMath.java)
- Grim estimates a player's sensitivity from the greatest common divisor of successive yaw and pitch deltas (using deltas under 5°), i.e. it expects deltas to share a step. — [Grim AimProcessor.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/checks/impl/aim/processor/AimProcessor.java)
- "Sent a large yaw snap": flagged when a yaw delta above 320° follows a delta under 30° while the yaw is inside ±360. — [Grim AimModulo360.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/checks/impl/aim/AimModulo360.java)
- A rotation packet whose yaw and pitch equal the previous ones is flagged (a real client only sends rotation when it changed). — [Grim AimDuplicateLook.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/checks/impl/aim/AimDuplicateLook.java)
- The client sends rotation once per tick, only if `y_rot_delta != 0 || x_rot_delta != 0`, in the same packet as the position when both changed. — [azalea movement.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-client/src/plugins/movement.rs)

### Inferences
- At the default slider (100 %, `s = 0.5`) the step is exactly 0.15°; at 200 % (`s = 1`) 0.614°; at the minimum 0.0096°. The mouse is read every frame, so the per-tick delta the server sees is the sum of all counts in 50 ms: any size, but always a multiple of the step (up to float rounding).
- No cap exists in these sources on degrees per tick; fast flicks of 180° within one or two ticks are legal. The bot's raised `physics.yawSpeed` is therefore not un-vanilla in itself. Mineflayer's default cap (8.6° a tick) is the un-vanilla part.
- Verdict for the bot: **matches** on speed (no limit); **differs** if `look.js` sends arbitrary float angles that are not multiples of one fixed step. That matters only on servers with aim checks (not the user's vanilla server). The cheap fix is to round every sent yaw and pitch change to a multiple of one step (0.15° for a default-sensitivity player) and never to resend an unchanged rotation.
- Yaw on a real client is not wrapped to ±180; it accumulates. A jump of about 360° in one tick is what a wrapping bot produces and is exactly what the "modulo 360" check looks for.

### Gaps
- No Mojang source for `Entity.turn` (the 0.15 factor and the ±90 pitch clamp) was read; the factor is taken from Grim's inversion of it.
- Human flick speeds (degrees per second) are a behaviour question, not a physics one, and were not researched here.

## Block reach and where a click lands

### Takeaway
Reach is 4.5 blocks for blocks and 3.0 for entities in survival, as attributes since 1.20.5 that a server can change, measured from the eye; the click point is wherever the crosshair ray hits the block's shape, so any point of the face, not its middle.

### Cited Findings
- Default player attributes: `block_interaction_range` 4.5 (range 0–64) and `entity_interaction_range` 3 (range 0–64), tracked from client 1.20.5; before 1.20.5 creative block reach is assumed 5.0. — [Grim PacketEntitySelf.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/utils/data/packetentity/PacketEntitySelf.java)
- Picking: eye position = feet + eye height of the current pose; the ray runs along the view vector for `max(entity range, block range)`; the block hit is the first intersection with a block shape; entities are tested inside the remaining distance; a hit beyond its own range (block 4.5, entity 3.0, measured eye to **hit location**) is turned into a miss. — [azalea pick.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-client/src/plugins/interact/pick.rs)
- Server-side tolerance example: Grim's reach check uses the `entity_interaction_range` attribute plus a default threshold of 0.0005 and a movement allowance, and notes it "should cancel 3.05+ or so in real-time". — [Grim Reach.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/checks/impl/combat/Reach.java)

### Inferences
- Because the range is measured to the hit location, a block whose centre is beyond 4.5 can still be clicked on its near face, and the eye height of the pose matters (1.62 standing, 1.27 sneaking, 0.4 swimming or crawling).
- The hit location sent with a block click is the ray's intersection point, so it is consistent with the rotation sent in the same tick: the eye, the look vector and the click point lie on one line. A bot that sends a click point off the centre must also be looking at that point. The bot's `natural.installClicks` (points off the middle) is right in principle; **verdict: matches** as long as the camera aims at the same point within the same tick.
- Verdict on reach: **matches** (4.5 / 3.0, attributes since 1.20.5, unchanged in Grim through 26.3).

### Gaps
- Creative-mode ranges on 1.20.5+ (modifiers on the two attributes) were not read from a source.
- The exact packet field layout for the cursor position in 26.1 was not checked.

## Body sizes when crouching, swimming and crawling; do swimmers fit one-block gaps

### Takeaway
A player is 0.6 wide and 1.8 tall standing, 1.5 tall crouching (eyes 1.27), and 0.6 tall with eyes at 0.4 while swimming, gliding or crawling, so a swimming player really does pass through one-block-high gaps; the bot's fixed 1.8-tall body is the one clear physical difference from a real client here.

### Cited Findings
- Pose table (width, height, eye height): standing 0.6 × 1.8, 1.62; crouching (1.14+) 0.6 × 1.5, 1.27; swimming, fall-flying and spin attack 0.6 × 0.6, 0.4; sleeping and dying 0.2 × 0.2; crouching on 1.9–1.13 clients was 1.65 tall. — [Grim Pose.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/utils/enums/Pose.java)
- Pose choice each tick (1.14+): only if the swimming-size box fits at all; wanted pose = gliding, sleeping, swimming (if the swimming flag is set), spin attack, crouching (sneak held and not flying), else standing; if the wanted pose does not fit (and not spectator or passenger): crouching if that fits, otherwise **swimming**. Fit tests shrink the box by 1.0E-7. — [Grim PlayerBaseTick.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/predictionengine/PlayerBaseTick.java); [azalea movement.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-client/src/plugins/movement.rs); [Botcraft PhysicsManager.cpp](https://raw.githubusercontent.com/adepierre/Botcraft/master/botcraft/src/Game/Physics/PhysicsManager.cpp)
- Crouching also happens without the key when standing does not fit but crouching does (**vanilla 26.1, verbatim** tail: `&& this.canPlayerFitWithinBlocksAndEntitiesWhen(Pose.CROUCHING) && (this.isShiftKeyDown() || !this.isSleeping() && !this.canPlayerFitWithinBlocksAndEntitiesWhen(Pose.STANDING))`). — [NeoForge 26.1.x LocalPlayer.java.patch](https://raw.githubusercontent.com/neoforged/NeoForge/26.1.x/patches/net/minecraft/client/player/LocalPlayer.java.patch)
- Crawling speed: "moving slowly" (input × sneaking speed 0.3) is true when crouching, or when the pose is swimming (or fall-flying without gliding) **and the player is not in water**; in water the swimming pose is not slowed. — [azalea movement.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-client/src/plugins/movement.rs); [Grim PlayerBaseTick.java](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/predictionengine/PlayerBaseTick.java)
- Wiki digests: "while swimming, players can go through one block gaps similar to when using an elytra"; "when in swim mode, the player is horizontal and one block high" (the collision box is 0.6 high; "one block" is the visual). — [Minecraft Wiki (Fandom copy), Swimming](https://minecraft.fandom.com/wiki/Swimming) (digest); [Minecraft Wiki (Fandom copy), Water](https://minecraft.fandom.com/wiki/Water) (digest)
- The bot's library has a single fixed body: half-width 0.3, height 1.8, no pose changes. — [prismarine-physics index.js](https://github.com/PrismarineJS/prismarine-physics/blob/master/index.js) (local copy)

### Inferences
- Bot verdicts: sizes 1.8 / 1.5 / 0.6 **match** the game (high); "the bot keeps a 1.8-tall body while swimming" **differs** from a real client (0.6 tall, eyes 0.4), which costs it: one-block-high water passages, swimming under a ceiling one block above the water, and the crawl state a player is left in when a swim ends under a low ceiling. It also means the bot sneaking under a 1.5-block ceiling is not possible with the library's box.
- The server knows the pose from the entity flags (swimming / sneaking), and other players see the body drawn from those flags, so a bot that sets the swim flag is drawn lying flat even though its own collision box is upright. The mismatch is invisible to others except where a real swimmer would fit and the bot does not.
- A swimmer that stops sprinting in a one-block-high flooded tunnel stays in the swimming pose (standing and crouching do not fit) and keeps full water speed there; on dry floor in the same gap it crawls at 0.3 × speed (about 1.3 m/s).

### Gaps
- Whether the vanilla **server** in 26.1 rejects positions that only fit a 0.6-tall box when the flags say otherwise was not checked.
- The eye height used for picking and for the eye-in-water test during the pose change tick (the game eases the camera, not the logic) was not verified.
