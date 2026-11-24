import { CookieType, WEAPON_NAMES, WeaponType } from '../../../../data/constants';
import type { Lang } from '../../../../i18n';
import type { ChassisId, NodeType, Rarity } from '../types';

const WEAPON_NAMES_ZH: Readonly<Record<WeaponType, string>> = {
  [WeaponType.Normal]: '常规主炮',
  [WeaponType.Rapid]: '连发炮',
  [WeaponType.Fire]: '火焰弹',
  [WeaponType.Armor]: '穿甲炮',
  [WeaponType.Explose]: '爆破弹',
  [WeaponType.Mine]: '战术地雷',
};

export function getLocalizedWeaponName(weapon: WeaponType, lang: Lang): string {
  if (lang === 'zh') return WEAPON_NAMES_ZH[weapon] ?? '特种武器';
  return WEAPON_NAMES[weapon] ?? 'Special';
}

/**
 * Hybrid Visual Registry:
 * Maps Roguelike entities to native Tank v1.2.2 sprites (Tank.png, Cookie.png, Flag.png)
 * while allowing optional custom pixel sprite URLs via `registerCustomVisual(visualKey, url)`.
 */
const customSpriteUrls = new Map<string, string>();

export function registerCustomVisual(visualKey: string, url: string): void {
  customSpriteUrls.set(visualKey, url);
}

export function getCustomVisualUrl(visualKey: string): string | undefined {
  return customSpriteUrls.get(visualKey);
}

/** Exact Tank.png row-0 column (0..27) representing each playable Roguelike Chassis */
export const CHASSIS_TANK_SPRITE_COL: Readonly<Record<ChassisId, number>> = {
  vanguard: 1,   // Upgraded P1 gold/yellow assault hull
  bastion: 19,   // Heavy gold-armored AP dreadnought hull
  pyromancer: 15,// Red/bronze flame tank hull
  sapper: 27,    // Bright-green high-tech sapper hull
  amphibian: 3,  // Upgraded P2 cyan/teal amphibious hull
};

/** Cookie.png icon index (0..24) representing each Weapon Mod */
export const WEAPON_MOD_COOKIE_ICON: Readonly<Record<string, number>> = {
  twin_barrel: CookieType.PowerUp,
  tungsten_core: CookieType.WeaponArmor,
  ricochet_rifling: CookieType.SpeedUp,
  explosive_fuse: CookieType.WeaponExplose,
  incendiary_tip: CookieType.WeaponFire,
  rapid_breech: CookieType.WeaponRapid,
  high_velocity: CookieType.LevelUp,
  vampire_shell: CookieType.Helmet,
  overclock_mag: CookieType.Caisson,
  rapid_storm: CookieType.WeaponRapid,
  railgun_coil: CookieType.WeaponArmor,
  cluster_warhead: CookieType.WeaponExplose,
  napalm_gel: CookieType.WeaponFire,
  bouncing_mines: CookieType.WeaponMine,
  shrapnel_pierce: CookieType.Bomb,
  heavy_ordinance: CookieType.MaxSpeedPower,
};

/** Cookie.png icon index (0..24) for each Special Weapon */
export const WEAPON_COOKIE_ICON: Readonly<Record<WeaponType, number>> = {
  [WeaponType.Normal]: CookieType.PowerUp,
  [WeaponType.Rapid]: CookieType.WeaponRapid,
  [WeaponType.Fire]: CookieType.WeaponFire,
  [WeaponType.Armor]: CookieType.WeaponArmor,
  [WeaponType.Explose]: CookieType.WeaponExplose,
  [WeaponType.Mine]: CookieType.WeaponMine,
};

export const RARITY_COLORS: Readonly<Record<Rarity, { border: string; bg: string; text: string; labelEn: string; labelZh: string }>> = {
  common: { border: '#cbd5e1', bg: 'rgba(148, 163, 184, 0.14)', text: '#f1f5f9', labelEn: 'COMMON', labelZh: '普通' },
  rare: { border: '#38bdf8', bg: 'rgba(56, 189, 248, 0.16)', text: '#7dd3fc', labelEn: 'RARE', labelZh: '稀有' },
  epic: { border: '#c084fc', bg: 'rgba(192, 132, 252, 0.18)', text: '#e9d5ff', labelEn: 'EPIC', labelZh: '史诗' },
  boss: { border: '#fde047', bg: 'rgba(250, 204, 21, 0.22)', text: '#fef08a', labelEn: 'BOSS', labelZh: '首领' },
  cursed: { border: '#f43f5e', bg: 'rgba(244, 63, 94, 0.22)', text: '#fda4af', labelEn: 'CURSED', labelZh: '诅咒' },
};

export const NODE_VISUALS: Readonly<Record<NodeType, { icon: string; color: string; labelEn: string; labelZh: string }>> = {
  skirmish: { icon: '⚔', color: '#e2e8f0', labelEn: 'Skirmish', labelZh: '遭遇战' },
  elite: { icon: '☠', color: '#f87171', labelEn: 'Elite Ambush', labelZh: '精英伏击' },
  blitz: { icon: '⏱', color: '#38bdf8', labelEn: 'Survival Blitz', labelZh: '限时突围' },
  vault: { icon: '💎', color: '#facc15', labelEn: 'Treasure Vault', labelZh: '黄金金库' },
  event: { icon: '?', color: '#c084fc', labelEn: 'Field Event', labelZh: '战地奇遇' },
  depot: { icon: '🔧', color: '#4ade80', labelEn: 'Repair Depot', labelZh: '战地修理厂' },
  shop: { icon: '🛒', color: '#fbbf24', labelEn: 'Black Market', labelZh: '战地黑市' },
  boss: { icon: '👑', color: '#f43f5e', labelEn: 'Act Boss', labelZh: '战区首领' },
};
