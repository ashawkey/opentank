import { WeaponType } from '../../../../data/constants';
import type { ChassisDef, ChassisId } from '../types';

/**
 * Shields are a scarce resource: only the fragile Phantom Skiff starts with any.
 * Everyone else must earn shields from relics (Shield Capacitor) during the run.
 */
export const CHASSIS_LIST: readonly ChassisDef[] = [
  {
    id: 'vanguard',
    name: { en: 'Vanguard Mk.I', zh: '先锋号 Mk.I' },
    title: { en: 'Balanced Assault', zh: '均衡突击底盘' },
    description: {
      en: 'Reliable frontline tank. Rewards keeping a kill streak alive.',
      zh: '可靠的前线战车，擅长维持连杀节奏。',
    },
    passiveName: { en: 'Combo Overclock', zh: '连击超频' },
    passiveDesc: {
      en: 'At 3+ combo, fire cooldown -20%.',
      zh: '连杀达到 3 次以上时，装填冷却 -20%。',
    },
    accentColor: '#facc15',
    visualKey: 'chassis_vanguard',
    baseHull: 6,
    baseShield: 0,
    speedBonusPct: 10,
    startingMain: 'standard',
    startingSub: WeaponType.Rapid,
    startingRelics: [],
  },
  {
    id: 'bastion',
    name: { en: 'Bastion Aegis', zh: '壁垒号·神盾' },
    title: { en: 'Heavy Juggernaut', zh: '重装防反底盘' },
    description: {
      en: 'Slow, thick-hulled tank that blocks frontal fire with a Moon Shield core.',
      zh: '行动迟缓的厚甲战车，自带月之护盾核心格挡正面火力。',
    },
    passiveName: { en: 'Frontal Plate', zh: '正面装甲' },
    passiveDesc: {
      en: 'Starts with Shield of Moon Core. Move speed -25%.',
      zh: '开局携带月之护盾核心；移动速度 -25%。',
    },
    accentColor: '#38bdf8',
    visualKey: 'chassis_bastion',
    baseHull: 7,
    baseShield: 0,
    speedBonusPct: -25,
    startingMain: 'tungsten',
    startingSub: WeaponType.Armor,
    startingRelics: ['aux_moon_shield'],
  },
  {
    id: 'pyromancer',
    name: { en: 'Pyromancer', zh: '纵火者' },
    title: { en: 'Wildfire Controller', zh: '焦土控场底盘' },
    description: {
      en: 'Sets the battlefield ablaze and fights safely inside the flames.',
      zh: '把战场化作火海，并能在烈焰中安然作战。',
    },
    passiveName: { en: 'Fireproof', zh: '烈焰之躯' },
    passiveDesc: {
      en: 'Immune to fire damage.',
      zh: '免疫火焰伤害。',
    },
    accentColor: '#fb923c',
    visualKey: 'chassis_pyromancer',
    baseHull: 5,
    baseShield: 0,
    speedBonusPct: 0,
    startingMain: 'standard',
    startingSub: WeaponType.Fire,
    startingRelics: ['asbestos_plating'],
  },
  {
    id: 'sapper',
    name: { en: 'Sapper Mole', zh: '工兵鼠' },
    title: { en: 'Mine Specialist', zh: '陷阱爆破底盘' },
    description: {
      en: 'Fast demolition tank that leaves a trail of mines.',
      zh: '高速爆破工兵，行驶时沿途布雷。',
    },
    passiveName: { en: 'Minelayer', zh: '沿途布雷' },
    passiveDesc: {
      en: 'Every 10 tiles driven, drop a free mine (no limit).',
      zh: '每行驶 10 格自动布设 1 枚地雷（无数量上限）。',
    },
    accentColor: '#a855f7',
    visualKey: 'chassis_sapper',
    unlockRequirement: { en: 'Unlock: Defeat 40 total enemies across runs', zh: '解锁条件：累计击毁 40 台敌军坦克' },
    baseHull: 5,
    baseShield: 0,
    speedBonusPct: 35,
    startingMain: 'ricochet',
    startingSub: WeaponType.Mine,
    startingRelics: [],
  },
  {
    id: 'amphibian',
    name: { en: 'Phantom Skiff', zh: '幽灵舰' },
    title: { en: 'Shielded Glass Hull', zh: '护盾薄壳底盘' },
    description: {
      en: 'The only chassis with built-in shields, paid for with a paper-thin hull.',
      zh: '唯一自带护盾的底盘，代价是极其单薄的车体。',
    },
    passiveName: { en: 'Tidal Ambush', zh: '水域霸主' },
    passiveDesc: {
      en: 'Crosses water. On water, fire cooldown -30%.',
      zh: '可以涉水；位于水面时装填冷却 -30%。',
    },
    accentColor: '#2dd4bf',
    visualKey: 'chassis_amphibian',
    unlockRequirement: { en: 'Unlock: Clear Act 1 Boss once', zh: '解锁条件：击败一次第 1 战区首领' },
    baseHull: 3,
    baseShield: 2,
    speedBonusPct: 15,
    startingMain: 'twin',
    startingSub: WeaponType.Explose,
    startingRelics: ['aux_amphi'],
  },
];

export const CHASSIS_MAP: Readonly<Record<ChassisId, ChassisDef>> = Object.fromEntries(
  CHASSIS_LIST.map((c) => [c.id, c])
) as Record<ChassisId, ChassisDef>;

export function getChassisDef(id: ChassisId): ChassisDef {
  return CHASSIS_MAP[id] ?? CHASSIS_LIST[0];
}
