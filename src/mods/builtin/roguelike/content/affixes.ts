import type { LocalizedText } from '../../../modHost';
import type { EliteAffixId } from '../types';

export interface AffixSpec {
  id: EliteAffixId;
  name: LocalizedText;
  shortTag: LocalizedText;
  color: string;
  /** One-line rule (map / tooltip text) */
  desc: LocalizedText;
  /** First Act this affix can roll in */
  minAct?: 2 | 3;
}

/**
 * Elite affixes are rules, not stat padding: each one checks a different build (StS "Gremlin Nob" style):
 * Armored punishes rapid low-damage fire, Reflect punishes spraying,
 * Nullify punishes sustain, Haste blinks to your flank.
 */
export const ELITE_AFFIXES: Readonly<Record<EliteAffixId, AffixSpec>> = {
  haste: {
    id: 'haste',
    name: { en: 'Phase', zh: '相位' },
    shortTag: { en: 'PHASE', zh: '相位' },
    color: '#38bdf8',
    desc: {
      en: 'Every 8s blinks a short distance in a random direction after a 0.8s warning.',
      zh: '每 8 秒在预警 0.8 秒后向随机方向短距离闪现。',
    },
  },
  armored: {
    id: 'armored',
    name: { en: 'Armored', zh: '重甲' },
    shortTag: { en: 'ARMOR', zh: '重甲' },
    color: '#facc15',
    desc: { en: 'Hits of 1 damage only land every 2nd time.', zh: '单发伤害为 1 的攻击，每命中 2 次才造成 1 点伤害。' },
  },
  volatile: {
    id: 'volatile',
    name: { en: 'Volatile', zh: '爆裂' },
    shortTag: { en: 'BOOM', zh: '爆裂' },
    color: '#f87171',
    desc: { en: 'Explodes on death after a warning.', zh: '死亡后在预警后发生爆炸。' },
  },
  sapper: {
    id: 'sapper',
    name: { en: 'Sapper', zh: '布雷' },
    shortTag: { en: 'MINE', zh: '布雷' },
    color: '#c084fc',
    desc: { en: 'Lays mines as it moves.', zh: '移动时沿途布雷。' },
  },
  commander: {
    id: 'commander',
    name: { en: 'Commander', zh: '号令' },
    shortTag: { en: 'CMD', zh: '号令' },
    color: '#4ade80',
    desc: { en: 'Nearby allies fire 30% faster; its death stuns them for 2s.', zh: '周围友军射速 +30%；号令者阵亡时友军混乱 2 秒。' },
  },
  splitter: {
    id: 'splitter',
    name: { en: 'Splitter', zh: '裂变' },
    shortTag: { en: 'SPLIT', zh: '裂变' },
    color: '#f472b6',
    desc: { en: 'Splits into two scouts on death.', zh: '死亡时分裂为两台侦察车。' },
  },
  aegis: {
    id: 'aegis',
    name: { en: 'Aegis', zh: '护盾' },
    shortTag: { en: 'AEGIS', zh: '护盾' },
    color: '#7dd3fc',
    desc: { en: '2 shield layers that absorb whole hits and regrow.', zh: '2 层护盾，每层吸收一次完整攻击并会再生。' },
  },
  reflect: {
    id: 'reflect',
    name: { en: 'Reflect', zh: '反射' },
    shortTag: { en: 'REFL', zh: '反射' },
    color: '#e879f9',
    desc: { en: '50% chance to deflect normal shells for 0 damage.', zh: '普通炮弹有 50% 概率失效，无法造成伤害。' },
    minAct: 2,
  },
  scorch: {
    id: 'scorch',
    name: { en: 'Scorch', zh: '灼地' },
    shortTag: { en: 'BURN', zh: '灼地' },
    color: '#fb923c',
    desc: { en: 'Leaves fire behind it as it moves.', zh: '移动时在身后留下火焰。' },
    minAct: 2,
  },
  nullify: {
    id: 'nullify',
    name: { en: 'Nullify', zh: '禁疗' },
    shortTag: { en: 'NULL', zh: '禁疗' },
    color: '#a3a3a3',
    desc: { en: 'While alive, Hearts and shield regeneration do nothing.', zh: '存活期间黄心与护盾再生失效。' },
    minAct: 3,
  },
  cryo_aura: {
    id: 'cryo_aura',
    name: { en: 'Cryo Aura', zh: '寒霜场' },
    shortTag: { en: 'CRYO', zh: '寒霜' },
    color: '#67e8f9',
    desc: { en: 'Players within 4 tiles are slowed by 35%.', zh: '靠近 4 格内的玩家移速降低 35%。' },
    minAct: 2,
  },
  vanguard_link: {
    id: 'vanguard_link',
    name: { en: 'Vanguard Link', zh: '护卫连结' },
    shortTag: { en: 'LINK', zh: '连结' },
    color: '#86efac',
    desc: { en: 'Takes -1 damage (min 1) while any ordinary ally is within 5 tiles.', zh: '5 格内存在存活普通友军时所受伤害 -1（最低 1 点）。' },
    minAct: 2,
  },
  overclock: {
    id: 'overclock',
    name: { en: 'Overclock', zh: '超频' },
    shortTag: { en: 'OVRC', zh: '超频' },
    color: '#fb7185',
    desc: { en: 'Every 7s charges 0.9s then fires a 3-shot AP fan.', zh: '每 7 秒原地蓄力 0.9 秒后发射 3 发高速穿甲扇形弹。' },
    minAct: 3,
  },
  laser: {
    id: 'laser',
    name: { en: 'Prism', zh: '棱镜' },
    shortTag: { en: 'BEAM', zh: '激光' },
    color: '#f43f5e',
    desc: { en: 'Every 6.5s charges 1s then fires a wall-piercing laser.', zh: '每 6.5 秒原地蓄力 1 秒后发射一道穿墙激光。' },
    minAct: 2,
  },
};

/** Append-only roll order */
export const ELITE_AFFIX_LIST: readonly EliteAffixId[] = [
  'haste',
  'armored',
  'volatile',
  'sapper',
  'commander',
  'splitter',
  'aegis',
  'reflect',
  'scorch',
  'nullify',
  'cryo_aura',
  'vanguard_link',
  'overclock',
  'laser',
];

export interface ProtocolLevelInfo {
  level: number;
  desc: LocalizedText;
}

/** Protocol pressure scales across economy, combat density, laws, sustain, and boss enrage */
export const PROTOCOL_LEVELS: readonly ProtocolLevelInfo[] = [
  { level: 0, desc: { en: 'Standard Iron Protocol rules.', zh: '标准《铁血轮回》协议规则。' } },
  { level: 1, desc: { en: 'More elites on the map; elites +20% HP.', zh: '路线图上精英节点更多，且精英基础耐久 +20%。' } },
  { level: 2, desc: { en: 'Shop prices +20%; battle gold rewards -15%.', zh: '黑市价格 +20%，战斗金币收益 -15%。' } },
  { level: 3, desc: { en: 'Ordinary enemies +15% HP; veteran traits & variants +15% from Act 2.', zh: '普通敌军耐久 +15%；第 2 战区起老兵特性与变体车出现率 +15%。' } },
  { level: 4, desc: { en: 'Base starts with 2 max HP instead of 3.', zh: '基地初始耐久上限从 3 降为 2。' } },
  { level: 5, desc: { en: 'Elites get +1 affix in every Act (max 4).', zh: '每个战区的精英词缀 +1（上限 4）。' } },
  { level: 6, desc: { en: '+2 enemies on the field; enemies +10% speed and -12% fire cooldown.', zh: '同屏敌军上限 +2；敌军移速 +10%、开火冷却 -12%。' } },
  { level: 7, desc: { en: 'Act Laws start from Act 1 (1 / 2 / 3 laws in Act 1 / 2 / 3).', zh: '战区法则提前至第 1 战区生效（第 1/2/3 战区分别为 1/2/3 条）。' } },
  { level: 8, desc: { en: 'Player max Hull -1; Depots repair only 1 Hull or 1 Base HP.', zh: '玩家初始最大车体 -1；修理厂仅修复 1 点车体或 1 点基地耐久。' } },
  { level: 9, desc: { en: 'Bosses +40% HP and -20% skill cooldown.', zh: '首领耐久 +40%，技能冷却 -20%。' } },
  { level: 10, desc: { en: 'APEX: Bosses enrage at 65% HP; enemies +15% more HP and +1 on the field.', zh: '终极协议：首领 65% 耐久即提前狂暴；敌军耐久再 +15%，同屏敌军再 +1。' } },
];
