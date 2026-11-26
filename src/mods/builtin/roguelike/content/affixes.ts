import type { LocalizedText } from '../../../modHost';
import type { BossId, EliteAffixId } from '../types';

export interface AffixSpec {
  id: EliteAffixId;
  name: LocalizedText;
  shortTag: LocalizedText;
  color: string;
}

export const ELITE_AFFIXES: Readonly<Record<EliteAffixId, AffixSpec>> = {
  haste: {
    id: 'haste',
    name: { en: 'Haste', zh: '疾风' },
    shortTag: { en: 'HASTE', zh: '疾风' },
    color: '#38bdf8',
  },
  armored: {
    id: 'armored',
    name: { en: 'Armored', zh: '重甲' },
    shortTag: { en: 'ARMOR', zh: '重甲' },
    color: '#facc15',
  },
  volatile: {
    id: 'volatile',
    name: { en: 'Volatile', zh: '爆裂' },
    shortTag: { en: 'BOOM', zh: '爆裂' },
    color: '#f87171',
  },
  sapper: {
    id: 'sapper',
    name: { en: 'Sapper', zh: '布雷' },
    shortTag: { en: 'MINE', zh: '布雷' },
    color: '#c084fc',
  },
  commander: {
    id: 'commander',
    name: { en: 'Commander', zh: '指挥官' },
    shortTag: { en: 'CMD', zh: '指挥' },
    color: '#4ade80',
  },
  splitter: {
    id: 'splitter',
    name: { en: 'Splitter', zh: '裂变' },
    shortTag: { en: 'SPLIT', zh: '裂变' },
    color: '#f472b6',
  },
  aegis: {
    id: 'aegis',
    name: { en: 'Aegis', zh: '护盾' },
    shortTag: { en: 'AEGIS', zh: '护盾' },
    color: '#7dd3fc',
  },
};

export const ELITE_AFFIX_LIST: readonly EliteAffixId[] = [
  'haste',
  'armored',
  'volatile',
  'sapper',
  'commander',
  'splitter',
  'aegis',
];

export interface BossSpec {
  id: BossId;
  act: 1 | 2 | 3;
  name: LocalizedText;
  subtitle: LocalizedText;
  baseHp: number;
  accentColor: string;
}

export const BOSS_SPECS: Readonly<Record<BossId, BossSpec>> = {
  inferno_juggernaut: {
    id: 'inferno_juggernaut',
    act: 1,
    name: { en: 'INFERNO JUGGERNAUT', zh: '焦土堡垒' },
    subtitle: { en: 'Act I Flame Dreadnought', zh: '第一战区 · 烈焰无畏舰' },
    baseHp: 100,
    accentColor: '#fb923c',
  },
  twin_rail_striders: {
    id: 'twin_rail_striders',
    act: 2,
    name: { en: 'TWIN RAIL-STRIDERS', zh: '磁暴双子' },
    subtitle: { en: 'Act II Synchronized Sniper & Aegis', zh: '第二战区 · 磁轨狙击与神盾联队' },
    baseHp: 75, // Each of the two bosses!
    accentColor: '#38bdf8',
  },
  omega_core: {
    id: 'omega_core',
    act: 3,
    name: { en: 'OMEGA COMMAND CORE', zh: '钢铁核心·欧米茄' },
    subtitle: { en: 'Final Sovereign AI Tank', zh: '终局战区 · 机械主宰核心' },
    baseHp: 160,
    accentColor: '#f43f5e',
  },
};

export function getActBossId(act: number): BossId {
  const mod = ((act - 1) % 3) + 1;
  if (mod === 1) return 'inferno_juggernaut';
  if (mod === 2) return 'twin_rail_striders';
  return 'omega_core';
}

export interface ProtocolLevelInfo {
  level: number;
  desc: LocalizedText;
}

export const PROTOCOL_LEVELS: readonly ProtocolLevelInfo[] = [
  { level: 0, desc: { en: 'Standard Iron Protocol rules.', zh: '标准《铁血轮回》协议规则。' } },
  { level: 1, desc: { en: 'Elites appear more often on the map.', zh: '路线图上精英节点更多。' } },
  { level: 2, desc: { en: 'Enemies +15% HP, Bosses +20% HP.', zh: '敌军耐久 +15%，首领耐久 +20%。' } },
  { level: 3, desc: { en: 'Shop prices +20%.', zh: '黑市价格 +20%。' } },
  { level: 4, desc: { en: 'Base starts with 2 HP instead of 3.', zh: '基地初始耐久从 3 降为 2。' } },
  { level: 5, desc: { en: 'Elites have 2 affixes from Act 1.', zh: '第 1 战区起精英即带双词缀。' } },
  { level: 6, desc: { en: '+1 enemy on the field.', zh: '同屏敌军 +1。' } },
  { level: 7, desc: { en: 'Max Hull -1 and enemies +10% speed.', zh: '车体上限 -1，敌军移速 +10%。' } },
  { level: 8, desc: { en: 'Depots repair only 20% Hull.', zh: '修理厂只修复 20% 车体。' } },
  { level: 9, desc: { en: 'Bosses +25% HP and faster skills.', zh: '首领耐久再 +25% 且技能更快。' } },
  { level: 10, desc: { en: 'APEX: Bosses enrage earlier, +2 enemies on the field.', zh: '终极协议：首领更早狂暴，同屏敌军再 +2。' } },
];
