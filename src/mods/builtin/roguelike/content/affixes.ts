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
 * Armored punishes rapid low-damage fire, Reflect punishes spraying, Cloak punishes long-range sniping,
 * Nullify punishes sustain, Haste blinks to your flank.
 */
export const ELITE_AFFIXES: Readonly<Record<EliteAffixId, AffixSpec>> = {
  haste: {
    id: 'haste',
    name: { en: 'Phase', zh: '相位' },
    shortTag: { en: 'PHASE', zh: '相位' },
    color: '#38bdf8',
    desc: { en: 'Every 4.5s blinks to your flank after a 0.7s warning.', zh: '每 4.5 秒在预警 0.7 秒后闪烁到你的侧面。' },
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
    desc: { en: 'Every 4th shell that hits it is reflected back.', zh: '每第 4 发命中的炮弹会被反弹回去。' },
    minAct: 2,
  },
  cloak: {
    id: 'cloak',
    name: { en: 'Cloak', zh: '隐形' },
    shortTag: { en: 'CLOAK', zh: '隐形' },
    color: '#94a3b8',
    desc: { en: 'Invisible beyond 6 tiles; revealed for 1s after firing.', zh: '6 格外隐身，开火后显形 1 秒。' },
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
  'cloak',
  'scorch',
  'nullify',
];

export interface ProtocolLevelInfo {
  level: number;
  desc: LocalizedText;
}

/** Protocol pressure grows with the Act instead of front-loading early deaths */
export const PROTOCOL_LEVELS: readonly ProtocolLevelInfo[] = [
  { level: 0, desc: { en: 'Standard Iron Protocol rules.', zh: '标准《铁血轮回》协议规则。' } },
  { level: 1, desc: { en: 'Elites appear more often on the map.', zh: '路线图上精英节点更多。' } },
  { level: 2, desc: { en: 'Veteran traits +15% from Act 2; Bosses +20% HP.', zh: '第 2 战区起老兵特性出现率 +15%；首领耐久 +20%。' } },
  { level: 3, desc: { en: 'Shop prices +20%.', zh: '黑市价格 +20%。' } },
  { level: 4, desc: { en: 'Base starts with 2 HP instead of 3 (Act 1 base auto-fortifies once per battle).', zh: '基地初始耐久从 3 降为 2（第 1 战区每场首次受击自动加固）。' } },
  { level: 5, desc: { en: 'Elites get +1 affix in every Act.', zh: '每个战区的精英词缀 +1。' } },
  { level: 6, desc: { en: '+1 enemy on the field.', zh: '同屏敌军 +1。' } },
  { level: 7, desc: { en: 'One more Act Law from Act 2; enemies +10% speed.', zh: '第 2 战区起额外多 1 条战区法则；敌军移速 +10%。' } },
  { level: 8, desc: { en: 'Depots repair only 20% Hull.', zh: '修理厂只修复 20% 车体。' } },
  { level: 9, desc: { en: 'Bosses +25% HP and faster skills.', zh: '首领耐久再 +25% 且技能更快。' } },
  { level: 10, desc: { en: 'APEX: Bosses enrage earlier, +2 enemies on the field.', zh: '终极协议：首领更早狂暴，同屏敌军再 +2。' } },
];
