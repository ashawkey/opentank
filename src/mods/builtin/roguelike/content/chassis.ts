import { WeaponType } from '../../../../data/constants';
import { SUB_MORTAR } from './weapons';
import type { ChassisDef, ChassisId } from '../types';

/**
 * Shields are a scarce resource: only the fragile Phantom Skiff starts with any.
 * Everyone else must earn shields from relics (Shield Capacitor) during the run.
 * Every chassis passive changes a rule (combat/systems/chassisPassives.ts) that no relic reproduces;
 * relics that would duplicate it are listed in `excludeRelics`.
 */
export const CHASSIS_LIST: readonly ChassisDef[] = [
  {
    id: 'vanguard',
    name: { en: 'Vanguard', zh: '先锋号' },
    title: { en: 'Balanced Assault', zh: '均衡突击底盘' },
    description: {
      en: 'Reliable frontline tank that snowballs a kill streak into an unstoppable assault.',
      zh: '可靠的前线战车，能把连杀滚成势不可挡的狂袭。',
    },
    passiveName: { en: 'Momentum', zh: '战意' },
    passiveDesc: {
      en: 'Kills build Momentum; at 6 you enter a 6s Frenzy: the magazine never needs reloading and move speed +25%. Frenzy ends with a forced reload.',
      zh: '击杀积累战意，满 6 层进入 6 秒狂袭：主炮无需换弹且移速 +25%；狂袭结束时强制换弹。',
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
      en: 'Sets the battlefield ablaze and turns the flames into a wall that eats enemy fire.',
      zh: '把战场化作火海，让烈焰成为吞噬敌弹的屏障。',
    },
    passiveName: { en: 'Heat Wave', zh: '热浪' },
    passiveDesc: {
      en: 'Immune to fire. Your own flames melt enemy shells that pass through them.',
      zh: '免疫火焰；你点燃的火焰会熔毁穿过其中的敌方炮弹。',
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
      en: 'Shielded glass hull that dives under water to dodge fire and surfaces with a vengeance.',
      zh: '带护盾的薄壳战车，可潜入水下躲避炮火，上浮后猛烈还击。',
    },
    passiveName: { en: 'Dive', zh: '潜航' },
    passiveDesc: {
      en: 'Crosses water. On water you submerge: enemy shells pass overhead but you cannot fire the cannon. After surfacing, your next 3 cannon shots deal +1 damage.',
      zh: '可以涉水；位于水面时下潜，敌弹从头顶飞过但无法开主炮；上浮后接下来 3 发主炮伤害 +1。',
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
    passiveName: { en: 'Charge Shot', zh: '蓄力狙击' },
    passiveDesc: {
      en: 'Hold the cannon to charge (up to 1.5s) and release to fire: +1..+3 damage; a full charge pierces every tank in its line and cannot be intercepted. Taps fire weak shells.',
      zh: '按住主炮键蓄力（最多 1.5 秒），松开发射：伤害 +1~+3；满蓄弹贯穿整条直线上的坦克且无法被拦截。点按只发射弱弹。',
    },
    accentColor: '#e2e8f0',
    visualKey: 'chassis_falcon',
    unlockRequirement: { en: 'Unlock: Reach Act 2', zh: '解锁条件：抵达第 2 战区' },
    baseHull: 4,
    baseShield: 0,
    speedBonusPct: 10,
    startingMain: 'railgun',
    startingSub: WeaponType.Armor,
    excludeRelics: ['spotter_scope', 'static_sniper'],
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
    startingRelics: [],
    tags: ['reload', 'gun:gatling'],
  },
  {
    id: 'scavenger',
    name: { en: 'Scavenger Rig', zh: '拾荒者' },
    title: { en: 'Salvage Economy', zh: '回收经济底盘' },
    description: {
      en: 'Scrap-hungry raider that spends gold to stay alive.',
      zh: '嗜好废铁的掠夺者，用金币换取生存。',
    },
    passiveName: { en: 'Gilded Hull', zh: '金甲' },
    passiveDesc: {
      en: 'While you hold 20+ Gold, a Hull hit costs 20 Gold instead. Black Markets stock 1 extra relic.',
      zh: '持有 ≥20 金币时，原本要扣车体的伤害改为扣 20 金币；黑市多上架 1 件遗物。',
    },
    accentColor: '#f59e0b',
    visualKey: 'chassis_scavenger',
    unlockRequirement: { en: 'Unlock: Earn 2000 Gold across runs', zh: '解锁条件：累计获得 2000 金币' },
    baseHull: 4,
    baseShield: 0,
    speedBonusPct: 15,
    startingMain: 'scatter',
    startingSub: WeaponType.Explose,
    excludeRelics: ['coin_purse'],
    startingRelics: [],
    tags: ['economy', 'gun:scatter'],
  },
  {
    id: 'warden',
    name: { en: 'Warden Bulwark', zh: '守望者' },
    title: { en: 'Base Defender', zh: '基地守护底盘' },
    description: {
      en: 'Steadfast guardian that turns the base into an artillery post.',
      zh: '坚定的守卫者，把基地变成炮兵阵地。',
    },
    passiveName: { en: 'Fortress Base', zh: '要塞炮台' },
    passiveDesc: {
      en: 'Every 2.5s the base calls a telegraphed strike on the nearest enemy within 9 tiles (flagless nodes: a forward outpost at your start). Within 5 tiles of it, hits deal at most 1 damage.',
      zh: '基地每 2.5 秒对 9 格内最近的敌军呼叫一次带预警的炮击（无基地节点则在出生点设前哨）；在其 5 格内时，单次受伤最多 1 点。',
    },
    accentColor: '#60a5fa',
    visualKey: 'chassis_warden',
    unlockRequirement: { en: 'Unlock: Win a run or defeat the Act 2 Boss', zh: '解锁条件：通关一次或击败第 2 战区首领' },
    baseHull: 6,
    baseShield: 0,
    speedBonusPct: 0,
    startingMain: 'standard',
    startingSub: SUB_MORTAR,
    excludeRelics: ['sandbag_wall'],
    startingRelics: [],
    tags: ['base', 'mines'],
  },
];

export const CHASSIS_MAP: Readonly<Record<ChassisId, ChassisDef>> = Object.fromEntries(
  CHASSIS_LIST.map((c) => [c.id, c])
) as Record<ChassisId, ChassisDef>;

export function getChassisDef(id: ChassisId): ChassisDef {
  return CHASSIS_MAP[id] ?? CHASSIS_LIST[0];
}
