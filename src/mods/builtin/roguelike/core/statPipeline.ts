import { TILE_SIZE, WeaponType } from '../../../../data/constants';
import type { TankEntity } from '../../../../engine/entities';
import type { GameEngine } from '../../../../engine/gameEngine';
import { getChassisDef } from '../content/chassis';
import { getRelicDef } from '../content/relics';
import { FROST_SLOW_PCT } from '../content/weapons';
import {
  MAX_MAG_SIZE_MULT,
  MIN_FIRE_INTERVAL_MS,
  MIN_MAG_RELOAD_PCT,
  getMainGunProfile,
  subCarrierWeapon,
} from '../content/weapons';
import type { PlayerBuildState, RunState, StatModifiers } from '../types';

/**
 * Integer-first build stats. There are no crits, dodge, or % damage multipliers:
 * shell damage IS bullet life in this engine (dmg = min(target armor, life)).
 *
 * Main cannons use magazines: `magSize` rounds `fireIntervalMs` apart, then a `magReloadMs` reload.
 * `fireCooldownMult` only scales sub-weapon cooldowns (main-cannon fire interval is `fireIntervalMs`).
 */
export interface EffectiveBuildStats {
  maxSpeedMult: number;
  /** Sub-weapon cooldown multiplier */
  fireCooldownMult: number;
  bulletLifeBonus: number;
  bulletSpeedMult: number;
  /** Main cannon only: flight distance multiplier, independent of shell speed */
  rangeMult: number;
  goldMult: number;
  magnetRadiusPx: number;
  /** Main-cannon magazine stats */
  magSize: number;
  fireIntervalMs: number;
  magReloadMs: number;
}

const BASE_MAGNET_RADIUS_PX = 96;
/** 3x Normal shell speed = 14px per 50Hz tick, still below the 16px tile so shells never skip walls */
const MAX_BULLET_SPEED_MULT = 3;
export const MAX_SPEED_MULT = 2;

/** Keys that are multiplicative or applied separately (not plain additive accumulators) */
const SPECIAL_KEYS: ReadonlySet<keyof StatModifiers> = new Set(['reloadScalePct']);

function accumulate(acc: Required<StatModifiers>, m: StatModifiers | undefined, stacks: number): void {
  if (!m) return;
  for (const key of Object.keys(m) as (keyof StatModifiers)[]) {
    if (SPECIAL_KEYS.has(key)) continue;
    acc[key] += (m[key] ?? 0) * stacks;
  }
}

/** Fire-interval floor (x of the gun's base interval) for stacked Boss / Cursed multipliers */
const MIN_INTERVAL_MULT = 0.35;
/** Sub-weapon cooldown floor */
const MIN_SUB_COOLDOWN_MULT = 0.4;
/** Combo Feeder: -5% fire interval per combo step, up to -25% */
const COMBO_FEEDER_PCT_PER_COMBO = 5;
const COMBO_FEEDER_MAX_PCT = 25;
/** Minefield Dividend: +10% Gold per own mine on the field, up to +50% */
const MINE_DIVIDEND_PCT = 10;
const MINE_DIVIDEND_MAX_PCT = 50;
/** Tandem Link: partner within this many px */
export const TANDEM_LINK_RANGE_PX = 6 * TILE_SIZE;
/** Depot masteries */
export const DRUM_MASTERY_MAG_PCT = 50;
export const BREECH_MASTERY_RELOAD_PCT = -30;
export const SUB_MASTERY_COOLDOWN_PCT = -20;
/** Enemy Jammer veterans: player reload +40% within this range */
export const JAMMER_RANGE_PX = 4 * TILE_SIZE;
export const JAMMER_RELOAD_PCT = 40;
/** Enemy Cryo Aura elites: players within 4 tiles move 35% slower */
export const CRYO_AURA_SPEED_PCT = -35;
const CRYO_AURA_RANGE_PX = 4 * TILE_SIZE;

/** Count of owned Cursed relic stacks (drives Bloodpact Husk passive) */
export function countCursedRelics(build: PlayerBuildState): number {
  let n = 0;
  for (const [id, stacks] of Object.entries(build.relics)) {
    if (stacks > 0 && getRelicDef(id)?.rarity === 'cursed') n += stacks;
  }
  return n;
}

/** True if a living Cryo Aura elite is within 4 tiles of this tank */
export function isInCryoAura(engine: GameEngine, run: RunState, tank: TankEntity): boolean {
  for (const em of run.elites) {
    if (!em.affixes.includes('cryo_aura')) continue;
    const e = engine.tanks.find((t) => t.id === em.tankId && !t.dead && t.spawnAnimMs <= 0);
    if (e && Math.hypot(e.x - tank.x, e.y - tank.y) <= CRYO_AURA_RANGE_PX) return true;
  }
  return false;
}

/** Enemy Frost tanks: chilled players move 50% slower (same one-hit slow as the player's Frost gun) */
export const PLAYER_CHILL_SPEED_PCT = -FROST_SLOW_PCT[0];

/** True if a live fire burns on or next to the 32px tank whose top-left is (x, y) */
export function isNearFire(engine: GameEngine, x: number, y: number): boolean {
  const tx = Math.floor((x + 16) / TILE_SIZE);
  const ty = Math.floor((y + 16) / TILE_SIZE);
  return engine.fires.some((f) => !f.dead && Math.abs(f.tileX - tx) <= 2 && Math.abs(f.tileY - ty) <= 2);
}

/** True if a jamming veteran is within range of this tank (run.foes holds veteran traits) */
export function isJammed(engine: GameEngine, run: RunState, tank: TankEntity): boolean {
  const foes = run.foes;
  if (!foes) return false;
  for (const e of engine.tanks) {
    if (e.isPlayer || e.dead || e.spawnAnimMs > 0) continue;
    if (!foes[String(e.id)]?.traits.includes('jammer')) continue;
    if (Math.hypot(e.x - tank.x, e.y - tank.y) <= JAMMER_RANGE_PX) return true;
  }
  return false;
}

/**
 * @param weaponForFire when provided, includes the main-gun profile for Normal shells
 * (damage / speed / range) so it only affects the main cannon.
 */
export function computeEffectiveBuildStats(
  run: RunState,
  build: PlayerBuildState,
  engine?: GameEngine,
  tank?: TankEntity,
  weaponForFire?: WeaponType
): EffectiveBuildStats {
  const acc: Required<StatModifiers> = {
    maxSpeedPct: getChassisDef(build.chassisId).speedBonusPct,
    fireCooldownPct: 0,
    reloadScalePct: 0,
    magReloadPct: 0,
    magSizeFlat: 0,
    magSizePct: 0,
    maxHullFlat: 0,
    maxShieldFlat: 0,
    bulletLifeFlat: 0,
    bulletSpeedPct: 0,
    rangePct: 0,
    goldMultPct: 0,
    magnetRadiusFlat: 0,
  };
  const isMain = weaponForFire === WeaponType.Normal;

  // Boss / Cursed fire-interval scale is its own multiplicative layer (x per stack)
  let intervalScale = 1;
  for (const [relicId, stacks] of Object.entries(build.relics)) {
    const def = getRelicDef(relicId);
    if (def?.mainOnly && weaponForFire !== undefined && !isMain) continue;
    if (def?.requiresGun && def.requiresGun !== build.mainGun) continue;
    accumulate(acc, def?.modifiers, stacks);
    if (def?.modifiers?.reloadScalePct) intervalScale *= Math.pow(1 + def.modifiers.reloadScalePct / 100, stacks);
  }

  const p = getMainGunProfile(build.mainGun, build.mainLevel);
  if (isMain) {
    acc.bulletLifeFlat += p.bulletLife;
    acc.bulletSpeedPct += p.bulletSpeedPct;
    acc.rangePct += p.rangePct;
  } else if (weaponForFire !== undefined && build.relics['hot_loaded_rounds']) {
    acc.bulletLifeFlat += 1;
  }
  if (build.chassisId === 'revenant' && weaponForFire !== undefined) {
    acc.bulletLifeFlat += Math.min(3, countCursedRelics(build));
  }
  if (build.chassisId === 'chameleon' && isMain) {
    acc.bulletLifeFlat += 1;
  }
  if (weaponForFire === WeaponType.Armor && build.subWeapon === WeaponType.Armor && build.subLevel >= 2) {
    // (+2 damage per level comes from vanilla AP life = 8 + powerLvl * 2)
    acc.bulletSpeedPct += 60;
  }

  if (build.mainMastery === 'drum') acc.magSizePct += DRUM_MASTERY_MAG_PCT;
  if (build.mainMastery === 'breech') acc.magReloadPct += BREECH_MASTERY_RELOAD_PCT;
  let subCooldownPct = 0;
  if (build.subMastery) subCooldownPct += SUB_MASTERY_COOLDOWN_PCT;

  if (build.relics['combo_feeder'] && engine) {
    const combos = engine.players[build.playerNum - 1]?.combos ?? 0;
    acc.fireCooldownPct -= Math.min(COMBO_FEEDER_MAX_PCT, combos * COMBO_FEEDER_PCT_PER_COMBO);
  }

  // Situational relics
  if (build.relics['run_and_gun'] && tank && tank.speed > 0) acc.fireCooldownPct -= 20 * build.relics['run_and_gun'];
  if (build.relics['tandem_link'] && engine && tank) {
    const partner = engine.tanks.find((t) => t.isPlayer && !t.dead && t.id !== tank.id);
    if (partner && Math.hypot(partner.x - tank.x, partner.y - tank.y) <= TANDEM_LINK_RANGE_PX) acc.magReloadPct -= 25;
  }
  if (build.relics['minefield_dividend'] && engine) {
    const mines = engine.mines.filter((m) => !m.dead && m.team === build.playerNum).length;
    acc.goldMultPct += Math.min(MINE_DIVIDEND_MAX_PCT, mines * MINE_DIVIDEND_PCT);
  }
  if ((build.relics['adrenaline_injector'] || build.relics['nitro_canister']) && (build.speedBurstMs ?? 0) > 0) acc.maxSpeedPct += 40;
  if (build.relics['gyro_stabilizer'] && build.magReloading) acc.maxSpeedPct += 40;
  if (build.relics['ember_tracks'] && engine && tank && isNearFire(engine, tank.x, tank.y)) {
    acc.maxSpeedPct += 30;
    acc.magReloadPct -= 30;
  }
  if (build.relics['cursed_desperate_trigger'] && build.hull <= 2) {
    acc.maxSpeedPct += 20;
    if (isMain) acc.bulletLifeFlat += 2;
  }

  if ((build.chillMs ?? 0) > 0) acc.maxSpeedPct += PLAYER_CHILL_SPEED_PCT;
  if (engine && tank && isInCryoAura(engine, run, tank)) acc.maxSpeedPct += CRYO_AURA_SPEED_PCT;
  if (engine && tank && isJammed(engine, run, tank)) acc.magReloadPct += JAMMER_RELOAD_PCT;

  const magSize = Math.max(
    1,
    Math.min(Math.floor(p.mag * MAX_MAG_SIZE_MULT), Math.floor(((p.mag + acc.magSizeFlat) * (100 + acc.magSizePct)) / 100))
  );
  const intervalMult = Math.max(MIN_INTERVAL_MULT, Math.max(0.5, 1 + acc.fireCooldownPct / 100) * intervalScale);
  const falconIntervalMult = build.chassisId === 'falcon' ? 1.8 : 1;
  const fireIntervalMs = Math.max(MIN_FIRE_INTERVAL_MS, Math.round(p.intervalMs * intervalMult * falconIntervalMult));
  const magReloadMs = Math.round((p.reloadMs * Math.max(MIN_MAG_RELOAD_PCT, 100 + acc.magReloadPct)) / 100);

  return {
    // Capped at 2x so very fast builds stay controllable on the 16px grid
    maxSpeedMult: Math.max(0.5, Math.min(MAX_SPEED_MULT, 1 + acc.maxSpeedPct / 100)),
    fireCooldownMult: Math.max(MIN_SUB_COOLDOWN_MULT, Math.max(0.5, 1 + (acc.fireCooldownPct + subCooldownPct) / 100) * intervalScale),
    bulletLifeBonus: acc.bulletLifeFlat,
    bulletSpeedMult: Math.max(0.6, Math.min(MAX_BULLET_SPEED_MULT, 1 + acc.bulletSpeedPct / 100)),
    rangeMult: Math.max(0.3, 1 + acc.rangePct / 100),
    goldMult: Math.max(0.5, (1 + acc.goldMultPct / 100) * (run.protocol >= 2 ? 0.85 : 1)),
    magnetRadiusPx: build.chassisId === 'scavenger' || build.relics['cursed_greed_magnet'] ? Infinity : BASE_MAGNET_RADIUS_PX + acc.magnetRadiusFlat,
    magSize,
    fireIntervalMs,
    magReloadMs,
  };
}

/** Permanent move-speed change in % from chassis + relics, after the cap (excludes situational bursts) */
export function getMoveSpeedPct(run: RunState, build: PlayerBuildState): number {
  return Math.round((computeEffectiveBuildStats(run, build).maxSpeedMult - 1) * 100);
}

/** Main-cannon shell range in tiles (Normal shell ~24.5 tiles at x1 range) */
export function getMainRangeTiles(run: RunState, build: PlayerBuildState): number {
  return 24.5 * computeEffectiveBuildStats(run, build, undefined, undefined, WeaponType.Normal).rangeMult;
}

/** Main-cannon magazine stats from gun level + relics + masteries (excludes situational bonuses) */
export function getMainMagStats(run: RunState, build: PlayerBuildState): { magSize: number; fireIntervalMs: number; magReloadMs: number } {
  const s = computeEffectiveBuildStats(run, build, undefined, undefined, WeaponType.Normal);
  return { magSize: s.magSize, fireIntervalMs: s.fireIntervalMs, magReloadMs: s.magReloadMs };
}

/** Engine weapon a sub-weapon fires through (virtual subs ride on Explose) */
export function subEngineWeapon(build: PlayerBuildState): WeaponType {
  return subCarrierWeapon(build.subWeapon);
}
