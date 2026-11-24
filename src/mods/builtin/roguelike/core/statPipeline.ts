import { TILE_SIZE, WeaponType } from '../../../../data/constants';
import type { TankEntity } from '../../../../engine/entities';
import type { GameEngine } from '../../../../engine/gameEngine';
import { isWater } from '../../../../engine/tileMap';
import { getChassisDef } from '../content/chassis';
import { getRelicDef } from '../content/relics';
import { getWeaponModDef } from '../content/weaponMods';
import { hasRelic } from '../state';
import type { PlayerBuildState, RunState, StatModifiers } from '../types';

export interface EffectiveBuildStats {
  maxSpeedMult: number;
  accelMult: number;
  fireCooldownMult: number;
  critChancePct: number;
  critDamageMult: number;
  dodgeChancePct: number;
  bulletLifeBonus: number;
  bulletSpeedMult: number;
  maxSlotsBonus: number;
  goldMult: number;
  ammoRegenPerKill: number;
  damageFlat: number;
  damageMult: number;
  magnetRadiusPx: number;
}

function accumulate(acc: Required<StatModifiers>, m: StatModifiers | undefined, stacks = 1): void {
  if (!m) return;
  if (m.maxSpeedPct) acc.maxSpeedPct += m.maxSpeedPct * stacks;
  if (m.accelPct) acc.accelPct += m.accelPct * stacks;
  if (m.fireCooldownPct) acc.fireCooldownPct += m.fireCooldownPct * stacks;
  if (m.maxArmorFlat) acc.maxArmorFlat += m.maxArmorFlat * stacks;
  if (m.maxShieldFlat) acc.maxShieldFlat += m.maxShieldFlat * stacks;
  if (m.critChancePct) acc.critChancePct += m.critChancePct * stacks;
  if (m.critDamagePct) acc.critDamagePct += m.critDamagePct * stacks;
  if (m.dodgeChancePct) acc.dodgeChancePct += m.dodgeChancePct * stacks;
  if (m.bulletLifeFlat) acc.bulletLifeFlat += m.bulletLifeFlat * stacks;
  if (m.bulletSpeedPct) acc.bulletSpeedPct += m.bulletSpeedPct * stacks;
  if (m.maxSlotsFlat) acc.maxSlotsFlat += m.maxSlotsFlat * stacks;
  if (m.goldMultPct) acc.goldMultPct += m.goldMultPct * stacks;
  if (m.ammoRegenFlat) acc.ammoRegenFlat += m.ammoRegenFlat * stacks;
  if (m.damageFlat) acc.damageFlat += m.damageFlat * stacks;
  if (m.damageMultPct) acc.damageMultPct += m.damageMultPct * stacks;
  if (m.magnetRadiusFlat) acc.magnetRadiusFlat += m.magnetRadiusFlat * stacks;
}

export function computeEffectiveBuildStats(
  run: RunState,
  build: PlayerBuildState,
  engine?: GameEngine,
  tank?: TankEntity,
  weaponForFire?: WeaponType
): EffectiveBuildStats {
  const acc: Required<StatModifiers> = {
    maxSpeedPct: 0,
    accelPct: 0,
    fireCooldownPct: 0,
    maxArmorFlat: 0,
    maxShieldFlat: 0,
    critChancePct: 5, // 5% base crit
    critDamagePct: 100, // +100% -> 2.0x crit multiplier
    dodgeChancePct: 0,
    bulletLifeFlat: 0,
    bulletSpeedPct: 0,
    maxSlotsFlat: 0,
    goldMultPct: 0,
    ammoRegenFlat: 1, // Base +1 special ammo per kill
    damageFlat: 0,
    damageMultPct: 0,
    magnetRadiusFlat: 96,
  };

  const chassis = getChassisDef(build.chassisId);
  acc.maxSpeedPct += chassis.speedBonusPct;
  acc.fireCooldownPct += chassis.fireCooldownPct;

  // Chassis passives
  if (build.chassisId === 'bastion') {
    acc.critChancePct += 10;
  }
  if (build.chassisId === 'vanguard' && engine) {
    const profile = engine.players[build.playerNum - 1];
    const comboTiers = Math.min(5, Math.floor((profile?.combos ?? 0) / 3));
    acc.fireCooldownPct -= comboTiers * 10;
  }

  // Relics
  for (const [relicId, stacks] of Object.entries(build.relics)) {
    if (stacks <= 0) continue;
    const def = getRelicDef(relicId);
    if (!def) continue;
    accumulate(acc, def.modifiers, stacks);
  }

  // Installed Weapon Mods
  for (const mod of build.normalMods) {
    const def = getWeaponModDef(mod.id);
    if (!def) continue;
    if (weaponForFire === undefined || weaponForFire === WeaponType.Normal) {
      accumulate(acc, mod.upgraded ? def.modifiersLv2 : def.modifiersLv1, 1);
    }
  }
  for (const mod of build.specialMods) {
    const def = getWeaponModDef(mod.id);
    if (!def) continue;
    const appliesToWeapon =
      weaponForFire === undefined ||
      (weaponForFire !== WeaponType.Normal &&
        (!def.weaponFilter || def.weaponFilter.includes(weaponForFire)));
    if (appliesToWeapon) {
      accumulate(acc, mod.upgraded ? def.modifiersLv2 : def.modifiersLv1, 1);
    }
  }

  // Dynamic conditional passives & relics
  if (build.overdrivePct >= 100) {
    acc.fireCooldownPct -= 25;
    acc.critChancePct += 15;
  }

  if (hasRelic(build, 'gilded_barrels')) {
    const goldStacks = Math.min(20, Math.floor(run.gold / 100));
    acc.damageMultPct += goldStacks * 4;
  }

  if (engine && tank) {
    // Pyromancer standing on fire -> +25% speed
    if (build.chassisId === 'pyromancer') {
      const tx = Math.floor((tank.x + 16) / TILE_SIZE);
      const ty = Math.floor((tank.y + 16) / TILE_SIZE);
      const onFire = engine.fires.some(
        (f) => !f.dead && Math.abs(f.tileX - tx) <= 1 && Math.abs(f.tileY - ty) <= 1
      );
      if (onFire) {
        acc.maxSpeedPct += 25;
      }
    }

    // Amphibian on water -> -30% cooldown, +1 bullet life
    if (build.chassisId === 'amphibian') {
      const tx = Math.floor((tank.x + 16) / TILE_SIZE);
      const ty = Math.floor((tank.y + 16) / TILE_SIZE);
      if (isWater(engine.map.get0(tx, ty))) {
        acc.fireCooldownPct -= 30;
        acc.bulletLifeFlat += 1;
      }
    }

    // Fortress Symbiosis near Flag -> -25% cooldown
    if (hasRelic(build, 'fortress_symbiosis') && !run.battleNoFlag && engine.flag.alive) {
      const dist = Math.hypot(tank.x - engine.flag.x, tank.y - engine.flag.y);
      if (dist <= 96) {
        acc.fireCooldownPct -= 25;
      }
    }

    // Glacier Drift Gyro on ice -> +35% crit chance
    if (hasRelic(build, 'cryo_drift_gyro')) {
      const tx = Math.floor((tank.x + 16) / TILE_SIZE);
      const ty = Math.floor((tank.y + 16) / TILE_SIZE);
      const t0 = engine.map.get0(tx, ty);
      if (t0 >= 0 && t0 <= 3) {
        acc.critChancePct += 35;
      }
    }
  }

  return {
    maxSpeedMult: Math.max(0.5, 1 + acc.maxSpeedPct / 100),
    accelMult: Math.max(0.5, 1 + acc.accelPct / 100),
    fireCooldownMult: Math.max(0.28, 1 + acc.fireCooldownPct / 100),
    critChancePct: Math.max(0, Math.min(100, acc.critChancePct)),
    critDamageMult: Math.max(1.5, 1 + acc.critDamagePct / 100),
    dodgeChancePct: Math.max(0, Math.min(60, acc.dodgeChancePct)),
    bulletLifeBonus: acc.bulletLifeFlat,
    bulletSpeedMult: Math.max(0.6, 1 + acc.bulletSpeedPct / 100),
    maxSlotsBonus: acc.maxSlotsFlat,
    goldMult: Math.max(0.5, 1 + acc.goldMultPct / 100),
    ammoRegenPerKill: Math.max(0, acc.ammoRegenFlat),
    damageFlat: acc.damageFlat,
    damageMult: Math.max(0.5, 1 + acc.damageMultPct / 100),
    magnetRadiusPx: acc.magnetRadiusFlat,
  };
}
