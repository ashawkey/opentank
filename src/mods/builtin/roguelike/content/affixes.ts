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
};

export const ELITE_AFFIX_LIST: readonly EliteAffixId[] = [
  'haste',
  'armored',
  'volatile',
  'sapper',
  'commander',
  'splitter',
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
    baseHp: 38,
    accentColor: '#fb923c',
  },
  twin_rail_striders: {
    id: 'twin_rail_striders',
    act: 2,
    name: { en: 'TWIN RAIL-STRIDERS', zh: '磁暴双子' },
    subtitle: { en: 'Act II Synchronized Sniper & Aegis', zh: '第二战区 · 磁轨狙击与神盾联队' },
    baseHp: 28, // Each of the two bosses!
    accentColor: '#38bdf8',
  },
  omega_core: {
    id: 'omega_core',
    act: 3,
    name: { en: 'OMEGA COMMAND CORE', zh: '钢铁核心·欧米茄' },
    subtitle: { en: 'Final Sovereign AI Tank', zh: '终局战区 · 机械主宰核心' },
    baseHp: 64,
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
  { level: 1, desc: { en: 'Elites appear more frequently on the Sector Map.', zh: '战区地图上精英节点密度提升。' } },
  { level: 2, desc: { en: 'Enemies have +15% max HP (Bosses +20%).', zh: '敌军耐久 +15%（首领 +20%）。' } },
  { level: 3, desc: { en: 'Black Market prices increased by +20%.', zh: '战地黑市所有商品涨价 20%。' } },
  { level: 4, desc: { en: 'Start each run with -2 Base Flag Max HP.', zh: '开局基地耐久上限 -2。' } },
  { level: 5, desc: { en: 'Elites spawn with 2 affixes starting in Act 1.', zh: '第 1 战区起精英即携带双词缀。' } },
  { level: 6, desc: { en: 'Max concurrent enemies on field +1.', zh: '战场同屏敌军数量上限 +1。' } },
  { level: 7, desc: { en: 'Start runs with -1 starting Armor and +10% enemy speed.', zh: '开局初始装甲 -1，敌军移速 +10%。' } },
  { level: 8, desc: { en: 'Repair Depot healing reduced by 25%.', zh: '修理厂装甲修复量降低 25%。' } },
  { level: 9, desc: { en: 'Bosses gain +25% HP and faster skill cycles.', zh: '战区首领耐久再 +25% 且技能循环加快。' } },
  { level: 10, desc: { en: 'APEX PROTOCOL: All bosses enrage earlier & +2 concurrent enemies.', zh: '终极协议：所有首领更早狂暴，同屏敌军上限再 +2。' } },
];
