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

/**
 * Muzzle pattern, after Tank.exe's cannon (0x4933b9): weak guns fire from the center, powered guns
 * alternate left/right, and fully powered guns sway in a wave (center, right, center, left).
 * - `center`    always from the barrel axis
 * - `alternate` +-4px, left / right every shot (vanilla power Lv2)
 * - `wave`      0 / +8 / 0 / -8px (vanilla power Lv3)
 * - `spray`     0..+-8px wave with a matching small angle (Rapid Lv3 table)
 */
export type MuzzlePattern = 'center' | 'alternate' | 'wave' | 'spray';

/** One shell of a volley: perpendicular muzzle offset (px), angular spread (perpSpread), delay (ms) */
export interface ShellSpec {
  off: number;
  spread: number;
  delayMs: number;
}

/** Per-level numeric profile applied to main-cannon shells */
export interface MainGunProfile {
  /** Reload change vs MAIN_CANNON_RELOAD_MS; multiplies with relic / chassis reload modifiers */
  cooldownPct: number;
  /** Extra damage = extra pierce (shell life) */
  bulletLife: number;
  bulletSpeedPct: number;
  /** Shell flight time (= range) */
  rangePct: number;
  muzzle: MuzzlePattern;
  /** Shells per trigger pull; the first non-delayed shell is the engine's own shell */
  shells: readonly ShellSpec[];
  bounces: number;
  /** Shells keep going through brick & concrete (not iron) */
  wallPierce?: boolean;
}

export const MAIN_GUNS: readonly MainGunDef[] = [
  {
    id: 'standard',
    name: { en: 'Standard Cannon', zh: '标准主炮' },
    levels: [
      { en: 'Single shell from the barrel center.', zh: '炮管中央发射单发炮弹。' },
      { en: 'Shells alternate left / right, reload -25%.', zh: '炮弹左右交替发射，装填 -25%。' },
      { en: 'Wave-pattern fire, reload -50%, damage +1 (pierces).', zh: '波浪式发射，装填 -50%，伤害 +1（可贯穿）。' },
    ],
  },
  {
    id: 'twin',
    name: { en: 'Twin Cannon', zh: '双联主炮' },
    levels: [
      { en: '2 parallel shells, reload +20%.', zh: '同时发射 2 发平行炮弹，装填 +20%。' },
      { en: '2 parallel shells, reload -10%, range +15%.', zh: '同时发射 2 发平行炮弹，装填 -10%，射程 +15%。' },
      { en: '2 parallel shells, reload -25%, damage +1 (pierces).', zh: '同时发射 2 发平行炮弹，装填 -25%，伤害 +1（可贯穿）。' },
    ],
  },
  {
    id: 'scatter',
    name: { en: 'Scatter Cannon', zh: '霰弹主炮' },
    levels: [
      { en: '3-shell fan, range -55%, reload +30%.', zh: '扇形发射 3 发炮弹，射程 -55%，装填 +30%。' },
      { en: 'Wider 3-shell fan, range -45%, reload +15%.', zh: '更宽的 3 发扇形，射程 -45%，装填 +15%。' },
      { en: '5-shell wide fan, range -45%, reload +15%.', zh: '宽角扇形 5 发炮弹，射程 -45%，装填 +15%。' },
    ],
  },
  {
    id: 'gatling',
    name: { en: 'Gatling Cannon', zh: '转轮机炮' },
    levels: [
      { en: 'Alternating stream, reload -50%, range -30%, shell speed -15%.', zh: '左右交替连射，装填 -50%，射程 -30%，弹速 -15%。' },
      { en: 'Wave-pattern stream, reload -62%.', zh: '波浪式连射，装填 -62%。' },
      { en: 'Spraying wave stream, reload -75%, range -25%.', zh: '波浪扫射（带散布），装填 -75%，射程 -25%。' },
    ],
  },
  {
    id: 'ricochet',
    name: { en: 'Ricochet Cannon', zh: '跳弹主炮' },
    levels: [
      { en: 'Shells bounce off walls once.', zh: '炮弹撞墙后反弹 1 次。' },
      { en: 'Bounce once, damage +1, shell speed & range +25%, reload -15%.', zh: '反弹 1 次，伤害 +1，弹速与射程 +25%，装填 -15%。' },
      { en: 'Bounce twice, damage +1, alternating fire, range +50%, reload -25%.', zh: '反弹 2 次，伤害 +1，左右交替发射，射程 +50%，装填 -25%。' },
    ],
  },
  {
    id: 'tungsten',
    name: { en: 'Tungsten Cannon', zh: '钨芯主炮' },
    levels: [
      { en: 'Heavy slow shell: damage +2 (pierces), reload +35%.', zh: '沉重慢速炮弹：伤害 +2（可贯穿），装填 +35%。' },
      { en: 'Damage +3 (pierces), reload +25%.', zh: '伤害 +3（可贯穿），装填 +25%。' },
      { en: 'Damage +5 (breaks iron), reload +20%.', zh: '伤害 +5（可击碎铁墙），装填 +20%。' },
    ],
  },
  {
    id: 'railgun',
    name: { en: 'Railgun', zh: '磁轨炮' },
    levels: [
      { en: 'Shell speed +120%, range +60%, damage +1, reload +50%.', zh: '弹速 +120%，射程 +60%，伤害 +1，装填 +50%。' },
      { en: 'Shell speed +140%, range +80%, damage +2, reload +40%.', zh: '弹速 +140%，射程 +80%，伤害 +2，装填 +40%。' },
      { en: 'Damage +3, reload +25%, shells tunnel through brick & concrete (-1 damage per wall).', zh: '伤害 +3，装填 +25%，炮弹可击穿砖墙与混凝土继续飞行（每穿一墙伤害 -1）。' },
    ],
  },
];

const ONE: readonly ShellSpec[] = [{ off: 0, spread: 0, delayMs: 0 }];
const pair = (half: number, delayMs = 0): readonly ShellSpec[] => [
  { off: -half, spread: 0, delayMs: 0 },
  { off: half, spread: 0, delayMs },
];
const fan = (spreads: readonly number[]): readonly ShellSpec[] =>
  spreads.map((s) => ({ off: Math.sign(s) * 3, spread: s, delayMs: 0 }));

type Levels = readonly [MainGunProfile, MainGunProfile, MainGunProfile];
const P = (p: Partial<MainGunProfile>): MainGunProfile => ({
  cooldownPct: 0,
  bulletLife: 0,
  bulletSpeedPct: 0,
  rangePct: 0,
  muzzle: 'center',
  shells: ONE,
  bounces: 0,
  ...p,
});

const MAIN_PROFILES: Readonly<Record<MainGunId, Levels>> = {
  standard: [
    P({}),
    P({ cooldownPct: -25, muzzle: 'alternate' }),
    P({ cooldownPct: -50, bulletLife: 1, muzzle: 'wave' }),
  ],
  twin: [
    P({ cooldownPct: 20, shells: pair(5) }),
    P({ cooldownPct: -10, rangePct: 15, shells: pair(6) }),
    P({ cooldownPct: -25, bulletLife: 1, rangePct: 15, shells: pair(7) }),
  ],
  scatter: [
    P({ cooldownPct: 30, rangePct: -55, shells: fan([0, -7, 7]) }),
    P({ cooldownPct: 15, rangePct: -45, shells: fan([0, -11, 11]) }),
    P({ cooldownPct: 15, rangePct: -45, shells: fan([0, -6, 6, -12, 12]) }),
  ],
  gatling: [
    P({ cooldownPct: -50, rangePct: -30, bulletSpeedPct: -15, muzzle: 'alternate' }),
    P({ cooldownPct: -62, rangePct: -30, bulletSpeedPct: -15, muzzle: 'wave' }),
    P({ cooldownPct: -75, rangePct: -25, bulletSpeedPct: -15, muzzle: 'spray' }),
  ],
  ricochet: [
    P({ bounces: 1 }),
    P({ cooldownPct: -15, bulletLife: 1, bulletSpeedPct: 25, rangePct: 25, bounces: 1 }),
    P({ cooldownPct: -25, bulletLife: 1, bulletSpeedPct: 30, rangePct: 50, bounces: 2, muzzle: 'alternate' }),
  ],
  tungsten: [
    P({ cooldownPct: 35, bulletLife: 2, bulletSpeedPct: -25 }),
    P({ cooldownPct: 25, bulletLife: 3, bulletSpeedPct: -20 }),
    P({ cooldownPct: 20, bulletLife: 5, bulletSpeedPct: -15 }),
  ],
  railgun: [
    P({ cooldownPct: 50, bulletLife: 1, bulletSpeedPct: 120, rangePct: 60 }),
    P({ cooldownPct: 40, bulletLife: 2, bulletSpeedPct: 140, rangePct: 80 }),
    P({ cooldownPct: 25, bulletLife: 3, bulletSpeedPct: 160, rangePct: 100, wallPierce: true }),
  ],
};

/** Vanilla shot-offset tables (0x4d2d24 / 0x4d2d44) */
const WAVE_TABLE = [0, 1, 0, -1, 0, 1, 0, -1] as const;
const SPRAY_TABLE = [0, 1, 2, 1, 0, -1, -2, -1] as const;

/** Muzzle offset (px, perpendicular) and extra angular spread for the n-th main-cannon shot */
export function getMuzzleSway(pattern: MuzzlePattern, shotIndex: number): { off: number; spread: number } {
  const i = shotIndex & 7;
  switch (pattern) {
    case 'alternate':
      return { off: (i & 1) * 8 - 4, spread: 0 };
    case 'wave':
      return { off: WAVE_TABLE[i] * 8, spread: 0 };
    case 'spray':
      return { off: SPRAY_TABLE[i] * 4, spread: SPRAY_TABLE[i] };
    default:
      return { off: 0, spread: 0 };
  }
}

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
