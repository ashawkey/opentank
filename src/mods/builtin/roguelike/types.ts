import type { AuxItem, WeaponType } from '../../../data/constants';
import type { LocalizedText } from '../../modHost';

export const ROGUELIKE_MOD_ID = 'builtin-roguelike-iron-protocol';
export const STORAGE_ROGUELIKE_META = 'tank1d22_roguelike_meta_v1';

export type Rarity = 'common' | 'rare' | 'epic' | 'boss' | 'cursed';

export type SynergyTag =
  | 'fire'
  | 'mine'
  | 'rapid'
  | 'ap'
  | 'explose'
  | 'shield'
  | 'economy'
  | 'flag'
  | 'mobility'
  | 'normal';

export type ChassisId = 'vanguard' | 'bastion' | 'pyromancer' | 'sapper' | 'amphibian';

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
  baseArmor: number;
  baseShield: number;
  speedBonusPct: number;
  fireCooldownPct: number;
  startingWeapon: WeaponType;
  startingAmmoBonusPct: number;
  startingAux: readonly AuxItem[];
  startingRelics: readonly string[];
  startingNormalMods: readonly string[];
  startingSpecialMods: readonly string[];
}

export type WeaponModSlotKind = 'normal' | 'special';

export interface StatModifiers {
  maxSpeedPct?: number;
  accelPct?: number;
  fireCooldownPct?: number;
  maxArmorFlat?: number;
  maxShieldFlat?: number;
  critChancePct?: number;
  critDamagePct?: number;
  dodgeChancePct?: number;
  bulletLifeFlat?: number;
  bulletSpeedPct?: number;
  maxSlotsFlat?: number;
  goldMultPct?: number;
  ammoRegenFlat?: number;
  damageFlat?: number;
  damageMultPct?: number;
  magnetRadiusFlat?: number;
}

export interface WeaponModDef {
  id: string;
  slot: WeaponModSlotKind;
  rarity: Rarity;
  tags: readonly SynergyTag[];
  /** Optional weapon restriction for special mods (omit = applies to all special weapons) */
  weaponFilter?: readonly WeaponType[];
  name: LocalizedText;
  descLv1: LocalizedText;
  descLv2: LocalizedText;
  visualKey: string;
  modifiersLv1?: StatModifiers;
  modifiersLv2?: StatModifiers;
}

export interface InstalledWeaponMod {
  id: string;
  upgraded: boolean;
}

export interface RelicDef {
  id: string;
  rarity: Rarity;
  tags: readonly SynergyTag[];
  name: LocalizedText;
  description: LocalizedText;
  visualKey: string;
  /** Optional Cookie.png index (0..24) used as crisp icon fallback */
  cookieIcon?: number;
  maxStacks?: number;
  grantsAux?: AuxItem;
  modifiers?: StatModifiers;
}

export interface FlagModuleDef {
  id: string;
  name: LocalizedText;
  description: LocalizedText;
  cost: number;
  visualKey: string;
}

export type NodeType = 'skirmish' | 'elite' | 'blitz' | 'vault' | 'event' | 'depot' | 'shop' | 'boss';

export type EliteAffixId = 'haste' | 'armored' | 'volatile' | 'sapper' | 'commander' | 'splitter';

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
  maxArmor: number;
  armor: number;
  maxShield: number;
  shield: number;
  shieldRegenTimerMs: number;
  normalSlotsMax: number;
  specialSlotsMax: number;
  normalMods: InstalledWeaponMod[];
  specialMods: InstalledWeaponMod[];
  relics: Record<string, number>; // relicId -> stacks
  auxCores: AuxItem[];            // stacked AuxItem capabilities
  specialWeapon: WeaponType;
  specialAmmo: number;
  overdrivePct: number;           // 0..100
  deathDefyUsedThisStage: boolean;
  stillTimerMs: number;           // for static sniper relics
  distMovedPx: number;            // for sapper passive auto-mine
  shieldCounterCdMs: number;
  impactBlastCdMs: number;
}

export interface ShopStockItem {
  uid: string;
  kind: 'relic' | 'weapon_mod' | 'flag_module' | 'repair' | 'weapon_switch';
  refId: string;
  price: number;
  sold: boolean;
  weaponType?: WeaponType;
}

export interface DraftOption {
  uid: string;
  kind: 'relic' | 'weapon_mod' | 'weapon_switch' | 'gold_pack';
  refId: string;
  weaponType?: WeaponType;
  goldAmount?: number;
}

export interface ScrapCoin {
  id: number;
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
  kind: 'volatile' | 'airstrike' | 'fire_cross';
}

export interface BossLaserTelegraph {
  ownerId: number;
  x: number;
  y: number;
  dir: number;
  timerMs: number;
  maxTimerMs: number;
}

export interface EliteRuntimeMeta {
  tankId: number;
  affixes: EliteAffixId[];
  sapperCdMs: number;
  auraCdMs: number;
  maxHp: number;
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
  /** Act 3 shield generator tile coords (4 generators) */
  generators?: { tx: number; ty: number; hp: number; maxHp: number; alive: boolean }[];
  ringShrinkStage?: number;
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
  active: boolean;
  phase: RunPhase;
  protocol: number; // Ascension 0..10
  act: number;      // 1, 2, 3, or 4+ (Endless Abyss)
  endlessLoop: number;
  gold: number;
  flagHp: number;
  flagMaxHp: number;
  flagModules: string[];
  flagTurretCdMs: number;
  flagRepairCdMs: number;
  flagAutoGuardUsed: boolean;
  sectorMap: SectorMap | null;
  currentNodeId: string | null;
  lastCompletedNodeId: string | null;
  players: Record<'1' | '2', PlayerBuildState>;
  activeShop: ShopStockItem[] | null;
  shopRerollCost: number;
  activeDraft: DraftOption[] | null;
  draftRerollsLeft: number;
  draftIsBoss: boolean;
  activeEventId: string | null;
  depotUsed: boolean;
  /** Per-battle transient state (JSON-serializable for save/sync!) */
  battleNodeType: NodeType;
  battleNoFlag: boolean;
  battleSurvivalTargetMs: number;
  battleSurvivalElapsedMs: number;
  battleBossId: BossId | null;
  coins: ScrapCoin[];
  nextLocalId: number;
  elites: EliteRuntimeMeta[];
  bosses: BossRuntimeMeta[];
  blasts: PendingBlastZone[];
  lasers: BossLaserTelegraph[];
  ricochetCounts: Record<string, number>;
  stats: RunStats;
  metaRecorded: boolean;
}

export interface FieldEventChoice {
  id: string;
  label: LocalizedText;
  hint: LocalizedText;
}

export interface FieldEventDef {
  id: string;
  title: LocalizedText;
  body: LocalizedText;
  accentColor: string;
  choices: readonly FieldEventChoice[];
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
  discoveredMods: string[];
  blackBoxPoints: number;
}
