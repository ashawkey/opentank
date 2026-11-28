import { WEAPONS, WeaponType } from '../../../../data/constants';
import type { LocalizedText } from '../../../modHost';
import type { MainGunId, SubWeaponId } from '../types';

export const MAX_WEAPON_LEVEL = 3;

const WEAPON_AMMO_BASE: readonly number[] = WEAPONS.map((w) => w.ammoBase);

/**
 * Main cannons use magazines: `mag` rounds fired `intervalMs` apart, then a `reloadMs` magazine reload
 * (Enter the Gungeon style). Fire interval and reload time are separate stats so relics can target either.
 */
export const MAIN_CANNON_RELOAD_MS = 800;
/** Hard floors / caps of the three magazine stats */
export const MIN_FIRE_INTERVAL_MS = 70;
export const MIN_MAG_RELOAD_PCT = 35;
export const MAX_MAG_SIZE_MULT = 2.5;
/** Tactical top-off: after this long without firing, the magazine refills one round at a time */
export const TOP_OFF_IDLE_MS = 800;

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
  /** Rounds per magazine */
  mag: number;
  /** ms between shots inside a magazine (single-round guns ignore it) */
  intervalMs: number;
  /** ms to reload an empty magazine */
  reloadMs: number;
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
      { en: '8-round magazine, single shell from the barrel center.', zh: '8 发弹匣，炮管中央发射单发炮弹。' },
      { en: '10-round magazine, shells alternate left / right, faster cycling.', zh: '10 发弹匣，炮弹左右交替发射，射击更快。' },
      { en: '12-round magazine, wave-pattern fire, damage +1 (pierces).', zh: '12 发弹匣，波浪式发射，伤害 +1（可贯穿）。' },
    ],
  },
  {
    id: 'twin',
    name: { en: 'Twin Cannon', zh: '双联主炮' },
    levels: [
      { en: '2 parallel shells, 6-round magazine, long reload.', zh: '同时发射 2 发平行炮弹，6 发弹匣，换弹较慢。' },
      { en: '2 parallel shells, faster reload, range +15%.', zh: '同时发射 2 发平行炮弹，换弹加快，射程 +15%。' },
      { en: '2 parallel shells, 8-round magazine, damage +1 (pierces).', zh: '同时发射 2 发平行炮弹，8 发弹匣，伤害 +1（可贯穿）。' },
    ],
  },
  {
    id: 'scatter',
    name: { en: 'Scatter Cannon', zh: '霰弹主炮' },
    levels: [
      { en: '3-shell fan, 5-round magazine, range -55%.', zh: '扇形发射 3 发炮弹，5 发弹匣，射程 -55%。' },
      { en: 'Wider 3-shell fan, faster reload, range -45%.', zh: '更宽的 3 发扇形，换弹加快，射程 -45%。' },
      { en: '5-shell wide fan, 6-round magazine, range -45%.', zh: '宽角扇形 5 发炮弹，6 发弹匣，射程 -45%。' },
    ],
  },
  {
    id: 'gatling',
    name: { en: 'Gatling Cannon', zh: '转轮机炮' },
    levels: [
      { en: '20-round belt, very fast fire, long reload, range -30%.', zh: '20 发弹链，极快射速但换弹很慢，射程 -30%。' },
      { en: '30-round belt, wave-pattern stream.', zh: '30 发弹链，波浪式连射。' },
      { en: '40-round belt, spraying wave stream, range -25%.', zh: '40 发弹链，波浪扫射（带散布），射程 -25%。' },
    ],
  },
  {
    id: 'ricochet',
    name: { en: 'Ricochet Cannon', zh: '跳弹主炮' },
    levels: [
      { en: 'Shells bounce off walls once, 6-round magazine.', zh: '炮弹撞墙后反弹 1 次，6 发弹匣。' },
      { en: 'Bounce once, damage +1, shell speed & range +25%, faster reload.', zh: '反弹 1 次，伤害 +1，弹速与射程 +25%，换弹加快。' },
      { en: 'Bounce twice, damage +1, alternating fire, range +50%, 8-round magazine.', zh: '反弹 2 次，伤害 +1，左右交替发射，射程 +50%，8 发弹匣。' },
    ],
  },
  {
    id: 'tungsten',
    name: { en: 'Tungsten Cannon', zh: '钨芯主炮' },
    levels: [
      { en: 'Single heavy slow shell: damage +2 (pierces), 1.1s reload.', zh: '单发沉重慢速炮弹：伤害 +2（可贯穿），换弹 1.1 秒。' },
      { en: 'Damage +3 (pierces), 1.0s reload.', zh: '伤害 +3（可贯穿），换弹 1.0 秒。' },
      { en: 'Damage +5 (breaks iron), 2-round magazine.', zh: '伤害 +5（可击碎铁墙），2 发弹匣。' },
    ],
  },
  {
    id: 'railgun',
    name: { en: 'Railgun', zh: '磁轨炮' },
    levels: [
      { en: 'Single shell: speed +120%, range +60%, damage +1, 1.2s reload.', zh: '单发：弹速 +120%，射程 +60%，伤害 +1，换弹 1.2 秒。' },
      { en: 'Shell speed +140%, range +80%, damage +2.', zh: '弹速 +140%，射程 +80%，伤害 +2。' },
      { en: 'Damage +3, 2-round magazine, shells tunnel through brick & concrete (-1 damage per wall).', zh: '伤害 +3，2 发弹匣，炮弹可击穿砖墙与混凝土继续飞行（每穿一墙伤害 -1）。' },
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
  mag: 8,
  intervalMs: 350,
  reloadMs: 1800,
  bulletLife: 0,
  bulletSpeedPct: 0,
  rangePct: 0,
  muzzle: 'center',
  shells: ONE,
  bounces: 0,
  ...p,
});

const MAIN_PROFILES: Readonly<Record<MainGunId, Levels>> = {
  // Standard Lv1 ~ the vanilla power-0 cannon (125 x (6 - speedLvl 1) = 625 units = ~420ms per shot):
  // 8 rounds 400ms apart, then a 1.8s reload
  standard: [
    P({ mag: 8, intervalMs: 400, reloadMs: 1800 }),
    P({ mag: 10, intervalMs: 360, reloadMs: 1700, muzzle: 'alternate' }),
    P({ mag: 12, intervalMs: 320, reloadMs: 1500, bulletLife: 1, muzzle: 'wave' }),
  ],
  twin: [
    P({ mag: 6, intervalMs: 460, reloadMs: 2100, shells: pair(5) }),
    P({ mag: 6, intervalMs: 420, reloadMs: 1800, rangePct: 15, shells: pair(6) }),
    P({ mag: 8, intervalMs: 400, reloadMs: 1900, bulletLife: 1, rangePct: 15, shells: pair(7) }),
  ],
  scatter: [
    P({ mag: 5, intervalMs: 500, reloadMs: 2000, rangePct: -55, shells: fan([0, -7, 7]) }),
    P({ mag: 5, intervalMs: 460, reloadMs: 1700, rangePct: -45, shells: fan([0, -11, 11]) }),
    P({ mag: 6, intervalMs: 460, reloadMs: 2100, rangePct: -45, shells: fan([0, -6, 6, -12, 12]) }),
  ],
  gatling: [
    P({ mag: 20, intervalMs: 160, reloadMs: 2800, rangePct: -30, bulletSpeedPct: -15, muzzle: 'alternate' }),
    P({ mag: 30, intervalMs: 130, reloadMs: 2800, rangePct: -30, bulletSpeedPct: -15, muzzle: 'wave' }),
    P({ mag: 40, intervalMs: 110, reloadMs: 2800, rangePct: -25, bulletSpeedPct: -15, muzzle: 'spray' }),
  ],
  ricochet: [
    P({ mag: 6, intervalMs: 420, reloadMs: 1900, bounces: 1 }),
    P({ mag: 6, intervalMs: 390, reloadMs: 1600, bulletLife: 1, bulletSpeedPct: 25, rangePct: 25, bounces: 1 }),
    P({ mag: 8, intervalMs: 360, reloadMs: 1800, bulletLife: 1, bulletSpeedPct: 30, rangePct: 50, bounces: 2, muzzle: 'alternate' }),
  ],
  tungsten: [
    P({ mag: 1, intervalMs: 0, reloadMs: 1080, bulletLife: 2, bulletSpeedPct: -25 }),
    P({ mag: 1, intervalMs: 0, reloadMs: 1000, bulletLife: 3, bulletSpeedPct: -20 }),
    P({ mag: 2, intervalMs: 450, reloadMs: 1500, bulletLife: 5, bulletSpeedPct: -15 }),
  ],
  railgun: [
    P({ mag: 1, intervalMs: 0, reloadMs: 1200, bulletLife: 1, bulletSpeedPct: 120, rangePct: 60 }),
    P({ mag: 1, intervalMs: 0, reloadMs: 1120, bulletLife: 2, bulletSpeedPct: 140, rangePct: 80 }),
    P({ mag: 2, intervalMs: 400, reloadMs: 1700, bulletLife: 3, bulletSpeedPct: 160, rangePct: 100, wallPierce: true }),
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

/** Iron Protocol virtual sub-weapons (resolved in systems/specialWeapons.ts) */
export const SUB_MORTAR = 6 as const;
export const SUB_ARC = 7 as const;
export const SUB_FROST = 8 as const;

/** Every sub-weapon offered by refits (append-only: refit picks index into this list) */
export const SUB_WEAPONS: readonly SubWeaponId[] = [
  WeaponType.Rapid,
  WeaponType.Fire,
  WeaponType.Armor,
  WeaponType.Explose,
  WeaponType.Mine,
  SUB_MORTAR,
  SUB_ARC,
  SUB_FROST,
];

export function isVirtualSub(w: SubWeaponId | number): w is 6 | 7 | 8 {
  return w === SUB_MORTAR || w === SUB_ARC || w === SUB_FROST;
}

/**
 * Engine weapon slot a sub-weapon fires through. Virtual subs ride on the Explose slot: the engine handles
 * ammo / cooldown, and the mod replaces the spawned shell with the virtual effect.
 */
export function subCarrierWeapon(w: SubWeaponId): WeaponType {
  return isVirtualSub(w) ? WeaponType.Explose : (w as WeaponType);
}

/** Ammo base / fire cooldown (vanilla cooldown units, x (6 - speedLvl)) of the virtual subs */
export const VIRTUAL_SUB_SPECS: Readonly<Record<6 | 7 | 8, { ammoBase: number; cooldownBase: number }>> = {
  [SUB_MORTAR]: { ammoBase: 12, cooldownBase: 360 },
  [SUB_ARC]: { ammoBase: 24, cooldownBase: 220 },
  [SUB_FROST]: { ammoBase: 20, cooldownBase: 260 },
};

/** Sub-weapon level text. Level also maps 1:1 to vanilla powerLvl (Lv1 -> 1 ... Lv3 -> 3). */
export const SUB_WEAPON_LEVELS: Readonly<Record<number, readonly [LocalizedText, LocalizedText, LocalizedText]>> = {
  [SUB_MORTAR]: [
    {
      en: 'Locks onto the nearest enemy within 9 tiles in any direction; the guided shell follows it and lands in 0.5s (3x3, 2 damage).',
      zh: '锁定 9 格内任意方向最近的敌军，制导炮弹跟随目标，0.5 秒后落下（3×3，2 伤害）。',
    },
    { en: 'Cluster: 2 more shells lock onto the next nearest enemies (or the same target).', zh: '集束：额外 2 发炮弹锁定次近的敌军（没有则同一目标）。' },
    { en: 'Main shell damage +1; impacts leave a 2s patch of fire.', zh: '主弹伤害 +1，落地后残留 2 秒火区。' },
  ],
  [SUB_ARC]: [
    { en: 'Instant arc to the nearest enemy within 5 tiles ahead, chains to 2 targets.', zh: '向前方 5 格内最近的敌军瞬发电弧，连锁 2 个目标。' },
    { en: 'Chains to 3 targets.', zh: '连锁 3 个目标。' },
    { en: 'Chains to 4 targets and stuns each for 0.5s.', zh: '连锁 4 个目标，被击中的敌军眩晕 0.5 秒。' },
  ],
  [SUB_FROST]: [
    { en: 'Frost shell: each hit chills (-20% speed), 3 chills freeze for 1.5s.', zh: '冰霜弹：每次命中叠 1 层寒冷（-20% 移速），3 层冻结 1.5 秒。' },
    { en: 'Freeze lasts 2s, shell speed +30%.', zh: '冻结 2 秒，弹速 +30%。' },
    { en: 'Impacts freeze a 4x4 patch of ground into ice.', zh: '命中点生成 4×4 冰面。' },
  ],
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

export function getSubWeaponLevelText(weapon: SubWeaponId, level: number): LocalizedText {
  const table = SUB_WEAPON_LEVELS[weapon] ?? SUB_WEAPON_LEVELS[WeaponType.Rapid];
  return table[Math.max(1, Math.min(MAX_WEAPON_LEVEL, level)) - 1];
}

/** Max carried special ammo = 3x the weapon's vanilla ammo base */
export function getMaxSpecialAmmo(ammoBase: number): number {
  return ammoBase * 3;
}

/** Vanilla (or virtual) ammo base of a sub-weapon */
export function subAmmoBase(w: SubWeaponId): number {
  return isVirtualSub(w) ? VIRTUAL_SUB_SPECS[w].ammoBase : WEAPON_AMMO_BASE[w as WeaponType];
}
