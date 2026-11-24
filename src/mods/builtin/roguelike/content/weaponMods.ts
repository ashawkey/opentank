import { WeaponType } from '../../../../data/constants';
import type { WeaponModDef } from '../types';

export const WEAPON_MODS: readonly WeaponModDef[] = [
  // ---------- NORMAL CANNON MODS (8) ----------
  {
    id: 'twin_barrel',
    slot: 'normal',
    rarity: 'rare',
    tags: ['normal', 'rapid'],
    name: { en: 'Twin Barrel', zh: '双联炮管' },
    descLv1: {
      en: 'Normal cannon fires 2 parallel shells per shot.',
      zh: '主炮每次开火同时发射 2 发平行炮弹。',
    },
    descLv2: {
      en: 'FORGED+: Fires 3 shells in a tight fan spread (+12% fire rate).',
      zh: '锻造+：主炮齐射 3 发微扇形炮弹，且射速 +12%。',
    },
    visualKey: 'mod_twin_barrel',
    modifiersLv1: { maxSlotsFlat: 8 },
    modifiersLv2: { maxSlotsFlat: 16, fireCooldownPct: -12 },
  },
  {
    id: 'tungsten_core',
    slot: 'normal',
    rarity: 'common',
    tags: ['normal', 'ap'],
    name: { en: 'Tungsten Core', zh: '穿甲钨芯' },
    descLv1: {
      en: 'Normal shots gain +2 bullet life (1-shots full bricks & pierces light tanks).',
      zh: '主炮贯穿耐久 +2（一发碎全砖，可穿透轻坦）。',
    },
    descLv2: {
      en: 'FORGED+: +5 bullet life (breaks Iron walls!) and +1 bonus damage.',
      zh: '锻造+：主炮贯穿耐久 +5（可直接轰碎铁墙！）且伤害 +1。',
    },
    visualKey: 'mod_tungsten_core',
    modifiersLv1: { bulletLifeFlat: 2 },
    modifiersLv2: { bulletLifeFlat: 5, damageFlat: 1 },
  },
  {
    id: 'ricochet_rifling',
    slot: 'normal',
    rarity: 'rare',
    tags: ['normal', 'mobility'],
    name: { en: 'Ricochet Rifling', zh: '跳弹膛线' },
    descLv1: {
      en: 'Normal shells bounce off solid walls 1 time instead of shattering.',
      zh: '主炮命中坚固墙壁后反弹折返 1 次而非立即销毁。',
    },
    descLv2: {
      en: 'FORGED+: Bounces up to 2 times and gains +25% bullet speed.',
      zh: '锻造+：最多反弹 2 次，弹速提升 25%。',
    },
    visualKey: 'mod_ricochet',
    modifiersLv1: { bulletSpeedPct: 10 },
    modifiersLv2: { bulletSpeedPct: 25 },
  },
  {
    id: 'explosive_fuse',
    slot: 'normal',
    rarity: 'epic',
    tags: ['normal', 'explose'],
    name: { en: 'HE Micro-Fuse', zh: '高爆微型引信' },
    descLv1: {
      en: 'Normal cannon kills trigger a LV0 raycasted blast on the wreck.',
      zh: '主炮击毁敌军时，在目标位置触发一次微型射线爆炸。',
    },
    descLv2: {
      en: 'FORGED+: Normal shells detonate on ANY impact (0.5s CD) with LV1 blast.',
      zh: '锻造+：主炮任意命中即可引发 LV1 爆炸（0.5 秒冷却）。',
    },
    visualKey: 'mod_he_fuse',
  },
  {
    id: 'incendiary_tip',
    slot: 'normal',
    rarity: 'common',
    tags: ['normal', 'fire'],
    name: { en: 'Incendiary Tip', zh: '炙热燃烧弹头' },
    descLv1: {
      en: 'Normal cannon impacts ignite 1 tile of friendly yellow fire.',
      zh: '主炮落点点燃 1 格友军火焰，可引燃草丛。',
    },
    descLv2: {
      en: 'FORGED+: Ignites a 5-tile flame cross and adds +10% crit chance.',
      zh: '锻造+：落点点燃十字 5 格火焰，并附加 +10% 暴击率。',
    },
    visualKey: 'mod_incendiary',
    modifiersLv2: { critChancePct: 10 },
  },
  {
    id: 'rapid_breech',
    slot: 'normal',
    rarity: 'common',
    tags: ['normal', 'rapid'],
    name: { en: 'Autoloader Breech', zh: '速射装填机' },
    descLv1: {
      en: 'Reduces fire cooldown by 20% and adds +8 bullet slot capacity.',
      zh: '装填冷却缩短 20%，同屏弹槽上限 +8。',
    },
    descLv2: {
      en: 'FORGED+: Fire cooldown -34%, bullet slots +16, bullet speed +15%.',
      zh: '锻造+：装填冷却缩短 34%，弹槽上限 +16，弹速 +15%。',
    },
    visualKey: 'mod_breech',
    modifiersLv1: { fireCooldownPct: -20, maxSlotsFlat: 8 },
    modifiersLv2: { fireCooldownPct: -34, maxSlotsFlat: 16, bulletSpeedPct: 15 },
  },
  {
    id: 'high_velocity',
    slot: 'normal',
    rarity: 'common',
    tags: ['normal', 'ap'],
    name: { en: 'Hyper-Velocity Barrel', zh: '超高速身管' },
    descLv1: {
      en: '+30% bullet speed and +15% critical hit chance.',
      zh: '炮弹飞行速度 +30%，暴击率 +15%。',
    },
    descLv2: {
      en: 'FORGED+: +50% bullet speed, +25% crit chance, +35% crit damage.',
      zh: '锻造+：弹速 +50%，暴击率 +25%，暴击伤害 +35%。',
    },
    visualKey: 'mod_velocity',
    modifiersLv1: { bulletSpeedPct: 30, critChancePct: 15 },
    modifiersLv2: { bulletSpeedPct: 50, critChancePct: 25, critDamagePct: 35 },
  },
  {
    id: 'vampire_shell',
    slot: 'normal',
    rarity: 'rare',
    tags: ['normal', 'shield'],
    name: { en: 'Siphon Rounds', zh: '虹吸能量弹' },
    descLv1: {
      en: 'Every 6 enemy kills restores +1 Energy Shield.',
      zh: '每击杀 6 台敌军回复 1 点能量护盾。',
    },
    descLv2: {
      en: 'FORGED+: Every 3 enemy kills restores +1 Energy Shield (+1 max shield).',
      zh: '锻造+：每击杀 3 台敌军回复 1 点护盾，护盾上限 +1。',
    },
    visualKey: 'mod_siphon',
    modifiersLv2: { maxShieldFlat: 1 },
  },

  // ---------- SPECIAL WEAPON MODS (8) ----------
  {
    id: 'overclock_mag',
    slot: 'special',
    rarity: 'common',
    tags: ['rapid', 'ap', 'fire', 'explose', 'mine'],
    name: { en: 'Overclock Magazine', zh: '超频弹药舱' },
    descLv1: {
      en: 'Kills restore +2 extra Special ammo; 25% chance to fire Special free.',
      zh: '击杀额外回复 +2 特武弹药，25% 概率开火不耗弹。',
    },
    descLv2: {
      en: 'FORGED+: Kills restore +4 Special ammo; 45% free-shot chance.',
      zh: '锻造+：击杀额外回复 +4 特武弹药，45% 概率免费开火。',
    },
    visualKey: 'mod_overclock_mag',
    modifiersLv1: { ammoRegenFlat: 2 },
    modifiersLv2: { ammoRegenFlat: 4 },
  },
  {
    id: 'rapid_storm',
    slot: 'special',
    rarity: 'rare',
    tags: ['rapid'],
    weaponFilter: [WeaponType.Rapid],
    name: { en: 'Bullet Storm', zh: '金属风暴' },
    descLv1: {
      en: 'Rapid Gun fires +1 angled tracer per volley and -15% cooldown.',
      zh: '连发炮每次额外追加 1 发斜向曳光弹，且冷却 -15%。',
    },
    descLv2: {
      en: 'FORGED+: Fires +2 angled tracers per volley and -28% cooldown.',
      zh: '锻造+：连发炮每次额外追加 2 发斜向弹幕，冷却 -28%。',
    },
    visualKey: 'mod_rapid_storm',
    modifiersLv1: { fireCooldownPct: -15, maxSlotsFlat: 12 },
    modifiersLv2: { fireCooldownPct: -28, maxSlotsFlat: 24 },
  },
  {
    id: 'railgun_coil',
    slot: 'special',
    rarity: 'epic',
    tags: ['ap'],
    weaponFilter: [WeaponType.Armor],
    name: { en: 'Railgun Accelerator', zh: '磁轨加速线圈' },
    descLv1: {
      en: 'AP Gun gains +65% velocity, +4 bullet life, and +25% damage.',
      zh: '穿甲炮弹速 +65%，贯穿耐久 +4，全伤害 +25%。',
    },
    descLv2: {
      en: 'FORGED+: +100% velocity, +8 bullet life, +50% damage & leaves shockwave.',
      zh: '锻造+：弹速翻倍，贯穿 +8，伤害 +50%，并伴随爆裂冲击波。',
    },
    visualKey: 'mod_railgun',
    modifiersLv1: { bulletSpeedPct: 65, bulletLifeFlat: 4, damageMultPct: 25 },
    modifiersLv2: { bulletSpeedPct: 100, bulletLifeFlat: 8, damageMultPct: 50 },
  },
  {
    id: 'cluster_warhead',
    slot: 'special',
    rarity: 'rare',
    tags: ['explose'],
    weaponFilter: [WeaponType.Explose],
    name: { en: 'Cluster Warhead', zh: '集束高爆弹头' },
    descLv1: {
      en: 'Explose shells leave burning flames in the blast center and +15% damage.',
      zh: '爆破弹引爆后在中心残留灼烧火焰区，且伤害 +15%。',
    },
    descLv2: {
      en: 'FORGED+: Triggers a secondary echo blast after 0.35s (+30% damage).',
      zh: '锻造+：0.35 秒后触发二次连锁回响爆炸，伤害 +30%。',
    },
    visualKey: 'mod_cluster',
    modifiersLv1: { damageMultPct: 15 },
    modifiersLv2: { damageMultPct: 30 },
  },
  {
    id: 'napalm_gel',
    slot: 'special',
    rarity: 'rare',
    tags: ['fire'],
    weaponFilter: [WeaponType.Fire],
    name: { en: 'Napalm Gel', zh: '凝固汽油弹' },
    descLv1: {
      en: 'Fire Gun shots ignite an extended flame trail and grant +20% damage.',
      zh: '燃烧弹覆盖范围扩大并延长火海持续时间，伤害 +20%。',
    },
    descLv2: {
      en: 'FORGED+: Fire impacts also trigger LV1 blast on enemies (+35% damage).',
      zh: '锻造+：燃烧弹命中附带一次 LV1 热浪爆破，伤害 +35%。',
    },
    visualKey: 'mod_napalm',
    modifiersLv1: { damageMultPct: 20 },
    modifiersLv2: { damageMultPct: 35 },
  },
  {
    id: 'bouncing_mines',
    slot: 'special',
    rarity: 'rare',
    tags: ['mine'],
    weaponFilter: [WeaponType.Mine],
    name: { en: 'Orbital Launch Mines', zh: '高能弹射跳雷' },
    descLv1: {
      en: 'All player mines upgrade to LV3 launch power (spins enemies skyward!).',
      zh: '所有玩家地雷强制升级为 LV3 击飞地雷（将敌坦炸飞旋转！）。',
    },
    descLv2: {
      en: 'FORGED+: Launches enemies AND drops a ring of friendly fire on detonation.',
      zh: '锻造+：LV3 击飞的同时在引爆点生成一圈友军火环。',
    },
    visualKey: 'mod_mines',
    modifiersLv1: { damageMultPct: 15 },
    modifiersLv2: { damageMultPct: 30 },
  },
  {
    id: 'shrapnel_pierce',
    slot: 'special',
    rarity: 'rare',
    tags: ['ap', 'explose', 'rapid'],
    name: { en: 'Shrapnel Core', zh: '碎裂破片核心' },
    descLv1: {
      en: 'Special weapon kills burst 2 perpendicular shrapnel shots.',
      zh: '特武击杀目标时向两侧迸射 2 发垂直破片炮弹。',
    },
    descLv2: {
      en: 'FORGED+: Bursts 4 cardinal shrapnel shots with +2 bullet life.',
      zh: '锻造+：击杀时向四面八方迸射 4 发强力穿甲破片。',
    },
    visualKey: 'mod_shrapnel',
  },
  {
    id: 'heavy_ordinance',
    slot: 'special',
    rarity: 'common',
    tags: ['ap', 'explose', 'fire', 'rapid', 'mine'],
    name: { en: 'Heavy Ordnance', zh: '重型装药' },
    descLv1: {
      en: '+25% overall damage and +10% critical hit chance.',
      zh: '全伤害提升 25%，暴击率 +10%。',
    },
    descLv2: {
      en: 'FORGED+: +45% overall damage and +20% critical hit chance.',
      zh: '锻造+：全伤害提升 45%，暴击率 +20%。',
    },
    visualKey: 'mod_ordnance',
    modifiersLv1: { damageMultPct: 25, critChancePct: 10 },
    modifiersLv2: { damageMultPct: 45, critChancePct: 20 },
  },
];

export const WEAPON_MOD_MAP: Readonly<Record<string, WeaponModDef>> = Object.fromEntries(
  WEAPON_MODS.map((m) => [m.id, m])
);

export function getWeaponModDef(id: string): WeaponModDef | undefined {
  return WEAPON_MOD_MAP[id];
}
