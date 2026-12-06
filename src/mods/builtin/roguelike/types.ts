import type { AuxItem, WeaponType } from '../../../data/constants';
import type { DelphiRng } from '../../../engine/rng';
import type { LocalizedText } from '../../modHost';

export const ROGUELIKE_MOD_ID = 'builtin-roguelike-iron-protocol';
export const STORAGE_ROGUELIKE_META = 'tank1d22_roguelike_meta_v1';
/** Bump to invalidate in-progress runs from older saves */
export const RUN_STATE_VERSION = 6;

export type Rarity = 'common' | 'rare' | 'boss' | 'cursed';

export type ChassisId =
  | 'vanguard'
  | 'bastion'
  | 'pyromancer'
  | 'sapper'
  | 'amphibian'
  | 'falcon'
  | 'scavenger'
  | 'warden'
  | 'prism'
  | 'blackbox'
  | 'revenant'
  | 'chameleon';

/**
 * Sub-weapon id: vanilla WeaponType 1..5 (Rapid, Fire, AP, Explose, Mine) plus Iron Protocol virtual
 * sub-weapons 6 Mortar, 7 Arc, 8 Frost, 9 Laser. Virtual subs ride on the Explose engine slot (SUB_CARRIER_WEAPON)
 * and are resolved by the mod (see systems/specialWeapons.ts).
 */
export type SubWeaponId = WeaponType | 6 | 7 | 8 | 9;

/** Main cannon attack type (always fires WeaponType.Normal shells, with different firing patterns) */
export type MainGunId = 'standard' | 'twin' | 'scatter' | 'gatling' | 'ricochet' | 'tungsten' | 'railgun';

/** The two upgradable weapon slots */
export type WeaponSlot = 'main' | 'sub';

export interface ChassisDef {
  id: ChassisId;
  name: LocalizedText;
  title: LocalizedText;
  description: LocalizedText;
  passiveName?: LocalizedText;
  passiveDesc?: LocalizedText;
  accentColor: string;
  visualKey: string;
  unlockRequirement?: LocalizedText;
  /** Secret chassis: shown only as ??? while locked */
  secret?: boolean;
  baseHull: number;
  baseShield: number;
  speedBonusPct: number;
  startingMain: MainGunId;
  startingSub: SubWeaponId;
  startingRelics: readonly string[];
  /** Relics never offered to this chassis (they would duplicate its passive) */
  excludeRelics?: readonly string[];
  /** Build archetype tags: relic drafts favor relics sharing one (see RelicDef.tags) */
  tags?: readonly string[];
}

/** Integer-only stat modifiers (no crits, no dodge, no % damage) */
export interface StatModifiers {
  maxSpeedPct?: number;
  /** Fire interval (time between shots inside a magazine; sub-weapon cooldown when not mainOnly), additive */
  fireCooldownPct?: number;
  /** Separate multiplicative fire-interval factor (Boss / Cursed relics): x(1 + pct/100) per stack */
  reloadScalePct?: number;
  /** Main-cannon magazine reload time, additive % */
  magReloadPct?: number;
  /** Main-cannon magazine size: flat rounds and % (applied after flat) */
  magSizeFlat?: number;
  magSizePct?: number;
  maxHullFlat?: number;
  maxShieldFlat?: number;
  bulletLifeFlat?: number;
  bulletSpeedPct?: number;
  /** Shell flight time (= range) */
  rangePct?: number;
  goldMultPct?: number;
  magnetRadiusFlat?: number;
}

export interface RelicDef {
  id: string;
  rarity: Rarity;
  name: LocalizedText;
  /** One sentence: at most one condition and one effect */
  description: LocalizedText;
  visualKey: string;
  grantsAux?: AuxItem;
  modifiers?: StatModifiers;
  /** Weapon modifiers only apply to the main cannon */
  mainOnly?: boolean;
  /** Copies one player can own (default 1); `modifiers` add up per stack */
  maxStacks?: number;
  /** What each extra stack does, for relics whose special effect scales (numeric relics just add up) */
  stackDesc?: LocalizedText;
  /** `modifiers` (and the special effect) only apply while this main gun is mounted */
  requiresGun?: MainGunId;
  /**
   * Build archetypes (fire, mines, shields, ricochet, economy, speed, base, combo, ammo, reload, sniper,
   * hull, elite, `gun:<MainGunId>`, coop). Drafts favor relics sharing a tag with the build; 'coop'
   * relics are only offered in 2-player runs.
   */
  tags?: readonly string[];
  /** Event-exclusive: never enters random drafts / shops / random-relic rewards */
  eventOnly?: boolean;
}

export type NodeType = 'skirmish' | 'elite' | 'blitz' | 'vault' | 'event' | 'depot' | 'shop' | 'boss';

export type EliteAffixId =
  | 'haste'
  | 'armored'
  | 'volatile'
  | 'sapper'
  | 'commander'
  | 'splitter'
  | 'aegis'
  | 'reflect'
  | 'scorch'
  | 'nullify'
  | 'cryo_aura'
  | 'vanguard_link'
  | 'overclock'
  | 'laser';

/** Veteran traits rolled on ordinary enemies from Act 2 on (content/veterans.ts) */
export type VeteranTraitId = 'heavy' | 'reactive' | 'jammer' | 'sniper' | 'medic' | 'hunter';

/** New enemy weapon variants (drawn from RlTank.png) */
export type FoeVariantId = 'mortar' | 'arc' | 'frost';

/** Per-enemy Iron Protocol runtime state (veteran traits, variants, stun / chill), keyed by tank id */
export interface FoeMeta {
  variant?: FoeVariantId;
  traits: VeteranTraitId[];
  /** Remaining ms of stun (AI frozen) */
  stunMs?: number;
  /** Frost chill: slow percent (50 Lv1 / 80 Lv2+, bosses capped at 50) and its remaining duration */
  chill?: number;
  chillMs?: number;
  /** Frost stream hits taken (every 2nd hit deals 1 damage so even 1-HP foes survive the first hit chilled) */
  frostHits?: number;
  /** Generic per-foe ability cooldown (mortar / arc / sniper / medic) */
  abilityCdMs?: number;
  /** Reactive Armor: the first hit is still to be absorbed */
  reactiveReady?: boolean;
  /** Field Logistics law: ms since this injured non-boss foe last took damage */
  outOfCombatMs?: number;
  /** Reflect elites: hits taken (every 4th is reflected) */
  hitsTaken?: number;
  /** Armored elites: low-damage hits taken (every 2nd one lands) */
  softHits?: number;
}

/** Telegraphed enemy attack that cannot be blocked (shown with a red warning, see playfieldOverlay) */
export interface DangerTelegraph {
  id: number;
  kind: 'mortar' | 'arc' | 'phase';
  ownerId: number;
  x: number;
  y: number;
  radiusPx: number;
  timerMs: number;
  maxTimerMs: number;
  damage: number;
}

/** Act Law ids (content/actLaws.ts) */
export type ActLawId =
  | 'electronic_war'
  | 'artillery_cover'
  | 'steel_tide'
  | 'flank_breach'
  | 'scorched_earth'
  | 'permafrost'
  | 'minefield_protocol'
  | 'reactive_plating'
  | 'volatile_wrecks'
  | 'field_logistics'
  | 'sniper_lockdown'
  | 'supply_embargo';

/** Repair Depot actions (systems/depotSystem.ts) */
export type DepotChoiceId = 'heal' | 'base' | 'main' | 'sub' | 'refill' | 'supply';

/** Main-cannon Lv3 specialization (Depot): 'drum' magazine +50%, 'breech' reload -30% */
export type MainMasteryId = 'drum' | 'breech';

/** Registered in content/bosses (BOSS_REGISTRY); each Act draws one from its pool when the map is generated */
export type BossId = string;

export interface SectorNode {
  id: string;
  act: number;
  floor: number; // 0..11
  col: number;   // 0..4
  type: NodeType;
  nextIds: string[];
  visited: boolean;
  bossId?: BossId;
  /** Vault nodes: VaultVariantDef id (drawn with the map so it is shown before entering) */
  envTag?: string;
}

export interface SectorMap {
  act: number;
  floors: number;
  nodes: SectorNode[];
}

export interface PlayerBuildState {
  playerNum: 1 | 2;
  chassisId: ChassisId;
  /** Hull persists across battles and is the run's key resource (only fully restored between Acts) */
  maxHull: number;
  hull: number;
  /** Permanent max-hull changes from events / protocol (not derived from chassis or relics) */
  hullMaxBonus: number;
  /** Permanent max-shield changes from events (optional for older saves) */
  shieldMaxBonus?: number;
  /** Shield refills at battle start; regenerates in battle ONLY with the Aegis Dynamo relic */
  maxShield: number;
  shield: number;
  shieldRegenTimerMs: number;
  mainGun: MainGunId;
  mainLevel: number; // 1..3
  subWeapon: SubWeaponId;
  subLevel: number; // 1..3 (also drives vanilla powerLvl)
  /** Legacy depot specializations (optional for older saves; no longer granted) */
  mainMastery?: MainMasteryId;
  subMastery?: boolean;
  /** Legacy depot "Reinforce" uses (optional for older saves; no longer granted) */
  reinforceCount?: number;
  /** Main-cannon magazine: rounds left, true while the reload runs, ms since the last shot, top-off timer */
  magAmmo?: number;
  magReloading?: boolean;
  magIdleMs?: number;
  magTopOffMs?: number;
  /** Kill credit banked toward the next Ammo Scavenger round (per sub-weapon, see AMMO_SCAVENGER_KILLS) */
  subKillCredit?: number;
  /** Frost chill on the player (enemy Frost tanks): remaining ms of the 50% slow */
  chillMs?: number;
  /** Bombard Beacon (auto_turret) timer */
  turretCdMs?: number;
  specialAmmo: number;
  /** Main-cannon shots fired this run (drives Double-Tap Striker) */
  mainShotCount: number;
  /** Gold is personal (shop / rewards are per player, like Slay the Spire 2 co-op) */
  gold: number;
  relics: Record<string, number>; // relicId -> stacks (1..RelicDef.maxStacks)
  auxCores: AuxItem[];
  stillTimerMs: number;
  distMovedPx: number;
  /** Adrenaline Injector: remaining post-kill speed burst (optional for older saves) */
  speedBurstMs?: number;
  /** Trail Dispenser: px driven since the last free mine */
  mineTrailPx?: number;
  /** Restless Engine (cursed): ms spent standing still */
  restlessMs?: number;
  /** Remaining timed mine-slow duration in ms (L1=10s, L2=15s, L3=20s) */
  mineSlowMs?: number;
  /** Initial duration of the active mine-slow (for HUD/playfield countdown gauge) */
  mineSlowMaxMs?: number;
  /** Relay Beacon: artillery strike already used this battle */
  relayBeaconUsed?: boolean;
  /** Siege Sight (sig_howitzer_sight): last engine tick when the bonus mortar blast triggered */
  howitzerLastTick?: number;
  /** Charge Laser (SUB_LASER): current charge duration (ms) while holding fireSpecial (0 = idle) */
  laserChargeMs?: number;
  /** Charge Laser (SUB_LASER): post-shot cooldown remaining (ms) */
  laserCdMs?: number;
}

export type OfferKind = 'relic' | 'upgrade' | 'main_swap' | 'sub_swap';

/** Black Market variants (stored in SectorNode.envTag of shop nodes; content/markets.ts) */
export type MarketVariantId = 'black_market' | 'arms_dealer' | 'smuggler' | 'intel_post';

export interface ShopStockItem {
  uid: string;
  /** 'reroll_law': redraws the newest Act Law */
  kind: OfferKind | 'repair_hull' | 'repair_base' | 'reroll_law';
  /** relic id | 'main' / 'sub' for upgrade | MainGunId | String(SubWeaponId) */
  refId: string;
  price: number;
  sold: boolean;
}

export interface DraftOption {
  uid: string;
  kind: OfferKind | 'gold_pack';
  refId: string;
  goldAmount?: number;
}

export interface ScrapCoin {
  id: number;
  /** Player who earned this coin (only they can collect it); 0 = anyone */
  owner: 0 | 1 | 2;
  x: number;
  y: number;
  value: number;
  ageMs: number;
  lifeMs: number;
}

export interface PendingBlastZone {
  id: number;
  x: number;
  y: number;
  radiusPx: number;
  timerMs: number;
  maxTimerMs: number;
  level: number;
  team: number;
  ownerId: number;
  kind: 'volatile' | 'airstrike' | 'mortar' | 'bombard';
  /** 'bombard' / enemy 'mortar': direct damage to opposing tanks in the radius (no terrain damage) */
  damage?: number;
  /** Player mortar Lv3: leave fire on impact */
  fire?: boolean;
  /** Player mortar: tank id the guided shell follows until it lands */
  trackId?: number;
  /** Concussion Mount (mortar_concussion): stun duration (ms) applied to non-boss foes hit */
  stunMs?: number;
}

/** Delayed main-cannon follow-up shell (Twin Lv3 other barrel / Double-Tap Trigger) */
export interface PendingVolley {
  ownerId: number;
  timerMs: number;
  /** Perpendicular muzzle offset in px and angular spread (BulletEntity.perpSpread) */
  offsetPx: number;
  spread: number;
  life: number;
  speed: number;
  accel: number;
  maxSpeed: number;
  lifetimeMs: number;
  noIntercept?: boolean;
}

export interface BossLaserTelegraph {
  ownerId: number;
  /** 0 = enemy, 1 | 2 = player (defaults to 0 for older saves) */
  team?: number;
  x: number;
  y: number;
  dir: number;
  timerMs: number;
  maxTimerMs: number;
  /** Damage dealt on beam hit (defaults to 2) */
  damage?: number;
  /** True = passes through all walls without destroying terrain (defaults to true); false = stops at solid walls */
  pierceWalls?: boolean;
  /** Beam corridor half-width in px (defaults to 4 -> 20px center-to-center hit distance vs 32px hulls) */
  halfWidthPx?: number;
  /** Optional max beam length in px (defaults to map boundary) */
  maxLengthPx?: number;
  /** Beam color override (defaults to red for enemy, cyan for player) */
  color?: string;
  /** Spawns a 2x2 fire patch at each hit target (Inferno Juggernaut thermal beam) */
  igniteHits?: boolean;
  /** Keeps origin anchored to the living owner tank while charging (defaults to true) */
  followOwner?: boolean;
  /** Legacy bolt life from older saves */
  life?: number;
}

/** Alias for the unified telegraph laser type (shared by enemies, bosses, and future player laser weapons) */
export type TelegraphLaser = BossLaserTelegraph;

/** Render-only fired laser beam afterimage (world px) */
export interface LaserBeamFx {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  dir: number;
  widthPx: number;
  color: string;
  ttlMs: number;
  maxTtlMs: number;
  team: number;
}

/** Enemy shield layers: each absorbs one whole hit; one layer regrows after a few seconds without damage */
export interface EnemyShield {
  layers: number;
  max: number;
  regenMs: number;
}

export interface EliteRuntimeMeta {
  tankId: number;
  affixes: EliteAffixId[];
  sapperCdMs: number;
  auraCdMs: number;
  maxHp: number;
  shield?: EnemyShield;
  /** Overclock elite affix: remaining telegraph ms before firing a 3-shot AP fan */
  overclockWarnMs?: number;
  /** Laser elite affix: cooldown ms until next wall-piercing laser lock */
  laserCdMs?: number;
}

export interface BossRuntimeMeta {
  tankId: number;
  bossId: BossId;
  /** 'main' for single bosses; multi-tank bosses use their own role names (e.g. twin 'alpha' / 'beta') */
  role: string;
  maxHp: number;
  phase: 1 | 2 | 3;
  skillCdMs: number;
  skillIndex: number;
  moveCdMs: number;
  desiredDir: number;
  enraged: boolean;
  summonCdMs: number;
  /** Act 3 shield generator tile coords (4 generators) */
  generators?: { tx: number; ty: number; hp: number; maxHp: number; alive: boolean }[];
  ringShrinkStage?: number;
  shield?: EnemyShield;
  /** Inferno Juggernaut Phase 2 flame trail: last hull-center tile (internal map coords) */
  trailTx?: number;
  trailTy?: number;
  /** Free per-boss numeric state for BossBehavior implementations (JSON-safe) */
  vars?: Record<string, number>;
}

export type RunPhase =
  | 'chassis_pick'
  | 'briefing'
  | 'sector_map'
  | 'in_battle'
  | 'reward_draft'
  | 'depot'
  | 'shop'
  | 'event'
  | 'boss_reward'
  | 'victory'
  | 'defeat';

/**
 * Per-player state of the current out-of-battle menu phase. Lives in RunState so it is
 * saved and mirrored to the online partner together with the rest of the run.
 */
export interface PlayerMenuState {
  /** Finished the current phase (reward taken, left shop, depot action, event continued...) */
  done: boolean;
  /** Sector-map node this player wants to travel to (online co-op vote) */
  vote: string | null;
  chassis: ChassisId | null;
  draft: DraftOption[] | null;
  draftRerolls: number;
  shop: ShopStockItem[] | null;
  shopRerollCost: number;
  /** Event id assigned to this player (falls back to run.activeEventId for older saves) */
  eventId?: string | null;
  /** Event result text after this player chose */
  outcome: { en: string; zh: string } | null;
  /** Quartermaster Briefing options offered at run start (3 ids from content/briefings.ts) */
  briefing?: string[] | null;
}

export interface RunStats {
  kills: number;
  elitesKilled: number;
  bossesKilled: number;
  floorsCleared: number;
  goldEarned: number;
  damageDealt: number;
  /** Reflect-affix elites defeated this run (unlocks Prism Striker) */
  reflectElitesKilled?: number;
  /** Enemies killed by player mines this run (unlocks Sapper Mole) */
  mineKills?: number;
  /** Won an Elite or Boss battle with no hull/base damage (unlocks Falcon Lancer) */
  perfectEliteOrBoss?: boolean;
  /** Bought out every item in a Black Market in one visit (unlocks Scavenger Rig) */
  clearedShop?: boolean;
  /** Number of main/sub weapon swaps performed this run (unlocks Chameleon-X quest) */
  weaponSwaps?: number;
  /** Boss ids encountered this run (for Boss Codex) */
  bossesEncountered?: string[];
  /** Boss ids defeated this run (for Boss Codex) */
  bossesDefeated?: string[];
  /** Boss ids defeated without taking hull/base damage (for Boss Codex) */
  perfectBosses?: string[];
}

export interface RunState extends Record<string, unknown> {
  version: number;
  /** Identifies one run across save slots (0 = not started); a lost run's saves are deleted by id */
  runId: number;
  /** Starting RNG seed for this run (custom or generated) */
  seed?: number;
  /** True when the run was launched with a player-entered custom seed */
  customSeed?: boolean;
  active: boolean;
  phase: RunPhase;
  protocol: number; // Ascension 0..10
  act: number;      // 1, 2, 3, or 4+ (Endless Abyss)
  endlessLoop: number;
  flagHp: number;
  flagMaxHp: number;
  flagAutoGuardUsed: boolean;
  sectorMap: SectorMap | null;
  currentNodeId: string | null;
  lastCompletedNodeId: string | null;
  players: Record<'1' | '2', PlayerBuildState>;
  /** Number of players taking part in menus (1 solo, 2 local / online co-op) */
  playerCount: 1 | 2;
  menu: Record<'1' | '2', PlayerMenuState>;
  draftIsBoss: boolean;
  /** Current draft is a bonus vault relic crate (Rare-leaning, no weapon refits) */
  draftIsCrate?: boolean;
  activeEventId: string | null;
  /** Engine-side effect to run after this state is applied (on every peer, exactly once) */
  pendingEffect: 'start_battle' | 'return_title' | null;
  /** Per-battle transient state (JSON-serializable for save/sync!) */
  battleNodeType: NodeType;
  /** True when the current battle was triggered as a surprise Elite Ambush from a Field Event (?) node */
  battleWasEventAmbush?: boolean;
  battleNoFlag: boolean;
  battleSurvivalTargetMs: number;
  battleSurvivalElapsedMs: number;
  /** Timed Annihilation (blitz): kills scored this battle & next kill count that drops a treasure crate */
  battleBlitzKills?: number;
  battleBlitzNextMilestone?: number;
  battleBossId: BossId | null;
  /** True until the player's hull or the base takes damage this battle */
  battlePerfect: boolean;
  coins: ScrapCoin[];
  nextLocalId: number;
  elites: EliteRuntimeMeta[];
  bosses: BossRuntimeMeta[];
  blasts: PendingBlastZone[];
  lasers: BossLaserTelegraph[];
  volleys: PendingVolley[];
  /** Per-enemy state (veteran traits / variants / stun / chill) keyed by String(tank id) (optional: older saves) */
  foes?: Record<string, FoeMeta>;
  /** Unblockable enemy attacks being telegraphed */
  dangers?: DangerTelegraph[];
  /** Render-only arc-lightning FX (points in world px) */
  arcFx?: { pts: number[]; ttlMs: number; team: number }[];
  /** Render-only fired laser beam FX (world px) */
  beamFx?: LaserBeamFx[];
  /** Act Laws active in the current Act (drawn when the Act starts) */
  actLaws?: ActLawId[];
  /** Artillery Cover law: ms until the next barrage */
  lawTimerMs?: number;
  /** ms during which kills cannot drop tactical cookies (set by Shockwave / EMP Freeze pickups) */
  tacticalLockMs?: number;
  ricochetCounts: Record<string, number>;
  stats: RunStats;
  metaRecorded: boolean;
  /** Boss ids already fought / drawn this run (Endless loops avoid repeats while the pool allows) */
  bossHistory?: string[];
  /** Field events already seen this run (non-repeatable unless the pool runs dry) */
  seenEventIds?: string[];
  /** Free-form run flags set by events (chain events, follow-ups) */
  eventFlags?: Record<string, number>;
  /** Chain promises: eligible event draws waited since opening, keyed by `<chain>_p<n>` */
  chainWaits?: Record<string, number>;
  /** Chain promises: Act in which each promise was opened, keyed by `<chain>_p<n>` */
  chainOpenedAct?: Record<string, number>;
  /** One-shot notices when a promise is settled by its fallback */
  chainNotices?: { playerNum: 1 | 2; text: EventOutcome }[];
  /** Extra reward drafts earned in battle (vault relic crates), granted after the normal reward */
  bonusDrafts?: number;
  /** Treasure-vault battle state (crates, lock pylons, timers); reset by each vault variant's populate */
  vault?: VaultRuntimeState;
  /** Map families / templates of the last few battles (the stage generator soft-avoids repeating them) */
  recentMapFamilies?: string[];
  recentMapTemplates?: string[];
}

/** Special vault treasure crates (spawned as cookies with custom-drawn per-kind icons) */
export type VaultCrateKind = 'relic' | 'repair' | 'gold';

export interface VaultRuntimeState {
  /** Crate cookies on the field: engine cookie id -> crate kind */
  crates: Record<string, VaultCrateKind>;
  /** Lock pylons (internal tile coords) of the Sealed Vault */
  pylons?: { tx: number; ty: number; hp: number; maxHp: number; alive: boolean }[];
  /** Free per-variant numeric state (timers, guardian id, flags) */
  vars: Record<string, number>;
}

export interface EventOutcome {
  en: string;
  zh: string;
}

/**
 * Helpers handed to event choice resolvers (built in lootSystem). Every mutation goes through the
 * run state, and randomness only through `rng`, so events stay save / lockstep safe.
 */
export interface EventCtx {
  run: RunState;
  build: PlayerBuildState;
  playerNum: 1 | 2;
  rng: DelphiRng;
  gainGold(n: number): void;
  /** Loses current Hull (never below 1) */
  loseHull(n: number): void;
  /** Permanent Max Hull change (negative = loss) */
  loseMaxHull(n: number): void;
  /** Permanent Max Hull gain (also heals by the same amount) */
  gainMaxHull(n: number): void;
  repair(n: number): number;
  /** Pays Gold; false (and nothing paid) if short */
  pay(cost: number): boolean;
  noGold(cost: number): EventOutcome;
  /** Random eligible relic of the given rarities (falls back to Gold when none left) */
  randomRelic(rarities: readonly Rarity[], extraEn?: string, extraZh?: string): EventOutcome;
  /** Grants a specific relic (a maxed one becomes a random relic of the same rarity) */
  relicOutcome(id: string, extraEn?: string, extraZh?: string): EventOutcome;
  /** Upgrades a weapon slot (null / maxed = Gold instead) */
  upgradeOutcome(slot: WeaponSlot | null, extraEn?: string, extraZh?: string): EventOutcome;
  lowestUpgradeSlot(): WeaponSlot | null;
  refillAmmo(): void;
  /** +1 permanent Max Shield layer (check `grantsShield` availability first) */
  addShieldLayer(): void;
  getFlag(key: string): number;
  setFlag(key: string, value: number): void;
}

export interface FieldEventChoice {
  id: string;
  label: LocalizedText;
  hint: LocalizedText;
  /** Max Hull this choice costs; unavailable unless the player keeps at least MIN_MAX_HULL_AFTER_COST */
  maxHullCost?: number;
  /** Adds a shield layer; unavailable at the shield cap or when shields are forbidden */
  grantsShield?: boolean;
  /** Extra availability rule (chassis-specific, relic-gated, gold...): returns why it is blocked, or null */
  requires?(build: PlayerBuildState, run: RunState): EventOutcome | null;
  /** Applies the choice for one player and returns the result text */
  resolve(ctx: EventCtx): EventOutcome;
}

export interface FieldEventDef {
  id: string;
  title: LocalizedText;
  body: LocalizedText;
  accentColor: string;
  choices: readonly FieldEventChoice[];
  /** Deliberately negative events: no generic "leave" choice is appended */
  noLeave?: boolean;
  /** Act pools (1..3; Endless uses ((act - 1) % 3) + 1) this event can appear in (default all) */
  acts?: readonly (1 | 2 | 3)[];
  /** Relative draw weight (default 10) */
  weight?: number;
  /** Extra draw condition (e.g. chain follow-ups that need an earlier flag) */
  available?(run: RunState, playerNum?: 1 | 2): boolean;
  /** May appear again in the same run (default: once per run while unseen events remain) */
  repeatable?: boolean;
}

export interface RoguelikeMetaProfile {
  version: number;
  runsPlayed: number;
  runsWon: number;
  totalKills: number;
  bestAct: number;
  bestFloors: number;
  maxProtocolUnlocked: number;
  unlockedChassis: ChassisId[];
  discoveredRelics: string[];
  blackBoxPoints: number;
  /** Lifetime counters for chassis unlocks (optional: older profiles merge defaults) */
  totalElitesKilled?: number;
  totalGoldEarned?: number;
  totalBossesKilled?: number;
  totalReflectElitesKilled?: number;
  totalMineKills?: number;
  /** Most recent Act 1 boss drawn for a new run (avoided on the next run so Act 1 doesn't repeat back-to-back) */
  lastAct1BossId?: BossId;
  /** Highest Protocol level (0..10) cleared with each chassis (for clear badges on chassis cards) */
  chassisBestProtocol?: Partial<Record<ChassisId, number>>;
  /** Per-Boss lifetime encounter / kill / perfect-victory stats (for Boss Codex) */
  bossStats?: Record<string, { seen: number; kills: number; perfect?: boolean }>;
}
