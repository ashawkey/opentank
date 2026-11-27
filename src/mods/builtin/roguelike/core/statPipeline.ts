import { TILE_SIZE, WeaponType } from '../../../../data/constants';
import type { TankEntity } from '../../../../engine/entities';
import type { GameEngine } from '../../../../engine/gameEngine';
import { isWater } from '../../../../engine/tileMap';
import { getChassisDef } from '../content/chassis';
import { getRelicDef } from '../content/relics';
import { MAIN_CANNON_RELOAD_MS, getMainGunProfile } from '../content/weapons';
import type { PlayerBuildState, RunState, StatModifiers } from '../types';

/**
 * Integer-first build stats. There are no crits, dodge, or % damage multipliers:
 * shell damage IS bullet life in this engine (dmg = min(target armor, life)).
 */
export interface EffectiveBuildStats {
  maxSpeedMult: number;
  fireCooldownMult: number;
  bulletLifeBonus: number;
  bulletSpeedMult: number;
  /** Main cannon only: flight distance multiplier, independent of shell speed */
  rangeMult: number;
  goldMult: number;
  ammoRegenPerKill: number;
  magnetRadiusPx: number;
}

const BASE_MAGNET_RADIUS_PX = 96;
/** 3x Normal shell speed = 14px per 50Hz tick, still below the 16px tile so shells never skip walls */
const MAX_BULLET_SPEED_MULT = 3;
export const MAX_SPEED_MULT = 2;

function accumulate(acc: Required<StatModifiers>, m: StatModifiers | undefined, stacks: number): void {
  if (!m) return;
  for (const key of Object.keys(m) as (keyof StatModifiers)[]) {
    if (key === 'reloadScalePct') continue; // multiplicative, applied separately
    acc[key] += (m[key] ?? 0) * stacks;
  }
}

/** Final reload floor (x of base) so stacked Boss / Cursed reload never makes fire rate degenerate */
const MIN_RELOAD_MULT = 0.18;
/** Combo Feeder: -5% reload per combo step, up to -25% */
const COMBO_FEEDER_PCT_PER_COMBO = 5;
const COMBO_FEEDER_MAX_PCT = 25;
/** Tempest chassis: -5% main reload per consecutive shot, up to -30% */
export const TEMPEST_PCT_PER_SHOT = 5;
export const TEMPEST_MAX_PCT = 30;
/** Scavenger chassis: Gold +25% */
export const SCAVENGER_GOLD_PCT = 25;
/** Minefield Dividend: +10% Gold per own mine on the field, up to +50% */
const MINE_DIVIDEND_PCT = 10;
const MINE_DIVIDEND_MAX_PCT = 50;
/** Tandem Link: partner within this many px */
export const TANDEM_LINK_RANGE_PX = 6 * TILE_SIZE;

/** True if a live fire burns on or next to the 32px tank whose top-left is (x, y) */
export function isNearFire(engine: GameEngine, x: number, y: number): boolean {
  const tx = Math.floor((x + 16) / TILE_SIZE);
  const ty = Math.floor((y + 16) / TILE_SIZE);
  return engine.fires.some((f) => !f.dead && Math.abs(f.tileX - tx) <= 2 && Math.abs(f.tileY - ty) <= 2);
}

/**
 * @param weaponForFire when provided, includes the main-gun profile for Normal shells
 * (cooldown / damage / speed) so it only affects the main cannon.
 */
export function computeEffectiveBuildStats(
  run: RunState,
  build: PlayerBuildState,
  engine?: GameEngine,
  tank?: TankEntity,
  weaponForFire?: WeaponType
): EffectiveBuildStats {
  void run;
  const acc: Required<StatModifiers> = {
    maxSpeedPct: getChassisDef(build.chassisId).speedBonusPct,
    fireCooldownPct: 0,
    reloadScalePct: 0,
    maxHullFlat: 0,
    maxShieldFlat: 0,
    bulletLifeFlat: 0,
    bulletSpeedPct: 0,
    rangePct: 0,
    goldMultPct: 0,
    ammoRegenFlat: 1, // Base +1 sub-weapon ammo per kill
    magnetRadiusFlat: 0,
  };

  // Boss / Cursed reload is its own multiplicative layer (x per stack), so it stays strong on any gun
  let reloadScale = 1;
  for (const [relicId, stacks] of Object.entries(build.relics)) {
    const def = getRelicDef(relicId);
    if (def?.mainOnly && weaponForFire !== WeaponType.Normal) continue;
    if (def?.requiresGun && def.requiresGun !== build.mainGun) continue;
    accumulate(acc, def?.modifiers, stacks);
    if (def?.modifiers?.reloadScalePct) reloadScale *= Math.pow(1 + def.modifiers.reloadScalePct / 100, stacks);
  }

  // Main-gun level reload multiplies with relic / chassis reload (additive among themselves),
  // so reload relics stay meaningful on top of Standard Lv3
  let gunCooldownMult = 1;
  if (weaponForFire === WeaponType.Normal) {
    const p = getMainGunProfile(build.mainGun, build.mainLevel);
    gunCooldownMult = 1 + p.cooldownPct / 100;
    acc.bulletLifeFlat += p.bulletLife;
    acc.bulletSpeedPct += p.bulletSpeedPct;
    acc.rangePct += p.rangePct;
    if (build.chassisId === 'tempest') {
      acc.fireCooldownPct -= Math.min(TEMPEST_MAX_PCT, (build.spinUpShots ?? 0) * TEMPEST_PCT_PER_SHOT);
    }
  } else if (weaponForFire !== undefined && build.relics['hot_loaded_rounds']) {
    acc.bulletLifeFlat += 1;
  }
  if (weaponForFire === WeaponType.Armor && build.subLevel >= 2) {
    // (+2 damage per level comes from vanilla AP life = 8 + powerLvl * 2)
    acc.bulletSpeedPct += 60;
  }

  if (build.chassisId === 'vanguard' && engine) {
    const combos = engine.players[build.playerNum - 1]?.combos ?? 0;
    if (combos >= 3) acc.fireCooldownPct -= 20;
  }

  if (build.relics['combo_feeder'] && engine) {
    const combos = engine.players[build.playerNum - 1]?.combos ?? 0;
    acc.fireCooldownPct -= Math.min(COMBO_FEEDER_MAX_PCT, combos * COMBO_FEEDER_PCT_PER_COMBO);
  }

  if (build.chassisId === 'amphibian' && engine && tank) {
    const tx = Math.floor((tank.x + 16) / TILE_SIZE);
    const ty = Math.floor((tank.y + 16) / TILE_SIZE);
    if (isWater(engine.map.get0(tx, ty))) acc.fireCooldownPct -= 30;
  }

  if (build.chassisId === 'scavenger') acc.goldMultPct += SCAVENGER_GOLD_PCT;

  // Situational reload relics
  if (build.relics['run_and_gun'] && tank && tank.speed > 0) acc.fireCooldownPct -= 15 * build.relics['run_and_gun'];
  if (build.relics['tandem_link'] && engine && tank) {
    const partner = engine.tanks.find((t) => t.isPlayer && !t.dead && t.id !== tank.id);
    if (partner && Math.hypot(partner.x - tank.x, partner.y - tank.y) <= TANDEM_LINK_RANGE_PX) acc.fireCooldownPct -= 20;
  }

  if (build.relics['minefield_dividend'] && engine) {
    const mines = engine.mines.filter((m) => !m.dead && m.team === build.playerNum).length;
    acc.goldMultPct += Math.min(MINE_DIVIDEND_MAX_PCT, mines * MINE_DIVIDEND_PCT);
  }

  // Situational move-speed / fire-zone relics (Nitro Canister shares the Adrenaline burst timer)
  if ((build.relics['adrenaline_injector'] || build.relics['nitro_canister']) && (build.speedBurstMs ?? 0) > 0) acc.maxSpeedPct += 40;
  if (build.relics['gyro_stabilizer'] && tank && tank.fireCooldownMs > 0) acc.maxSpeedPct += 30;
  if (build.relics['ember_tracks'] && engine && tank && isNearFire(engine, tank.x, tank.y)) {
    acc.maxSpeedPct += 30;
    acc.fireCooldownPct -= 15;
  }

  return {
    // Capped at 2x so very fast builds stay controllable on the 16px grid
    maxSpeedMult: Math.max(0.5, Math.min(MAX_SPEED_MULT, 1 + acc.maxSpeedPct / 100)),
    fireCooldownMult: Math.max(MIN_RELOAD_MULT, gunCooldownMult * Math.max(0.5, 1 + acc.fireCooldownPct / 100) * reloadScale),
    bulletLifeBonus: acc.bulletLifeFlat,
    bulletSpeedMult: Math.max(0.6, Math.min(MAX_BULLET_SPEED_MULT, 1 + acc.bulletSpeedPct / 100)),
    rangeMult: Math.max(0.3, 1 + acc.rangePct / 100),
    goldMult: Math.max(0.5, 1 + acc.goldMultPct / 100),
    ammoRegenPerKill: Math.max(0, acc.ammoRegenFlat),
    magnetRadiusPx: BASE_MAGNET_RADIUS_PX + acc.magnetRadiusFlat,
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

/** Main-cannon reload in ms from gun level + relics (excludes situational chassis bonuses) */
export function getMainReloadMs(run: RunState, build: PlayerBuildState): number {
  return MAIN_CANNON_RELOAD_MS * computeEffectiveBuildStats(run, build, undefined, undefined, WeaponType.Normal).fireCooldownMult;
}
