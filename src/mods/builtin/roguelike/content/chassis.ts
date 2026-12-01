import { WeaponType } from '../../../../data/constants';
import { SUB_ARC, SUB_FROST, SUB_MORTAR } from './weapons';
import type { ChassisDef, ChassisId } from '../types';

/**
 * Shields are a scarce resource: only the fragile Phantom Skiff starts with any.
 * Everyone else must earn shields from relics (Shield Capacitor) during the run.
 * Chassis passives live in systems/playerPassives.ts (plus Falcon's Long Shot in combatSystem.ts);
 * relics that would duplicate a passive are listed in `excludeRelics`.
 */
export const CHASSIS_LIST: readonly ChassisDef[] = [
  {
    id: 'vanguard',
    name: { en: 'Vanguard', zh: '先锋号' },
    title: { en: 'Balanced Assault', zh: '均衡突击底盘' },
    description: {
      en: 'Reliable frontline tank whose cannon speeds up the longer it keeps firing.',
      zh: '可靠的前线战车，主炮越打越快。',
    },
    passiveName: { en: 'Combo Overclock', zh: '连击超频' },
    passiveDesc: {
      en: 'Each consecutive main cannon shot cuts the fire interval by 6% (up to -30%); resets after 1s without firing (reloading does not reset it).',
      zh: '主炮每连续射击一次，射击间隔 -6%（最多 -30%）；停火 1 秒后重置（换弹不会打断）。',
    },
    accentColor: '#facc15',
    visualKey: 'chassis_vanguard',
    baseHull: 6,
    baseShield: 0,
    speedBonusPct: 5,
    startingMain: 'standard',
    startingSub: WeaponType.Rapid,
    startingRelics: [],
  },
  {
    id: 'bastion',
    name: { en: 'Bastion', zh: '壁垒号' },
    title: { en: 'Heavy Juggernaut', zh: '重装防反底盘' },
    description: {
      en: 'Slow, thick-hulled tank whose armor absorbs a hit before the damage really lands.',
      zh: '行动迟缓的厚甲战车，装甲会先吃下伤害、延后结算。',
    },
    passiveName: { en: 'Buffer Armor', zh: '缓冲装甲' },
    passiveDesc: {
      en: 'Hull damage is buffered for 3s before it lands; each kill in that window cancels 1 buffered damage. Move speed -20%.',
      zh: '车体伤害先进入缓冲，3 秒后才结算；期间每次击杀抵消 1 点待结算伤害。移动速度 -20%。',
    },
    accentColor: '#38bdf8',
    visualKey: 'chassis_bastion',
    baseHull: 7,
    baseShield: 0,
    speedBonusPct: -20,
    startingMain: 'tungsten',
    startingSub: WeaponType.Armor,
    startingRelics: [],
  },
  {
    id: 'pyromancer',
    name: { en: 'Pyromancer', zh: '纵火者' },
    title: { en: 'Wildfire Controller', zh: '焦土控场底盘' },
    description: {
      en: 'Sets the battlefield ablaze and fights unharmed inside the flames.',
      zh: '把战场化作火海，并在烈焰中毫发无伤地作战。',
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
    excludeRelics: ['asbestos_plating'],
    startingRelics: [],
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
    excludeRelics: ['trail_dispenser'],
    startingRelics: [],
  },
  {
    id: 'amphibian',
    name: { en: 'Phantom Skiff', zh: '幽灵舰' },
    title: { en: 'Shielded Glass Hull', zh: '护盾薄壳底盘' },
    description: {
      en: 'Shielded glass hull that cuts straight across rivers and lakes.',
      zh: '带护盾的薄壳战车，可以直接横渡河流与湖泊。',
    },
    passiveName: { en: 'Amphibious Tracks', zh: '两栖履带' },
    passiveDesc: {
      en: 'Drives across water. Starts with 1 Shield.',
      zh: '可以在水面上行驶；开局自带 1 层护盾。',
    },
    accentColor: '#2dd4bf',
    visualKey: 'chassis_amphibian',
    unlockRequirement: { en: 'Unlock: Clear Act 1 Boss once', zh: '解锁条件：击败一次第 1 战区首领' },
    baseHull: 4,
    baseShield: 1,
    speedBonusPct: 15,
    startingMain: 'twin',
    startingSub: WeaponType.Explose,
    startingRelics: ['aux_amphi'],
  },
  {
    id: 'falcon',
    name: { en: 'Falcon Lancer', zh: '猎隼' },
    title: { en: 'Long-Range Sniper', zh: '远程狙击底盘' },
    description: {
      en: 'Fragile railgun platform that punishes enemies from across the map.',
      zh: '脆弱的磁轨炮平台，从战场另一端精准点杀。',
    },
    passiveName: { en: 'Long Shot', zh: '远距狙杀' },
    passiveDesc: {
      en: 'Shell hits deal more damage the farther the target: 2+ tiles +1, 4+ tiles +2, 8+ tiles +3.',
      zh: '炮弹命中时距离越远伤害越高：2 格以上 +1，4 格以上 +2，8 格以上 +3。',
    },
    accentColor: '#e2e8f0',
    visualKey: 'chassis_falcon',
    unlockRequirement: { en: 'Unlock: Reach Act 2', zh: '解锁条件：抵达第 2 战区' },
    baseHull: 4,
    baseShield: 0,
    speedBonusPct: 10,
    startingMain: 'railgun',
    startingSub: SUB_FROST,
    excludeRelics: ['spotter_scope'],
    startingRelics: [],
    tags: ['sniper', 'gun:railgun'],
  },
  {
    id: 'tempest',
    name: { en: 'Tempest Rotor', zh: '风暴' },
    title: { en: 'Sustained Fire', zh: '持续压制底盘' },
    description: {
      en: 'Gatling tank with no magazine: it runs on barrel heat instead.',
      zh: '没有弹匣的转轮机炮战车，靠炮管热量控制火力。',
    },
    passiveName: { en: 'Overheat', zh: '过热' },
    passiveDesc: {
      en: 'No magazine: the cannon builds heat and fires faster the hotter it runs. At full heat it locks for 2.5s; heat drains when you stop firing.',
      zh: '没有弹匣：持续射击积累热量，越热射得越快；热量满时锁定 2.5 秒，停火时热量消退。',
    },
    accentColor: '#a3e635',
    visualKey: 'chassis_tempest',
    unlockRequirement: { en: 'Unlock: Destroy 15 Elites across runs', zh: '解锁条件：累计击毁 15 台精英' },
    baseHull: 5,
    baseShield: 0,
    speedBonusPct: -10,
    startingMain: 'gatling',
    startingSub: WeaponType.Rapid,
    excludeRelics: ['first_round', 'last_round', 'reload_shock', 'gyro_stabilizer', 'quick_top_off'],
    startingRelics: [],
    tags: ['reload', 'gun:gatling'],
  },
  {
    id: 'scavenger',
    name: { en: 'Scavenger Rig', zh: '拾荒者' },
    title: { en: 'Salvage Economy', zh: '回收经济底盘' },
    description: {
      en: 'Scrap-hungry raider that can buy its way out of trouble.',
      zh: '嗜好废铁的掠夺者，关键时刻能花钱消灾。',
    },
    passiveName: { en: 'Gilded Hull', zh: '金甲' },
    passiveDesc: {
      en: 'Twice per battle, a Hull hit is paid with Gold instead: 40 Gold the first time, 80 the second (only if you can afford it). Black Markets stock 1 extra relic.',
      zh: '每场战斗限 2 次：原本要扣车体的伤害改为支付金币，第 1 次 40 金币、第 2 次 80 金币（金币不足时照常扣车体）；黑市多上架 1 件遗物。',
    },
    accentColor: '#f59e0b',
    visualKey: 'chassis_scavenger',
    unlockRequirement: { en: 'Unlock: Earn 2000 Gold across runs', zh: '解锁条件：累计获得 2000 金币' },
    baseHull: 4,
    baseShield: 0,
    speedBonusPct: 15,
    startingMain: 'scatter',
    startingSub: SUB_MORTAR,
    excludeRelics: ['coin_purse'],
    startingRelics: [],
    tags: ['economy', 'gun:scatter'],
  },
  {
    id: 'warden',
    name: { en: 'Warden Bulwark', zh: '守望者' },
    title: { en: 'Base Defender', zh: '基地守护底盘' },
    description: {
      en: 'Steadfast guardian that draws the enemy away from the base.',
      zh: '坚定的守卫者，把敌军的火力从基地引到自己身上。',
    },
    passiveName: { en: 'Taunt', zh: '嘲讽' },
    passiveDesc: {
      en: 'Enemies within 7 tiles ignore the base and hunt you down. Base +1 HP.',
      zh: '7 格内的敌军会放弃攻击基地，转而主动追击你。基地耐久 +1。',
    },
    accentColor: '#60a5fa',
    visualKey: 'chassis_warden',
    unlockRequirement: { en: 'Unlock: Win a run or defeat the Act 2 Boss', zh: '解锁条件：通关一次或击败第 2 战区首领' },
    baseHull: 7,
    baseShield: 0,
    speedBonusPct: 0,
    startingMain: 'standard',
    startingSub: SUB_ARC,
    excludeRelics: ['sandbag_wall'],
    startingRelics: [],
    tags: ['base'],
  },
];

export const CHASSIS_MAP: Readonly<Record<ChassisId, ChassisDef>> = Object.fromEntries(
  CHASSIS_LIST.map((c) => [c.id, c])
) as Record<ChassisId, ChassisDef>;

export function getChassisDef(id: ChassisId): ChassisDef {
  return CHASSIS_MAP[id] ?? CHASSIS_LIST[0];
}
