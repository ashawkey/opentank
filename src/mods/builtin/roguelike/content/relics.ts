import { AuxItem } from '../../../../data/constants';
import type { RelicDef } from '../types';

/**
 * Relic design rules:
 * - One sentence each: at most one condition + one effect.
 * - Stacking: `maxStacks` copies (default 1 = unique). Numeric `modifiers` add up per stack; relics with a
 *   special effect scale it per stack (`stackDesc`); drawback relics, aux cores and on/off effects stay unique.
 * - Boss relics are strong but always carry a drawback ("X, but Y"); Boss / Cursed reload changes use the
 *   separate multiplicative `reloadScalePct` so they are felt on top of gun levels and common relics.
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

    maxStacks: 3,  },
  {
    id: 'turbo_tracks',
    rarity: 'common',
    name: { en: 'Turbo Tracks', zh: '涡轮履带' },
    description: { en: 'Move speed +20%.', zh: '移动速度 +20%。' },
    visualKey: 'relic_turbo',
    modifiers: { maxSpeedPct: 20 },

    maxStacks: 3,  },
  {
    id: 'adrenaline_injector',
    rarity: 'common',
    name: { en: 'Adrenaline Injector', zh: '肾上腺注射器' },
    description: { en: 'After each kill, move speed +40% for 3s.', zh: '每次击杀后 3 秒内移动速度 +40%。' },
    visualKey: 'relic_adrenaline',
  },
  {
    id: 'high_velocity',
    rarity: 'common',
    name: { en: 'Hyper-Velocity Barrel', zh: '超高速身管' },
    description: { en: 'Shell speed +30%.', zh: '炮弹飞行速度 +30%。' },
    visualKey: 'relic_sight',
    modifiers: { bulletSpeedPct: 30 },

    maxStacks: 3,  },
  {
    id: 'extended_barrel',
    rarity: 'common',
    name: { en: 'Extended Barrel', zh: '加长身管' },
    description: { en: 'Main cannon range +35%.', zh: '主炮射程 +35%。' },
    visualKey: 'relic_extended_barrel',
    mainOnly: true,
    modifiers: { rangePct: 35 },

    maxStacks: 3,  },
  {
    id: 'quick_breech',
    rarity: 'common',
    name: { en: 'Quick-Release Breech', zh: '快拆炮闩' },
    description: { en: 'Main cannon reload -25%.', zh: '主炮装填 -25%。' },
    visualKey: 'relic_quick_breech',
    mainOnly: true,
    modifiers: { fireCooldownPct: -25 },

    maxStacks: 3,  },
  {
    id: 'ammo_scavenger',
    rarity: 'common',
    name: { en: 'Ammo Scavenger', zh: '弹药拾荒者' },
    description: { en: 'Kills restore +2 sub-weapon ammo.', zh: '每次击杀额外回复 2 发副武器弹药。' },
    visualKey: 'relic_scavenger',
    modifiers: { ammoRegenFlat: 2 },

    maxStacks: 3,  },
  {
    id: 'scrap_magnet',
    rarity: 'common',
    name: { en: 'Scrap Magnet', zh: '磁力拾取核心' },
    description: { en: 'Gold pickup radius doubled.', zh: '金币磁吸范围翻倍。' },
    visualKey: 'relic_magnet',
    modifiers: { magnetRadiusFlat: 96 },

    maxStacks: 2,  },
  {
    id: 'repair_nanites',
    rarity: 'common',
    name: { en: 'Repair Nanites', zh: '纳米修复虫' },
    description: { en: 'After a perfect battle, repair 1 Hull.', zh: '完美战斗（车体与基地无损）后修复 1 点车体。' },
    visualKey: 'relic_nanites',

    maxStacks: 2,
    stackDesc: { en: 'Each stack repairs +1 more Hull.', zh: '每层额外多修复 1 点车体。' },  },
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

    maxStacks: 3,
    stackDesc: { en: 'Each stack adds +1 reroll.', zh: '每层再多 1 次刷新。' },  },
  {
    id: 'bounty_ledger',
    rarity: 'common',
    name: { en: 'Bounty Ledger', zh: '赏金账簿' },
    description: { en: 'Red tanks drop double Gold.', zh: '红色坦克掉落双倍金币。' },
    visualKey: 'relic_bounty',

    maxStacks: 2,
    stackDesc: { en: 'Each stack adds another x1 Red-tank Gold.', zh: '每层红色坦克金币再 +1 倍。' },  },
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
  {
    id: 'medic_beacon',
    rarity: 'common',
    name: { en: 'Medic Beacon', zh: '战地医疗信标' },
    description: { en: 'Enemy Heart drop chance 5% → 10%.', zh: '敌军掉落黄心（+1 车体）的概率由 5% 提升至 10%。' },
    visualKey: 'relic_medic_beacon',

    maxStacks: 3,
    stackDesc: { en: 'Each stack adds +5% Heart drop chance.', zh: '每层黄心掉率再 +5%。' },  },

  {
    id: 'ricochet_alloy',
    rarity: 'common',
    name: { en: 'Ricochet Alloy', zh: '跳弹合金' },
    description: { en: 'Main cannon shells bounce off walls 1 more time.', zh: '主炮炮弹撞墙后多反弹 1 次。' },
    visualKey: 'relic_ricochet_alloy',
    maxStacks: 2,
    stackDesc: { en: 'Each stack adds +1 bounce.', zh: '每层再多反弹 1 次。' },
  },
  {
    id: 'extended_mag',
    rarity: 'common',
    name: { en: 'Extended Magazine', zh: '扩容弹鼓' },
    description: { en: 'Sub-weapon max ammo +50%.', zh: '副武器弹药上限 +50%。' },
    visualKey: 'relic_extended_mag',
    maxStacks: 2,
  },
  {
    id: 'scrap_crane',
    rarity: 'common',
    name: { en: 'Scrap Crane', zh: '废料吊车' },
    description: { en: 'Each won battle pays +15 Gold.', zh: '每场战斗胜利额外获得 15 金币。' },
    visualKey: 'relic_scrap_crane',
    maxStacks: 3,
  },
  {
    id: 'field_toolkit',
    rarity: 'common',
    name: { en: 'Field Toolkit', zh: '战地工具箱' },
    description: { en: 'Depot repairs restore +1 Hull.', zh: '修理厂维修额外修复 1 点车体。' },
    visualKey: 'relic_field_toolkit',
    maxStacks: 2,
  },

  // ---------- RARE ----------
  {
    id: 'autoloader',
    rarity: 'rare',
    name: { en: 'Autoloader', zh: '自动装填机' },
    description: { en: 'Every kill instantly reloads your cannon.', zh: '每次击杀立即完成装填。' },
    visualKey: 'relic_battery',
  },
  {
    id: 'breacher_warhead',
    rarity: 'rare',
    name: { en: 'Breacher Warhead', zh: '破墙弹头' },
    description: { en: 'Main cannon shells smash through brick without losing damage.', zh: '主炮炮弹一击粉碎砖墙并继续飞行，不损失伤害。' },
    visualKey: 'relic_breacher',
  },
  {
    id: 'pressure_chamber',
    rarity: 'rare',
    name: { en: 'Pressure Chamber', zh: '增压膛室' },
    description: { en: 'Every 3rd main cannon shot deals +1 damage (pierces).', zh: '每第 3 次主炮射击伤害 +1（可贯穿）。' },
    visualKey: 'relic_pressure_chamber',
    maxStacks: 2,
    stackDesc: { en: 'Each stack adds +1 damage.', zh: '每层伤害再 +1。' },
  },
  {
    id: 'hunter_protocol',
    rarity: 'rare',
    name: { en: 'Hunter Protocol', zh: '猎手协议' },
    description: { en: 'Hits on Elites and Bosses deal +1 damage.', zh: '对精英与首领的命中伤害 +1。' },
    visualKey: 'relic_hunter',
    maxStacks: 2,
    stackDesc: { en: 'Each stack adds +1 damage.', zh: '每层伤害再 +1。' },
  },
  {
    id: 'combo_feeder',
    rarity: 'rare',
    name: { en: 'Combo Feeder', zh: '连杀供弹' },
    description: { en: 'Each combo step cuts reload by 5% (up to -25%).', zh: '每层连杀使装填 -5%（最多 -25%）。' },
    visualKey: 'relic_combo_feeder',
  },
  {
    id: 'capacitor_cell',
    rarity: 'rare',
    name: { en: 'Shield Capacitor', zh: '护盾电容器' },
    description: { en: 'Max Shield +1.', zh: '护盾上限 +1（每场战斗开始时充满）。' },
    visualKey: 'relic_capacitor',
    modifiers: { maxShieldFlat: 1 },

    maxStacks: 3,  },
  {
    id: 'shield_regenerator',
    rarity: 'rare',
    name: { en: 'Aegis Dynamo', zh: '神盾发电机' },
    description: { en: 'After 8s without damage, recharge 1 Shield.', zh: '连续 8 秒未受伤时，恢复 1 层护盾。' },
    visualKey: 'relic_dynamo',

    maxStacks: 3,
    stackDesc: { en: 'Each stack shortens the delay by 2s.', zh: '每层等待时间缩短 2 秒。' },  },
  {
    id: 'shield_discharge',
    rarity: 'rare',
    name: { en: 'EMP Capacitor', zh: '电磁脉冲护盾' },
    description: { en: 'When your Shield breaks, freeze enemies for 3s.', zh: '护盾被击破时，冻结所有敌军 3 秒。' },
    visualKey: 'relic_emp_shield',
  },
  {
    id: 'cryo_capacitor',
    rarity: 'rare',
    name: { en: 'Cryo Capacitor', zh: '低温冻结电容' },
    description: { en: 'EMP Freeze pickups last 15s instead of 10s.', zh: '拾取电磁冻结时，冻结时间由 10 秒延长至 15 秒。' },
    visualKey: 'relic_cryo_capacitor',

    maxStacks: 2,
    stackDesc: { en: 'Each stack adds +5s.', zh: '每层再延长 5 秒。' },  },
  {
    id: 'shockwave_amplifier',
    rarity: 'rare',
    name: { en: 'Shockwave Amplifier', zh: '震荡增幅器' },
    description: { en: 'Shockwave pickups deal 10 damage instead of 5.', zh: '拾取全屏震荡（炸弹）时，伤害由 5 点提升至 10 点。' },
    visualKey: 'relic_shockwave_amp',

    maxStacks: 2,
    stackDesc: { en: 'Each stack adds +5 damage.', zh: '每层伤害再 +5。' },  },
  {
    id: 'aegis_extender',
    rarity: 'rare',
    name: { en: 'Aegis Extender', zh: '无敌延时线圈' },
    description: { en: 'Aegis pickups last 15s instead of 10s.', zh: '拾取无敌头盔时，无敌时间由 10 秒延长至 15 秒。' },
    visualKey: 'relic_aegis_extender',

    maxStacks: 2,
    stackDesc: { en: 'Each stack adds +5s.', zh: '每层再延长 5 秒。' },  },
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

    maxStacks: 2,
    stackDesc: { en: 'At max stacks shrapnel flies in all 4 directions.', zh: '满层时破片向四个方向射出。' },  },
  {
    id: 'static_sniper',
    rarity: 'rare',
    name: { en: 'Stabilized Bipod', zh: '稳态狙击架' },
    description: { en: 'After standing still 1s, your next hit deals +2 damage.', zh: '静止 1 秒后，下一次命中伤害 +2。' },
    visualKey: 'relic_bipod',

    maxStacks: 2,
    stackDesc: { en: 'Each stack adds +2 damage.', zh: '每层伤害再 +2。' },  },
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

    maxStacks: 3,
    stackDesc: { en: 'Each stack needs 1 fewer kill.', zh: '每层所需击杀数 -1。' },  },
  {
    id: 'salvage_plating',
    rarity: 'rare',
    name: { en: 'Crimson Salvage', zh: '猩红拆解核心' },
    description: { en: 'Killing an Elite repairs 1 Hull.', zh: '击杀精英时修复 1 点车体。' },
    visualKey: 'relic_crimson',

    maxStacks: 2,
    stackDesc: { en: 'Each stack repairs +1 more Hull.', zh: '每层额外多修复 1 点车体。' },  },
  {
    id: 'double_tap',
    rarity: 'rare',
    name: { en: 'Double-Tap Trigger', zh: '双击扳机' },
    description: { en: 'Every 4th main cannon shot fires again 0.12s later.', zh: '每第 4 次主炮射击会在 0.12 秒后再追加一轮。' },
    visualKey: 'relic_double_tap',

    maxStacks: 2,
    stackDesc: { en: 'At max stacks: every 3rd shot.', zh: '满层时改为每第 3 次射击。' },  },
  {
    id: 'sabot_rounds',
    rarity: 'rare',
    name: { en: 'Sabot Rounds', zh: '脱壳尾翼弹' },
    description: { en: 'Main cannon shell speed +60% and range +30%.', zh: '主炮弹速 +60%，射程 +30%。' },
    visualKey: 'relic_sabot',
    mainOnly: true,
    modifiers: { bulletSpeedPct: 60, rangePct: 30 },

    maxStacks: 2,  },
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
    id: 'boss_heavy_breech',
    rarity: 'boss',
    name: { en: 'Siege Breech', zh: '攻城炮闩' },
    description: { en: 'Main cannon damage +2 (pierces), but main cannon reload x1.3.', zh: '主炮伤害 +2（可贯穿），但主炮装填 ×1.3。' },
    visualKey: 'relic_heavy_breech',
    mainOnly: true,
    modifiers: { bulletLifeFlat: 2, reloadScalePct: 30 },
  },
  {
    id: 'boss_hyper_overclock',
    rarity: 'boss',
    name: { en: 'Chrono-Trigger Core', zh: '时序超频核心' },
    description: { en: 'All reloads x0.5, but Depots can no longer repair Hull.', zh: '所有武器装填 ×0.5，但修理厂无法再修复车体。' },
    visualKey: 'relic_boss_chrono',
    modifiers: { reloadScalePct: -50 },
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
    id: 'salvo_core',
    rarity: 'boss',
    name: { en: 'Salvo Core', zh: '齐射核心' },
    description: { en: 'Each main cannon shot fires 1 extra shell, but main cannon reload x1.25.', zh: '每次主炮射击追加 1 发炮弹，但主炮装填 ×1.25。' },
    visualKey: 'relic_salvo',
    mainOnly: true,
    modifiers: { reloadScalePct: 25 },
  },
  {
    id: 'auto_turret',
    rarity: 'boss',
    name: { en: 'Sentry Turret', zh: '自动哨戒炮塔' },
    description: { en: 'A turret shoots the nearest enemy every 1.5s, but move speed -20%.', zh: '炮塔每 1.5 秒自动射击最近的敌军，但移动速度 -20%。' },
    visualKey: 'relic_auto_turret',
    modifiers: { maxSpeedPct: -20 },
  },
  {
    id: 'aux_memory_sea',
    rarity: 'boss',
    name: { en: 'Memory of Sea Core', zh: '沧海记忆核心' },
    description: { en: 'Survive one fatal hit, then this core shatters.', zh: '抵挡一次致命伤害，随后此核心碎裂。' },
    visualKey: 'relic_aux_memory',
    grantsAux: AuxItem.MemoryOfSea,

    maxStacks: 2,
    stackDesc: { en: 'Each stack survives one more fatal hit.', zh: '每层可多抵挡一次致命伤害。' },  },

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
    id: 'cursed_sawn_off',
    rarity: 'cursed',
    name: { en: 'Sawn-Off Barrel', zh: '【诅咒】锯短炮管' },
    description: { en: 'Main cannon reload x0.65, but main cannon range -45%.', zh: '主炮装填 ×0.65，但主炮射程 -45%。' },
    visualKey: 'relic_sawn_off',
    mainOnly: true,
    modifiers: { reloadScalePct: -35, rangePct: -45 },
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
    description: { en: 'All reloads x0.7, but you can never have Shields.', zh: '所有武器装填 ×0.7，但永远无法拥有护盾。' },
    visualKey: 'relic_berserk',
    modifiers: { reloadScalePct: -30 },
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

export function getRelicMaxStacks(def: RelicDef): number {
  return def.maxStacks ?? 1;
}
