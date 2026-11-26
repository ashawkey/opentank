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
  goldMult: number;
  ammoRegenPerKill: number;
  magnetRadiusPx: number;
}

const BASE_MAGNET_RADIUS_PX = 96;
export const MAX_SPEED_MULT = 2;

function accumulate(acc: Required<StatModifiers>, m: StatModifiers | undefined): void {
  if (!m) return;
  for (const key of Object.keys(m) as (keyof StatModifiers)[]) {
    acc[key] += m[key] ?? 0;
  }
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
    maxHullFlat: 0,
    maxShieldFlat: 0,
    bulletLifeFlat: 0,
    bulletSpeedPct: 0,
    goldMultPct: 0,
    ammoRegenFlat: 1, // Base +1 sub-weapon ammo per kill
    magnetRadiusFlat: 0,
  };

  for (const relicId of Object.keys(build.relics)) {
    accumulate(acc, getRelicDef(relicId)?.modifiers);
  }

  // Main-gun level reload multiplies with relic / chassis reload (additive among themselves),
  // so reload relics stay meaningful on top of Standard Lv3
  let gunCooldownMult = 1;
  if (weaponForFire === WeaponType.Normal) {
    const p = getMainGunProfile(build.mainGun, build.mainLevel);
    gunCooldownMult = 1 + p.cooldownPct / 100;
    acc.bulletLifeFlat += p.bulletLife;
    acc.bulletSpeedPct += p.bulletSpeedPct;
  } else if (weaponForFire === WeaponType.Armor && build.subLevel >= 2) {
    // (+2 damage per level comes from vanilla AP life = 8 + powerLvl * 2)
    acc.bulletSpeedPct += 60;
  }

  if (build.chassisId === 'vanguard' && engine) {
    const combos = engine.players[build.playerNum - 1]?.combos ?? 0;
    if (combos >= 3) acc.fireCooldownPct -= 20;
  }

  if (build.chassisId === 'amphibian' && engine && tank) {
    const tx = Math.floor((tank.x + 16) / TILE_SIZE);
    const ty = Math.floor((tank.y + 16) / TILE_SIZE);
    if (isWater(engine.map.get0(tx, ty))) acc.fireCooldownPct -= 30;
  }

  // Situational move-speed relics
  if (build.relics['adrenaline_injector'] && (build.speedBurstMs ?? 0) > 0) acc.maxSpeedPct += 40;
  if (build.relics['gyro_stabilizer'] && tank && tank.fireCooldownMs > 0) acc.maxSpeedPct += 30;

  return {
    // Capped at 2x so very fast builds stay controllable on the 16px grid
    maxSpeedMult: Math.max(0.5, Math.min(MAX_SPEED_MULT, 1 + acc.maxSpeedPct / 100)),
    fireCooldownMult: gunCooldownMult * Math.max(0.4, 1 + acc.fireCooldownPct / 100),
    bulletLifeBonus: acc.bulletLifeFlat,
    bulletSpeedMult: Math.max(0.6, 1 + acc.bulletSpeedPct / 100),
    goldMult: Math.max(0.5, 1 + acc.goldMultPct / 100),
    ammoRegenPerKill: Math.max(0, acc.ammoRegenFlat),
    magnetRadiusPx: BASE_MAGNET_RADIUS_PX + acc.magnetRadiusFlat,
  };
}

/** Permanent move-speed change in % from chassis + relics, after the cap (excludes situational bursts) */
export function getMoveSpeedPct(run: RunState, build: PlayerBuildState): number {
  return Math.round((computeEffectiveBuildStats(run, build).maxSpeedMult - 1) * 100);
}

/** Main-cannon reload in ms from gun level + relics (excludes situational chassis bonuses) */
export function getMainReloadMs(run: RunState, build: PlayerBuildState): number {
  return MAIN_CANNON_RELOAD_MS * computeEffectiveBuildStats(run, build, undefined, undefined, WeaponType.Normal).fireCooldownMult;
}
