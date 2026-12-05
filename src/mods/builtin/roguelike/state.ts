import { AuxItem, WeaponType } from '../../../data/constants';
import type { GameEngine } from '../../../engine/gameEngine';
import { getChassisDef } from './content/chassis';
import { getRelicDef, getRelicMaxStacks } from './content/relics';
import { MAX_WEAPON_LEVEL, getMaxSpecialAmmo, subAmmoBase } from './content/weapons';
import {
  ChassisId,
  MainGunId,
  PlayerBuildState,
  PlayerMenuState,
  ROGUELIKE_MOD_ID,
  RUN_STATE_VERSION,
  RunState,
  SubWeaponId,
  WeaponSlot,
} from './types';

export const STARTING_GOLD = 50;
/** Shield layers are capped (one blue ring per layer around the tank) */
export const MAX_SHIELD_LAYERS = 3;

export function createPlayerMenuState(): PlayerMenuState {
  return { done: false, vote: null, chassis: null, draft: null, draftRerolls: 0, shop: null, shopRerollCost: 40, eventId: null, outcome: null };
}

/** Sub-weapon ammo granted by an Ammo Crate (Caisson) pickup or Bandolier at battle start: one full base load */
export function ammoCookieRefillFor(weapon: SubWeaponId): number {
  return subAmmoBase(weapon);
}

/** Extended Magazine: +50% max sub-weapon ammo per stack */
export const EXTENDED_MAG_PCT = 50;

/** Mine Satchel: +100% max Mine ammo per stack; Ammo Printer (Boss): -50% max ammo */
export const MINE_SATCHEL_PCT = 100;
export const AMMO_PRINTER_MAX_PCT = -50;

/** Depot sub-weapon mastery: +50% max ammo */
export const SUB_MASTERY_AMMO_PCT = 50;

export function maxAmmoFor(weapon: SubWeaponId, build?: PlayerBuildState): number {
  const base = getMaxSpecialAmmo(subAmmoBase(weapon));
  if (!build) return base;
  let pct = 100 + getRelicStacks(build, 'extended_mag') * EXTENDED_MAG_PCT;
  if (build.subMastery) pct += SUB_MASTERY_AMMO_PCT;
  if (weapon === WeaponType.Mine) pct += getRelicStacks(build, 'mine_satchel') * MINE_SATCHEL_PCT;
  if (hasRelic(build, 'boss_ammo_printer')) pct += AMMO_PRINTER_MAX_PCT;
  if (hasRelic(build, 'cursed_lone_wolf')) pct = Math.floor(pct / 2);
  return Math.max(1, Math.floor((base * pct) / 100));
}

/** Base max HP granted by relics when picked up (Sandbag Wall per stack, Citadel Core) */
export const RELIC_BASE_HP: Readonly<Record<string, number>> = { sandbag_wall: 1, boss_citadel: 3 };
/** Warden chassis: base max HP +1 */
export const WARDEN_BASE_HP_BONUS = 1;

export function createPlayerBuildFromChassis(
  playerNum: 1 | 2,
  chassisId: ChassisId,
  protocol = 0
): PlayerBuildState {
  const c = getChassisDef(chassisId);
  const build: PlayerBuildState = {
    playerNum,
    chassisId,
    maxHull: c.baseHull,
    hull: c.baseHull,
    hullMaxBonus: protocol >= 8 ? -1 : 0,
    maxShield: c.baseShield,
    shield: c.baseShield,
    shieldRegenTimerMs: 0,
    mainGun: c.startingMain,
    mainLevel: 1,
    subWeapon: c.startingSub,
    subLevel: 1,
    specialAmmo: subAmmoBase(c.startingSub),
    mainShotCount: 0,
    gold: STARTING_GOLD,
    relics: {},
    auxCores: [],
    stillTimerMs: 0,
    distMovedPx: 0,
  };

  for (const relicId of c.startingRelics) {
    grantRelicToBuild(build, relicId, false);
  }
  syncBuildCapacities(build);
  build.hull = build.maxHull;
  build.shield = build.maxShield;
  return build;
}

export function createFreshRunState(
  chassisId: ChassisId = 'vanguard',
  protocol = 0
): RunState {
  const baseFlagHp = (protocol >= 4 ? 2 : 3) + (chassisId === 'warden' ? WARDEN_BASE_HP_BONUS : 0);
  return {
    version: RUN_STATE_VERSION,
    runId: 0,
    active: true,
    phase: 'chassis_pick',
    protocol,
    act: 1,
    endlessLoop: 0,
    flagHp: baseFlagHp,
    flagMaxHp: baseFlagHp,
    flagAutoGuardUsed: false,
    sectorMap: null,
    currentNodeId: null,
    lastCompletedNodeId: null,
    players: {
      '1': createPlayerBuildFromChassis(1, chassisId, protocol),
      '2': createPlayerBuildFromChassis(2, chassisId, protocol),
    },
    playerCount: 1,
    menu: { '1': createPlayerMenuState(), '2': createPlayerMenuState() },
    draftIsBoss: false,
    activeEventId: null,
    pendingEffect: null,
    battleNodeType: 'skirmish',
    battleNoFlag: false,
    battleSurvivalTargetMs: 0,
    battleSurvivalElapsedMs: 0,
    battleBossId: null,
    battlePerfect: true,
    coins: [],
    nextLocalId: 1,
    elites: [],
    bosses: [],
    blasts: [],
    lasers: [],
    volleys: [],
    ricochetCounts: {},
    stats: {
      kills: 0,
      elitesKilled: 0,
      bossesKilled: 0,
      floorsCleared: 0,
      goldEarned: 0,
      damageDealt: 0,
    },
    metaRecorded: false,
  };
}

/** Returns the active run; runs saved by an older (incompatible) version are discarded. */
export function getRunState(engine: GameEngine): RunState {
  const run = engine.getModData<RunState>(ROGUELIKE_MOD_ID, () => createFreshRunState());
  if (run.version !== RUN_STATE_VERSION) {
    const fresh = createFreshRunState();
    fresh.active = false;
    engine.setModData(ROGUELIKE_MOD_ID, fresh);
    return fresh;
  }
  return run;
}

export function getRelicStacks(build: PlayerBuildState, relicId: string): number {
  return build.relics[relicId] ?? 0;
}

export function hasRelic(build: PlayerBuildState, relicId: string): boolean {
  return getRelicStacks(build, relicId) > 0;
}

/** Recompute derived max Hull / max Shield / Aux cores from chassis + relics + permanent bonuses */
export function syncBuildCapacities(build: PlayerBuildState): void {
  const chassis = getChassisDef(build.chassisId);
  let maxHull = chassis.baseHull + build.hullMaxBonus;
  let maxShield = chassis.baseShield + (build.shieldMaxBonus ?? 0);

  for (const [relicId, stacks] of Object.entries(build.relics)) {
    const def = getRelicDef(relicId);
    if (!def) continue;
    if (def.modifiers?.maxHullFlat) maxHull += def.modifiers.maxHullFlat * stacks;
    if (def.modifiers?.maxShieldFlat) maxShield += def.modifiers.maxShieldFlat * stacks;
    if (def.grantsAux !== undefined && !build.auxCores.includes(def.grantsAux)) {
      build.auxCores.push(def.grantsAux);
    }
  }

  if (hasRelic(build, 'cursed_glass_cannon')) maxHull = Math.min(maxHull, 3);
  if (hasRelic(build, 'cursed_paper_hull')) maxHull = 1;
  if (hasRelic(build, 'cursed_berserk_engine')) maxShield = 0;

  build.maxHull = Math.max(1, maxHull);
  build.hull = Math.min(build.maxHull, Math.max(0, build.hull));
  build.maxShield = Math.max(0, Math.min(MAX_SHIELD_LAYERS, maxShield));
  build.shield = Math.min(build.maxShield, Math.max(0, build.shield));
}

/** True if the build can take (another stack of) this relic */
export function canGainRelic(build: PlayerBuildState, relicId: string): boolean {
  const def = getRelicDef(relicId);
  return !!def && getRelicStacks(build, relicId) < getRelicMaxStacks(def);
}

/** Grants a relic or one more stack of it. Returns false if unknown or already at max stacks. */
export function grantRelicToBuild(
  build: PlayerBuildState,
  relicId: string,
  healOnMaxIncrease = true,
  run?: RunState
): boolean {
  if (!canGainRelic(build, relicId)) return false;

  const prevMaxHull = build.maxHull;
  const prevMaxShield = build.maxShield;
  build.relics[relicId] = getRelicStacks(build, relicId) + 1;
  syncBuildCapacities(build);

  if (healOnMaxIncrease) {
    if (build.maxHull > prevMaxHull) build.hull += build.maxHull - prevMaxHull;
    if (build.maxShield > prevMaxShield) build.shield += build.maxShield - prevMaxShield;
    syncBuildCapacities(build);
  }

  if (relicId === 'boss_modular_turret') {
    build.mainLevel = Math.min(MAX_WEAPON_LEVEL, build.mainLevel + 1);
    build.subLevel = Math.min(MAX_WEAPON_LEVEL, build.subLevel + 1);
  }
  const baseHp = RELIC_BASE_HP[relicId];
  if (baseHp && run) {
    run.flagMaxHp += baseHp;
    run.flagHp += baseHp;
  }
  if (relicId === 'cursed_fragile_base' && run) {
    run.flagMaxHp = 1;
    run.flagHp = Math.min(run.flagHp, 1);
  }
  return true;
}

/** Removes one stack of a relic; its Aux core goes with the last stack (used when Memory of Sea shatters) */
export function removeRelicFromBuild(build: PlayerBuildState, relicId: string): void {
  const def = getRelicDef(relicId);
  const left = getRelicStacks(build, relicId) - 1;
  if (left > 0) {
    build.relics[relicId] = left;
    return;
  }
  delete build.relics[relicId];
  if (def?.grantsAux !== undefined) {
    build.auxCores = build.auxCores.filter((a) => a !== def.grantsAux);
  }
  syncBuildCapacities(build);
}

export function getWeaponLevel(build: PlayerBuildState, slot: WeaponSlot): number {
  return slot === 'main' ? build.mainLevel : build.subLevel;
}

export function canUpgradeWeapon(build: PlayerBuildState, slot: WeaponSlot): boolean {
  return getWeaponLevel(build, slot) < MAX_WEAPON_LEVEL;
}

export function upgradeWeapon(build: PlayerBuildState, slot: WeaponSlot): boolean {
  if (!canUpgradeWeapon(build, slot)) return false;
  if (slot === 'main') build.mainLevel += 1;
  else build.subLevel += 1;
  return true;
}

/** Bandolier (boss): the sub-weapon mount is locked, so no refits are offered or accepted */
export function canSwapSubWeapon(build: PlayerBuildState): boolean {
  return !hasRelic(build, 'bandolier');
}

/** Swapping keeps the slot's level (you upgrade the mount, not the gun). Returns false while the mount is locked. */
export function switchMainGun(build: PlayerBuildState, gun: MainGunId): void {
  build.mainGun = gun;
  build.magAmmo = undefined; // refilled to the new gun's magazine at the next battle
}

export function switchSubWeapon(build: PlayerBuildState, weapon: SubWeaponId): boolean {
  if (!canSwapSubWeapon(build)) return false;
  build.subWeapon = weapon;
  // A refit comes with the new gun's base load: swapping to a different sub never leaves you dry
  // (and never takes ammo away if you already carry more, up to the new gun's cap).
  build.specialAmmo = Math.min(maxAmmoFor(weapon, build), Math.max(build.specialAmmo, subAmmoBase(weapon)));
  return true;
}

export function repairHull(build: PlayerBuildState, amount: number): number {
  const before = build.hull;
  build.hull = Math.min(build.maxHull, build.hull + Math.max(0, amount));
  return build.hull - before;
}

export function grantAuxCore(build: PlayerBuildState, aux: AuxItem): void {
  if (!build.auxCores.includes(aux)) {
    build.auxCores.push(aux);
  }
}

const AUX_DISPLAY_PRIORITY: readonly AuxItem[] = [
  AuxItem.ShieldOfMoon,
  AuxItem.AmphiTank,
  AuxItem.AntiSkid,
  AuxItem.MemoryOfSea,
];

/** Visual AuxItem to render on the player tank: ShieldOfMoon > AmphiTank > AntiSkid > MemoryOfSea. */
export function getDisplayAuxCore(build: PlayerBuildState): AuxItem {
  for (const aux of AUX_DISPLAY_PRIORITY) {
    if (build.auxCores.includes(aux)) return aux;
  }
  return AuxItem.None;
}

export function getPlayerBuild(run: RunState, playerNum: 1 | 2): PlayerBuildState {
  return run.players[playerNum === 2 ? '2' : '1'];
}

/** Player numbers taking part in this run's menus (1, or 1 & 2 in co-op) */
export function runPlayerNums(run: RunState): (1 | 2)[] {
  return run.playerCount === 2 ? [1, 2] : [1];
}

export function getActivePlayerBuilds(engine: GameEngine, run: RunState): PlayerBuildState[] {
  const out: PlayerBuildState[] = [run.players['1']];
  if (run.playerCount === 2 || engine.twoPlayerMode || engine.players[1]?.joined) {
    out.push(run.players['2']);
  }
  return out;
}

export function getMenu(run: RunState, playerNum: 1 | 2): PlayerMenuState {
  return run.menu[playerNum === 2 ? '2' : '1'];
}

export function addGold(run: RunState, playerNum: 1 | 2, amount: number): void {
  getPlayerBuild(run, playerNum).gold += amount;
  run.stats.goldEarned += Math.max(0, amount);
}

/** Total gold across co-op players (for summaries) */
export function totalGold(run: RunState): number {
  return runPlayerNums(run).reduce((sum, pn) => sum + getPlayerBuild(run, pn).gold, 0);
}

/** True if any active player owns the relic (for run-wide effects like the Orbital Beacon) */
export function anyPlayerHasRelic(engine: GameEngine, run: RunState, relicId: string): boolean {
  return getActivePlayerBuilds(engine, run).some((b) => hasRelic(b, relicId));
}

/**
 * Parses a player-entered seed string into an unsigned 32-bit integer (null when empty).
 * Pure decimal integers are used directly; any other string is hashed deterministically via FNV-1a.
 */
export function parseSeedInput(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) return (n >>> 0) || 1;
  }
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) || 1;
}

/** Displays a uint32 seed in a compact, copy-friendly numeric form */
export function formatSeedCode(seed: number): string {
  return String(seed >>> 0);
}
