import type { RelicDef } from '../../types';

/**
 * Signature Boss relics: each Act Boss (BossBehavior.rewardRelic) always offers its own in the boss reward
 * (they can also show up in any Boss draft). Effects live in systems/signatureRelics.ts (+ the damage
 * pipeline in index.ts for Glacier Heart).
 */
export const BOSS_SIGNATURE_RELICS: readonly RelicDef[] = [
  {
    id: 'sig_inferno_core',
    rarity: 'boss',
    name: { en: 'Inferno Core', zh: '焦土核心' },
    description: { en: 'Every kill sets a 3x3 blaze on the wreck, but Max Hull -1.', zh: '每次击杀在残骸处燃起 3×3 烈火，但车体上限 -1。' },
    visualKey: 'relic_sig_inferno_core',
    modifiers: { maxHullFlat: -1 },
    tags: ['fire'],
  },
  {
    id: 'sig_twin_coil',
    rarity: 'boss',
    name: { en: 'Twin Rail Coil', zh: '双子磁轨线圈' },
    description: { en: 'Sub-weapon shots fire a twin shell alongside, but main cannon reload x1.2.', zh: '副武器射击时并排追加 1 发同款炮弹，但主炮装填 ×1.2。' },
    visualKey: 'relic_sig_twin_coil',
    mainOnly: true,
    modifiers: { reloadScalePct: 20 },
    tags: ['ammo'],
  },
  {
    id: 'sig_omega_reactor',
    rarity: 'boss',
    name: { en: 'Omega Reactor', zh: '欧米茄反应堆' },
    description: { en: 'Every 4th kill fires a 4-way AP nova from your tank, but Max Hull -1.', zh: '每第 4 次击杀从车身向四方射出穿甲弹，但车体上限 -1。' },
    visualKey: 'relic_sig_omega_reactor',
    modifiers: { maxHullFlat: -1 },
    tags: ['damage'],
  },
  {
    id: 'sig_queen_crown',
    rarity: 'boss',
    name: { en: "Queen's Crown", zh: '女王雷冠' },
    description: { en: 'Every 6s a ring of 4 mines forms around you, but move speed -15%.', zh: '每 6 秒在身边布下一圈 4 枚地雷，但移动速度 -15%。' },
    visualKey: 'relic_sig_queen_crown',
    modifiers: { maxSpeedPct: -15 },
    tags: ['mines'],
  },
  {
    id: 'sig_crusher_plow',
    rarity: 'boss',
    name: { en: 'Siege Plow', zh: '攻城犁铲' },
    description: { en: 'Your tank plows straight through brick walls, but main cannon range -25%.', zh: '坦克可直接碾碎砖墙前进，但主炮射程 -25%。' },
    visualKey: 'relic_sig_crusher_plow',
    mainOnly: true,
    modifiers: { rangePct: -25 },
    tags: ['speed'],
  },
  {
    id: 'sig_hive_swarm',
    rarity: 'boss',
    name: { en: 'Hive Swarm', zh: '蜂巢虫群' },
    description: { en: 'Each kill launches a drone that strikes the nearest enemy, but Max Hull -1.', zh: '每次击杀放出一架无人机打击最近的敌军，但车体上限 -1。' },
    visualKey: 'relic_sig_hive_swarm',
    modifiers: { maxHullFlat: -1 },
    tags: ['combo'],
  },
  {
    id: 'sig_glacier_heart',
    rarity: 'boss',
    name: { en: 'Glacier Heart', zh: '冰川之心' },
    description: { en: 'Your hits permanently slow non-boss enemies, but move speed -15%.', zh: '你的命中会永久减速非首领敌军，但移动速度 -15%。' },
    visualKey: 'relic_sig_glacier_heart',
    modifiers: { maxSpeedPct: -15 },
    tags: ['elite'],
  },
  {
    id: 'sig_mirror_lens',
    rarity: 'boss',
    name: { en: 'Mirror Lens', zh: '镜像透镜' },
    description: { en: 'Each main cannon shot also fires a shell backward, but main cannon reload x1.15.', zh: '每次主炮射击同时向后方发射 1 发炮弹，但主炮装填 ×1.15。' },
    visualKey: 'relic_sig_mirror_lens',
    mainOnly: true,
    modifiers: { reloadScalePct: 15 },
    tags: ['reload'],
  },
];
