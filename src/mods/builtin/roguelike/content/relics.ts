import { AuxItem } from '../../../../data/constants';
import type { RelicDef } from '../types';

/**
 * Relic design rules:
 * - Relics never stack (each id can be owned once).
 * - One sentence each: at most one condition + one effect.
 * - Boss relics are strong but always carry a drawback ("X, but Y").
 * - Cursed relics only come from events.
 * Icons live in RlGlyphs.png (scripts/gen_rl_icons.py), keyed by relic id.
 */
export const RELICS: readonly RelicDef[] = [
  // ---------- COMMON ----------
  {
    id: 'reactive_armor',
    rarity: 'common',
    name: { en: 'Reactive Plating', zh: '反应装甲板' },
    description: { en: 'Max Hull +1.', zh: '车体上限 +1。' },
    visualKey: 'relic_reactive_armor',
    modifiers: { maxHullFlat: 1 },
  },
  {
    id: 'turbo_tracks',
    rarity: 'common',
    name: { en: 'Turbo Tracks', zh: '涡轮履带' },
    description: { en: 'Move speed +20%.', zh: '移动速度 +20%。' },
    visualKey: 'relic_turbo',
    modifiers: { maxSpeedPct: 20 },
  },
  {
    id: 'adrenaline_injector',
    rarity: 'common',
    name: { en: 'Adrenaline Injector', zh: '肾上腺注射器' },
    description: { en: 'After each kill, move speed +40% for 3s.', zh: '每次击杀后 3 秒内移动速度 +40%。' },
    visualKey: 'relic_adrenaline',
  },
  {
    id: 'autoloader',
    rarity: 'common',
    name: { en: 'Autoloader', zh: '自动装填机' },
    description: { en: 'Fire cooldown -15%.', zh: '所有武器装填冷却 -15%。' },
    visualKey: 'relic_battery',
    modifiers: { fireCooldownPct: -15 },
  },
  {
    id: 'high_velocity',
    rarity: 'common',
    name: { en: 'Hyper-Velocity Barrel', zh: '超高速身管' },
    description: { en: 'Shell speed +30%.', zh: '炮弹飞行速度 +30%。' },
    visualKey: 'relic_sight',
    modifiers: { bulletSpeedPct: 30 },
  },
  {
    id: 'ammo_scavenger',
    rarity: 'common',
    name: { en: 'Ammo Scavenger', zh: '弹药拾荒者' },
    description: { en: 'Kills restore +2 sub-weapon ammo.', zh: '每次击杀额外回复 2 发副武器弹药。' },
    visualKey: 'relic_scavenger',
    modifiers: { ammoRegenFlat: 2 },
  },
  {
    id: 'scrap_magnet',
    rarity: 'common',
    name: { en: 'Scrap Magnet', zh: '磁力拾取核心' },
    description: { en: 'Gold pickup radius doubled.', zh: '金币磁吸范围翻倍。' },
    visualKey: 'relic_magnet',
    modifiers: { magnetRadiusFlat: 96 },
  },
  {
    id: 'repair_nanites',
    rarity: 'common',
    name: { en: 'Repair Nanites', zh: '纳米修复虫' },
    description: { en: 'After a perfect battle, repair 1 Hull.', zh: '完美战斗（车体与基地无损）后修复 1 点车体。' },
    visualKey: 'relic_nanites',
  },
  {
    id: 'incendiary_tip',
    rarity: 'common',
    name: { en: 'Incendiary Tip', zh: '燃烧弹头' },
    description: { en: 'Main cannon impacts ignite 1 tile.', zh: '主炮落点点燃 1 格火焰。' },
    visualKey: 'relic_accelerant',
  },
  {
    id: 'asbestos_plating',
    rarity: 'common',
    name: { en: 'Thermal Insulation', zh: '耐热隔绝甲' },
    description: { en: 'Immune to fire damage.', zh: '免疫火焰伤害。' },
    visualKey: 'relic_asbestos',
  },
  {
    id: 'tactical_blueprint',
    rarity: 'common',
    name: { en: 'Quartermaster Voucher', zh: '军需官折扣券' },
    description: { en: '+1 reroll on every battle reward.', zh: '每次战后奖励可多刷新 1 次。' },
    visualKey: 'relic_voucher',
  },
  {
    id: 'bounty_ledger',
    rarity: 'common',
    name: { en: 'Bounty Ledger', zh: '赏金账簿' },
    description: { en: 'Red tanks drop double Gold.', zh: '红色坦克掉落双倍金币。' },
    visualKey: 'relic_bounty',
  },
  {
    id: 'aux_amphi',
    rarity: 'common',
    name: { en: 'AmphiTank Core', zh: '两栖推进核心' },
    description: { en: 'Drive across water.', zh: '可以在水面上行驶。' },
    visualKey: 'relic_aux_amphi',
    grantsAux: AuxItem.AmphiTank,
  },
  {
    id: 'aux_antiskid',
    rarity: 'common',
    name: { en: 'AntiSkid Core', zh: '防滑扫雷核心' },
    description: { en: 'No sliding on ice; immune to small mines.', zh: '冰面不打滑，免疫小型地雷。' },
    visualKey: 'relic_aux_antiskid',
    grantsAux: AuxItem.AntiSkid,
  },

  // ---------- RARE ----------
  {
    id: 'capacitor_cell',
    rarity: 'rare',
    name: { en: 'Shield Capacitor', zh: '护盾电容器' },
    description: { en: 'Max Shield +1.', zh: '护盾上限 +1（每场战斗开始时充满）。' },
    visualKey: 'relic_capacitor',
    modifiers: { maxShieldFlat: 1 },
  },
  {
    id: 'shield_regenerator',
    rarity: 'rare',
    name: { en: 'Aegis Dynamo', zh: '神盾发电机' },
    description: { en: 'After 8s without damage, recharge 1 Shield.', zh: '连续 8 秒未受伤时，恢复 1 层护盾。' },
    visualKey: 'relic_dynamo',
  },
  {
    id: 'shield_discharge',
    rarity: 'rare',
    name: { en: 'EMP Capacitor', zh: '电磁脉冲护盾' },
    description: { en: 'When your Shield breaks, freeze enemies for 3s.', zh: '护盾被击破时，冻结所有敌军 3 秒。' },
    visualKey: 'relic_emp_shield',
  },
  {
    id: 'aux_moon_shield',
    rarity: 'rare',
    name: { en: 'Shield of Moon Core', zh: '月之护盾核心' },
    description: { en: 'Block shots and blasts from the front.', zh: '格挡来自正前方的子弹与爆炸。' },
    visualKey: 'relic_aux_moon',
    grantsAux: AuxItem.ShieldOfMoon,
  },
  {
    id: 'explosive_fuse',
    rarity: 'rare',
    name: { en: 'HE Fuse', zh: '高爆引信' },
    description: { en: 'Main cannon kills cause a small blast.', zh: '主炮击杀敌军时引发一次小型爆炸。' },
    visualKey: 'relic_chain',
  },
  {
    id: 'shrapnel_pierce',
    rarity: 'rare',
    name: { en: 'Shrapnel Core', zh: '碎裂破片核心' },
    description: { en: 'Sub-weapon kills fire 2 shrapnel shots sideways.', zh: '副武器击杀时向两侧射出 2 发破片。' },
    visualKey: 'relic_penetrator',
  },
  {
    id: 'static_sniper',
    rarity: 'rare',
    name: { en: 'Stabilized Bipod', zh: '稳态狙击架' },
    description: { en: 'After standing still 1s, your next hit deals +2 damage.', zh: '静止 1 秒后，下一次命中伤害 +2。' },
    visualKey: 'relic_bipod',
  },
  {
    id: 'pyro_detonator',
    rarity: 'rare',
    name: { en: 'Thermobaric Resonator', zh: '温压共振引爆器' },
    description: { en: 'Enemies killed near fire explode.', zh: '在火焰附近被击毁的敌军会爆炸。' },
    visualKey: 'relic_thermobaric',
  },
  {
    id: 'gyro_stabilizer',
    rarity: 'rare',
    name: { en: 'Gyro Stabilizer', zh: '陀螺稳定仪' },
    description: { en: 'While reloading, move speed +30%.', zh: '装填期间移动速度 +30%。' },
    visualKey: 'relic_gyro',
  },
  {
    id: 'mine_magnetizer',
    rarity: 'rare',
    name: { en: 'Seismic Detonator', zh: '震荡地雷增幅器' },
    description: { en: 'Every 5th kill leaves a mine on the wreck.', zh: '每第 5 次击杀在残骸处留下一枚地雷。' },
    visualKey: 'relic_seismic',
  },
  {
    id: 'salvage_plating',
    rarity: 'rare',
    name: { en: 'Crimson Salvage', zh: '猩红拆解核心' },
    description: { en: 'Killing an Elite repairs 1 Hull.', zh: '击杀精英时修复 1 点车体。' },
    visualKey: 'relic_crimson',
  },
  {
    id: 'flag_turret',
    rarity: 'rare',
    name: { en: 'Base Auto-Turret', zh: '基地自动炮塔' },
    description: { en: 'The base shoots the nearest enemy every 4s.', zh: '基地每 4 秒朝最近的敌军发射一发穿甲弹。' },
    visualKey: 'flag_turret',
  },
  {
    id: 'flag_auto_iron',
    rarity: 'rare',
    name: { en: 'Emergency Bunker', zh: '紧急铁壁护圈' },
    description: { en: 'The first base hit each battle raises steel walls.', zh: '每场战斗基地首次受击时，自动升起钢墙。' },
    visualKey: 'flag_iron',
  },

  // ---------- BOSS (strong, with a drawback) ----------
  {
    id: 'kinetic_penetrator',
    rarity: 'boss',
    name: { en: 'Kinetic Penetrator', zh: '动能贯穿弹芯' },
    description: { en: 'All shells deal +1 damage and pierce, but shop prices +25%.', zh: '所有炮弹伤害与贯穿 +1，但商店价格 +25%。' },
    visualKey: 'relic_penetrator',
    modifiers: { bulletLifeFlat: 1 },
  },
  {
    id: 'boss_hyper_overclock',
    rarity: 'boss',
    name: { en: 'Chrono-Trigger Core', zh: '时序超频核心' },
    description: { en: 'Fire cooldown -30%, but Depots can no longer repair Hull.', zh: '装填冷却 -30%，但修理厂无法再修复车体。' },
    visualKey: 'relic_boss_chrono',
    modifiers: { fireCooldownPct: -30 },
  },
  {
    id: 'boss_orbital_strike',
    rarity: 'boss',
    name: { en: 'Orbital Beacon', zh: '轨道轰炸信标' },
    description: { en: 'An airstrike hits a random enemy every 10s, but base max HP -1.', zh: '每 10 秒轰炸一名随机敌军，但基地耐久上限 -1。' },
    visualKey: 'relic_boss_orbital',
  },
  {
    id: 'boss_modular_turret',
    rarity: 'boss',
    name: { en: 'Modular Turret', zh: '模块化炮塔' },
    description: { en: 'Both weapons +1 level, but Max Hull -1.', zh: '主炮与副武器各 +1 级，但车体上限 -1。' },
    visualKey: 'relic_boss_slots',
    modifiers: { maxHullFlat: -1 },
  },
  {
    id: 'boss_overdrive_engine',
    rarity: 'boss',
    name: { en: 'Overdrive Engine', zh: '超驰引擎' },
    description: { en: 'Move speed +50%, but Max Hull -1.', zh: '移动速度 +50%，但车体上限 -1。' },
    visualKey: 'relic_boss_overdrive',
    modifiers: { maxSpeedPct: 50, maxHullFlat: -1 },
  },
  {
    id: 'aux_memory_sea',
    rarity: 'boss',
    name: { en: 'Memory of Sea Core', zh: '沧海记忆核心' },
    description: { en: 'Survive one fatal hit, then this core shatters.', zh: '抵挡一次致命伤害，随后此核心碎裂。' },
    visualKey: 'relic_aux_memory',
    grantsAux: AuxItem.MemoryOfSea,
  },

  // ---------- CURSED (events only) ----------
  {
    id: 'cursed_glass_cannon',
    rarity: 'cursed',
    name: { en: 'Glass Cannon Protocol', zh: '【诅咒】玻璃大炮' },
    description: { en: 'All shells deal +1 damage and pierce, but Max Hull is capped at 3.', zh: '所有炮弹伤害与贯穿 +1，但车体上限锁定为 3。' },
    visualKey: 'relic_glass_cannon',
    modifiers: { bulletLifeFlat: 1 },
  },
  {
    id: 'cursed_blood_gold',
    rarity: 'cursed',
    name: { en: 'Blood Debt Contract', zh: '【诅咒】血债契约' },
    description: { en: 'Gold +50%, but 2 more enemies on the field.', zh: '金币收益 +50%，但同屏敌军 +2。' },
    visualKey: 'relic_blood_debt',
    modifiers: { goldMultPct: 50 },
  },
  {
    id: 'cursed_berserk_engine',
    rarity: 'cursed',
    name: { en: 'Unstable Overcharger', zh: '【诅咒】失控过载器' },
    description: { en: 'Fire cooldown -25%, but you can never have Shields.', zh: '装填冷却 -25%，但永远无法拥有护盾。' },
    visualKey: 'relic_berserk',
    modifiers: { fireCooldownPct: -25 },
  },
  {
    id: 'cursed_lead_tracks',
    rarity: 'cursed',
    name: { en: 'Lead-Lined Tracks', zh: '【诅咒】灌铅履带' },
    description: { en: 'Max Hull +2, but move speed -30%.', zh: '车体上限 +2，但移动速度 -30%。' },
    visualKey: 'relic_lead_tracks',
    modifiers: { maxHullFlat: 2, maxSpeedPct: -30 },
  },
];

export const RELIC_MAP: Readonly<Record<string, RelicDef>> = Object.fromEntries(
  RELICS.map((r) => [r.id, r])
);

export function getRelicDef(id: string): RelicDef | undefined {
  return RELIC_MAP[id];
}
