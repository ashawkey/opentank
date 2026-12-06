import { WEAPON_NAMES, WeaponType } from '../../../../data/constants';
import type { Lang } from '../../../../i18n';
import type { ChassisId, NodeType, SubWeaponId } from '../types';

const WEAPON_NAMES_ZH: Readonly<Record<WeaponType, string>> = {
  [WeaponType.Normal]: '主炮',
  [WeaponType.Rapid]: '连发炮',
  [WeaponType.Fire]: '火焰弹',
  [WeaponType.Armor]: '穿甲炮',
  [WeaponType.Explose]: '爆破弹',
  [WeaponType.Mine]: '战术地雷',
};

/** Iron Protocol virtual sub-weapons (6 Mortar, 7 Arc, 8 Frost, 9 Laser) */
const VIRTUAL_SUB_NAMES: Readonly<Record<number, { en: string; zh: string }>> = {
  6: { en: 'Mortar', zh: '迫击炮' },
  7: { en: 'Arc Gun', zh: '电弧炮' },
  8: { en: 'Frost Gun', zh: '冰霜炮' },
  9: { en: 'Laser Cannon', zh: '激光炮' },
};

export function getLocalizedWeaponName(weapon: SubWeaponId | WeaponType, lang: Lang): string {
  const virt = VIRTUAL_SUB_NAMES[weapon];
  if (virt) return virt[lang === 'zh' ? 'zh' : 'en'];
  if (lang === 'zh') return WEAPON_NAMES_ZH[weapon as WeaponType] ?? '副武器';
  return (WEAPON_NAMES as readonly string[])[weapon] ?? 'Special';
}

/** Exact Tank.png row-0 column (0..27) representing each playable Roguelike Chassis */
export const CHASSIS_TANK_SPRITE_COL: Readonly<Record<ChassisId, number>> = {
  vanguard: 1,   // Upgraded P1 gold/yellow assault hull
  bastion: 19,   // Heavy gold-armored AP dreadnought hull
  pyromancer: 15,// Red/bronze flame tank hull
  sapper: 27,    // Bright-green high-tech sapper hull
  amphibian: 3,  // Upgraded P2 cyan/teal amphibious hull
  falcon: 23,    // Sleek silver long-barrel hull
  scavenger: 7,  // Rusty brown salvage hull
  warden: 13,    // Grey double-tracked fortress hull
  prism: 25,     // Sleek high-tech prism hull
  blackbox: 11,  // Experimental emerald-trimmed prototype hull
  revenant: 21,  // Crimson cursed assault hull
  chameleon: 9,  // Adaptive cyan-trimmed mimic hull
};

/** Sector map node labels / frame tone (glyphs come from RlNodes.png) */
export const NODE_VISUALS: Readonly<
  Record<NodeType, { tone: 'silver' | 'red' | 'blue' | 'gold' | 'jade' | 'lav'; color: string; labelEn: string; labelZh: string }>
> = {
  skirmish: { tone: 'silver', color: '#e2e8f0', labelEn: 'Skirmish', labelZh: '遭遇战' },
  elite: { tone: 'red', color: '#f87171', labelEn: 'Elite Ambush', labelZh: '精英伏击' },
  blitz: { tone: 'blue', color: '#7dd3fc', labelEn: 'Timed Annihilation', labelZh: '限时歼灭' },
  vault: { tone: 'gold', color: '#fde047', labelEn: 'Treasure Vault', labelZh: '黄金金库' },
  event: { tone: 'lav', color: '#e7a3fb', labelEn: 'Field Event', labelZh: '战地奇遇' },
  depot: { tone: 'jade', color: '#b7f07c', labelEn: 'Repair Depot', labelZh: '战地修理厂' },
  shop: { tone: 'gold', color: '#fbbf24', labelEn: 'Black Market', labelZh: '战地黑市' },
  boss: { tone: 'red', color: '#f43f5e', labelEn: 'Act Boss', labelZh: '战区首领' },
};
