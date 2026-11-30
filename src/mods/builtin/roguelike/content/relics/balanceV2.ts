import type { RelicDef } from '../../types';

/**
 * Balance v2 relics: magazine system (Enter the Gungeon style) and the Mortar sub-weapon.
 * Glyphs come from scripts/rl_glyphs/balance_v2.py.
 */
export const BALANCE_V2_RELICS: readonly RelicDef[] = [
  {
    id: 'extended_drum',
    rarity: 'common',
    name: { en: 'Extended Drum', zh: '扩容弹鼓' },
    description: { en: 'Main cannon magazine +2 rounds.', zh: '主炮弹匣 +2 发。' },
    visualKey: 'relic_extended_drum',
    tags: ['reload'],
    mainOnly: true,
    modifiers: { magSizeFlat: 2 },
    maxStacks: 2,
  },
  {
    id: 'last_round',
    rarity: 'rare',
    name: { en: 'Last-Round Slug', zh: '末发重弹' },
    description: { en: 'The last round of every magazine deals +2 damage and cannot be intercepted.', zh: '每个弹匣的最后一发伤害 +2，且无法被拦截。' },
    visualKey: 'relic_last_round',
    tags: ['reload', 'damage'],
  },
  {
    id: 'reload_shock',
    rarity: 'rare',
    name: { en: 'Reload Shockwave', zh: '换弹冲击' },
    description: { en: 'Starting a magazine reload destroys enemy shells within 2 tiles.', zh: '开始换弹时清除身边 2 格内的敌方炮弹。' },
    visualKey: 'relic_reload_shock',
    tags: ['reload', 'shields'],
  },
  {
    id: 'first_round',
    rarity: 'common',
    name: { en: 'Hot First Round', zh: '首发强化' },
    description: { en: 'The first round after a reload deals +1 damage (pierces).', zh: '换弹后的第一发伤害 +1（可贯穿）。' },
    visualKey: 'relic_first_round',
    tags: ['reload', 'damage'],
    maxStacks: 2,
    stackDesc: { en: 'Each stack adds +1 damage.', zh: '每层伤害再 +1。' },
  },
  {
    id: 'quick_top_off',
    rarity: 'common',
    name: { en: 'Quick Top-Off', zh: '战术快补' },
    description: { en: 'Tactical top-off starts after 0.4s without firing and refills twice as fast.', zh: '停火 0.4 秒即开始战术补弹，且补弹速度翻倍。' },
    visualKey: 'relic_quick_top_off',
    tags: ['reload'],
  },
  {
    id: 'mortar_battery',
    rarity: 'rare',
    name: { en: 'Mortar Battery', zh: '迫击炮组' },
    description: { en: 'Mortar shells land as a 2-shell salvo.', zh: '迫击炮弹会以 2 发齐射落下。' },
    visualKey: 'relic_mortar_battery',
    tags: ['ammo', 'sub:mortar'],
  },
  {
    id: 'arc_superconductor',
    rarity: 'rare',
    name: { en: 'Superconductor', zh: '超导线圈' },
    description: { en: 'Arc Gun chains 1 more target and hits +1 damage.', zh: '电弧炮额外连锁 1 个目标，且每次命中伤害 +1。' },
    visualKey: 'relic_arc_superconductor',
    tags: ['damage', 'sub:arc'],
  },
];
