import type { AuxItem, WeaponType } from '../../../data/constants';
import type { LocalizedText } from '../../modHost';

export const ROGUELIKE_MOD_ID = 'builtin-roguelike-iron-protocol';
export const STORAGE_ROGUELIKE_META = 'tank1d22_roguelike_meta_v1';
/** Bump to invalidate in-progress runs from older saves */
export const RUN_STATE_VERSION = 4;

export type Rarity = 'common' | 'rare' | 'boss' | 'cursed';

export type ChassisId = 'vanguard' | 'bastion' | 'pyromancer' | 'sapper' | 'amphibian';

/** Main cannon attack type (always fires WeaponType.Normal shells, with different firing patterns) */
export type MainGunId = 'standard' | 'twin' | 'scatter' | 'gatling' | 'ricochet' | 'tungsten' | 'railgun';

/** The two upgradable weapon slots */
export type WeaponSlot = 'main' | 'sub';

export interface ChassisDef {
  id: ChassisId;
  name: LocalizedText;
  title: LocalizedText;
  description: LocalizedText;
  passiveName: LocalizedText;
  passiveDesc: LocalizedText;
  accentColor: string;
  visualKey: string;
  unlockRequirement?: LocalizedText;
  baseHull: number;
  baseShield: number;
  speedBonusPct: number;
  startingMain: MainGunId;
  startingSub: WeaponType;
  startingRelics: readonly string[];
}

/** Integer-only stat modifiers (no crits, no dodge, no % damage) */
export interface StatModifiers {
  maxSpeedPct?: number;
  /** Additive with other reload modifiers (common / rare relics, chassis); floor x0.4 */
  fireCooldownPct?: number;
  /** Separate multiplicative reload factor (Boss / Cursed relics): x(1 + pct/100) per stack */
  reloadScalePct?: number;
  maxHullFlat?: number;
  maxShieldFlat?: number;
  bulletLifeFlat?: number;
  bulletSpeedPct?: number;
  /** Shell flight time (= range) */
  rangePct?: number;
  goldMultPct?: number;
  ammoRegenFlat?: number;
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
}

export type NodeType = 'skirmish' | 'elite' | 'blitz' | 'vault' | 'event' | 'depot' | 'shop' | 'boss';

export type EliteAffixId = 'haste' | 'armored' | 'volatile' | 'sapper' | 'commander' | 'splitter' | 'aegis';

export type BossId = 'inferno_juggernaut' | 'twin_rail_striders' | 'omega_core';

export interface SectorNode {
  id: string;
  act: number;
  floor: number; // 0..11
  col: number;   // 0..4
  type: NodeType;
  nextIds: string[];
  visited: boolean;
  bossId?: BossId;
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
  subWeapon: WeaponType;
  subLevel: number; // 1..3 (also drives vanilla powerLvl)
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
}

export type OfferKind = 'relic' | 'upgrade' | 'main_swap' | 'sub_swap';

export interface ShopStockItem {
  uid: string;
  kind: OfferKind | 'repair_hull' | 'repair_base';
  /** relic id | 'main' / 'sub' for upgrade | MainGunId | String(WeaponType) */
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
  kind: 'volatile' | 'airstrike';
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
}

export interface BossLaserTelegraph {
  ownerId: number;
  x: number;
  y: number;
  dir: number;
  timerMs: number;
  maxTimerMs: number;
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
}

export interface BossRuntimeMeta {
  tankId: number;
  bossId: BossId;
  role: 'main' | 'alpha' | 'beta';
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
}

export type RunPhase =
  | 'chassis_pick'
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
  /** Event result text after this player chose */
  outcome: { en: string; zh: string } | null;
}

export interface RunStats {
  kills: number;
  elitesKilled: number;
  bossesKilled: number;
  floorsCleared: number;
  goldEarned: number;
  damageDealt: number;
}

export interface RunState extends Record<string, unknown> {
  version: number;
  /** Identifies one run across save slots (0 = not started); a lost run's saves are deleted by id */
  runId: number;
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
  activeEventId: string | null;
  /** Engine-side effect to run after this state is applied (on every peer, exactly once) */
  pendingEffect: 'start_battle' | 'return_title' | null;
  /** Per-battle transient state (JSON-serializable for save/sync!) */
  battleNodeType: NodeType;
  battleNoFlag: boolean;
  battleSurvivalTargetMs: number;
  battleSurvivalElapsedMs: number;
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
  ricochetCounts: Record<string, number>;
  stats: RunStats;
  metaRecorded: boolean;
  /** Map families / templates of the last few battles (the stage generator soft-avoids repeating them) */
  recentMapFamilies?: string[];
  recentMapTemplates?: string[];
}

export interface FieldEventChoice {
  id: string;
  label: LocalizedText;
  hint: LocalizedText;
  /** Max Hull this choice costs; unavailable unless the player keeps at least MIN_MAX_HULL_AFTER_COST */
  maxHullCost?: number;
  /** Adds a shield layer; unavailable at the shield cap or when shields are forbidden */
  grantsShield?: boolean;
}

export interface FieldEventDef {
  id: string;
  title: LocalizedText;
  body: LocalizedText;
  accentColor: string;
  choices: readonly FieldEventChoice[];
  /** Deliberately negative events: no generic "leave" choice is appended */
  noLeave?: boolean;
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
}
