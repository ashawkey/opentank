import { WeaponType } from '../../../../data/constants';
import type { LocalizedText } from '../../../modHost';
import type { MainGunId } from '../types';

export const MAX_WEAPON_LEVEL = 3;

/**
 * Base main-cannon reload in real milliseconds (vanilla Tank.exe player cannon is ~420ms).
 * Deliberately slow so reload upgrades/relics are felt; Standard Lv3 (-50%) brings it back to
 * near-seamless continuous fire.
 */
export const MAIN_CANNON_RELOAD_MS = 800;

/** Engine fireCooldownMs drains 60 per 25Hz control tick (40ms) = 1.5 units per real ms */
export function reloadMsToCooldown(ms: number): number {
  return Math.max(50, Math.round(ms * 1.5));
}

export interface MainGunDef {
  id: MainGunId;
  name: LocalizedText;
  /** One line per level (index 0 = Lv1) */
  levels: readonly [LocalizedText, LocalizedText, LocalizedText];
}

/** Per-level numeric profile applied to main-cannon shells */
export interface MainGunProfile {
  /** Reload change vs MAIN_CANNON_RELOAD_MS; multiplies with relic / chassis reload modifiers */
  cooldownPct: number;
  bulletLife: number;
  bulletSpeedPct: number;
  /** Extra parallel shells (twin) */
  shells: 1 | 2 | 3;
  bounces: number;
}

export const MAIN_GUNS: readonly MainGunDef[] = [
  {
    id: 'standard',
    name: { en: 'Standard Cannon', zh: '标准主炮' },
    levels: [
      { en: 'Balanced single shell.', zh: '均衡的单发炮弹。' },
      { en: 'Cooldown -25%.', zh: '装填冷却 -25%。' },
      { en: 'Cooldown -50%, damage +1 (pierces).', zh: '装填冷却 -50%，伤害 +1（可贯穿）。' },
    ],
  },
  {
    id: 'twin',
    name: { en: 'Twin Cannon', zh: '双联主炮' },
    levels: [
      { en: '2 parallel shells, cooldown +15%.', zh: '同时发射 2 发平行炮弹，冷却 +15%。' },
      { en: '2 parallel shells.', zh: '同时发射 2 发平行炮弹。' },
      { en: '3 shells in a fan, cooldown -10%.', zh: '扇形发射 3 发炮弹，冷却 -10%。' },
    ],
  },
  {
    id: 'ricochet',
    name: { en: 'Ricochet Cannon', zh: '跳弹主炮' },
    levels: [
      { en: 'Shells bounce off walls once.', zh: '炮弹撞墙后反弹 1 次。' },
      { en: 'Bounce once, shell speed +30%, cooldown -15%.', zh: '反弹 1 次，弹速 +30%，冷却 -15%。' },
      { en: 'Bounce twice, shell speed +30%, cooldown -25%.', zh: '反弹 2 次，弹速 +30%，冷却 -25%。' },
    ],
  },
  {
    id: 'tungsten',
    name: { en: 'Tungsten Cannon', zh: '钨芯主炮' },
    levels: [
      { en: 'Damage +2 (pierces), cooldown +25%.', zh: '伤害 +2（可贯穿），冷却 +25%。' },
      { en: 'Damage +3 (pierces), cooldown +15%.', zh: '伤害 +3（可贯穿），冷却 +15%。' },
      { en: 'Damage +5 (breaks iron), cooldown +10%.', zh: '伤害 +5（可击碎铁墙），冷却 +10%。' },
    ],
  },
];

const MAIN_PROFILES: Readonly<Record<MainGunId, readonly [MainGunProfile, MainGunProfile, MainGunProfile]>> = {
  standard: [
    { cooldownPct: 0, bulletLife: 0, bulletSpeedPct: 0, shells: 1, bounces: 0 },
    { cooldownPct: -25, bulletLife: 0, bulletSpeedPct: 0, shells: 1, bounces: 0 },
    { cooldownPct: -50, bulletLife: 1, bulletSpeedPct: 0, shells: 1, bounces: 0 },
  ],
  twin: [
    { cooldownPct: 15, bulletLife: 0, bulletSpeedPct: 0, shells: 2, bounces: 0 },
    { cooldownPct: 0, bulletLife: 0, bulletSpeedPct: 0, shells: 2, bounces: 0 },
    { cooldownPct: -10, bulletLife: 0, bulletSpeedPct: 0, shells: 3, bounces: 0 },
  ],
  ricochet: [
    { cooldownPct: 0, bulletLife: 0, bulletSpeedPct: 0, shells: 1, bounces: 1 },
    { cooldownPct: -15, bulletLife: 0, bulletSpeedPct: 30, shells: 1, bounces: 1 },
    { cooldownPct: -25, bulletLife: 0, bulletSpeedPct: 30, shells: 1, bounces: 2 },
  ],
  tungsten: [
    { cooldownPct: 25, bulletLife: 2, bulletSpeedPct: 0, shells: 1, bounces: 0 },
    { cooldownPct: 15, bulletLife: 3, bulletSpeedPct: 0, shells: 1, bounces: 0 },
    { cooldownPct: 10, bulletLife: 5, bulletSpeedPct: 0, shells: 1, bounces: 0 },
  ],
};

export const MAIN_GUN_MAP: Readonly<Record<MainGunId, MainGunDef>> = Object.fromEntries(
  MAIN_GUNS.map((g) => [g.id, g])
) as Record<MainGunId, MainGunDef>;

export function getMainGunDef(id: MainGunId): MainGunDef {
  return MAIN_GUN_MAP[id] ?? MAIN_GUNS[0];
}

export function getMainGunProfile(id: MainGunId, level: number): MainGunProfile {
  const table = MAIN_PROFILES[id] ?? MAIN_PROFILES.standard;
  return table[Math.max(1, Math.min(MAX_WEAPON_LEVEL, level)) - 1];
}

export const SUB_WEAPONS: readonly WeaponType[] = [
  WeaponType.Rapid,
  WeaponType.Fire,
  WeaponType.Armor,
  WeaponType.Explose,
  WeaponType.Mine,
];

/** Sub-weapon level text. Level also maps 1:1 to vanilla powerLvl (Lv1 -> 1 ... Lv3 -> 3). */
export const SUB_WEAPON_LEVELS: Readonly<Record<number, readonly [LocalizedText, LocalizedText, LocalizedText]>> = {
  [WeaponType.Rapid]: [
    { en: 'Fast tracer stream.', zh: '高速曳光弹连射。' },
    { en: 'Staggered double stream.', zh: '交错双列弹幕。' },
    { en: '+2 angled tracers per shot.', zh: '每次额外射出 2 发斜向曳光弹。' },
  ],
  [WeaponType.Fire]: [
    { en: 'Ignites a patch of fire.', zh: '落点点燃一片火焰。' },
    { en: 'Hotter, longer-lasting fire.', zh: '火焰更猛烈、持续更久。' },
    { en: 'Impacts also explode.', zh: '命中时额外引发爆炸。' },
  ],
  [WeaponType.Armor]: [
    { en: 'Heavy piercing shell.', zh: '重型贯穿炮弹。' },
    { en: 'Damage +2, shell speed +60%.', zh: '伤害 +2，弹速 +60%。' },
    { en: 'Damage +4, impacts leave a shockwave.', zh: '伤害 +4，命中处留下冲击波。' },
  ],
  [WeaponType.Explose]: [
    { en: 'Small blast on impact.', zh: '命中时小范围爆炸。' },
    { en: 'Bigger blast radius.', zh: '爆炸范围扩大。' },
    { en: 'Second blast 0.35s later.', zh: '0.35 秒后再爆炸一次。' },
  ],
  [WeaponType.Mine]: [
    { en: 'Places a proximity mine.', zh: '布设一枚感应地雷。' },
    { en: 'Mines launch tanks airborne.', zh: '地雷会把坦克炸飞。' },
    { en: 'Detonations leave a fire ring.', zh: '引爆处生成一圈火焰。' },
  ],
};

export function getSubWeaponLevelText(weapon: WeaponType, level: number): LocalizedText {
  const table = SUB_WEAPON_LEVELS[weapon] ?? SUB_WEAPON_LEVELS[WeaponType.Rapid];
  return table[Math.max(1, Math.min(MAX_WEAPON_LEVEL, level)) - 1];
}

/** Max carried special ammo = 3x the weapon's vanilla ammo base */
export function getMaxSpecialAmmo(ammoBase: number): number {
  return ammoBase * 3;
}
