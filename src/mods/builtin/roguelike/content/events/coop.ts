import { MAX_SHIELD_LAYERS, addGold, maxAmmoFor, repairHull, syncBuildCapacities } from '../../state';
import type { FieldEventDef } from '../../types';
import { allOf, needGold, needHull, needPartner, partnerOf } from './helpers';

/** Co-op only events (each player resolves separately for their own build; `partnerOf` reaches the other) */
export const COOP_EVENTS: readonly FieldEventDef[] = [
  {
    id: 'field_triage',
    title: { en: 'Field Triage Station', zh: '战地分诊站' },
    body: {
      en: 'One medic, two battered crews. You can donate spare plating to your partner, or both of you can wait your turn.',
      zh: '一名医护兵，两支伤痕累累的车组。你可以把备用装甲让给队友，或者一起排队等待治疗。',
    },
    accentColor: '#f472b6',
    weight: 8,
    available: (run) => run.playerCount === 2,
    choices: [
      {
        id: 'donate_hull',
        label: { en: 'Donate plating to your partner', zh: '把装甲让给队友' },
        hint: { en: 'Lose 2 Hull: your partner repairs 3 Hull.', zh: '损失 2 点车体：队友修复 3 点车体。' },
        requires: allOf(needPartner, needHull(3)),
        resolve: (c) => {
          c.loseHull(2);
          const healed = repairHull(partnerOf(c.run, c.build), 3);
          return { en: `Donated plating (-2 Hull): partner repaired ${healed} Hull.`, zh: `让出装甲（-2 车体）：队友修复 ${healed} 点车体。` };
        },
      },
      {
        id: 'wait_turn',
        label: { en: 'Wait your turn', zh: '排队等待' },
        hint: { en: 'Repair 1 Hull.', zh: '修复 1 点车体。' },
        resolve: (c) => {
          c.repair(1);
          return { en: 'Repaired 1 Hull.', zh: '修复了 1 点车体。' };
        },
      },
    ],
  },
  {
    id: 'pooled_purchase',
    title: { en: 'Joint Procurement Office', zh: '联合采购处' },
    body: {
      en: 'A supply officer sells in bulk only. Chip in together and you both walk away with something rare.',
      zh: '补给官只做批发生意。两人凑钱，就能各自带走一件稀有货。',
    },
    accentColor: '#facc15',
    weight: 8,
    available: (run) => run.playerCount === 2,
    choices: [
      {
        id: 'chip_in',
        label: { en: 'Chip in 60G', zh: '出资 60G' },
        hint: { en: 'Pay 60G for a random Rare relic.', zh: '支付 60G，获得 1 件随机稀有遗物。' },
        requires: allOf(needPartner, needGold(60)),
        resolve: (c) => (c.pay(60) ? c.randomRelic(['rare'], ' (-60G)', '（-60G）') : c.noGold(60)),
      },
      {
        id: 'gift_gold',
        label: { en: 'Send your partner 50G', zh: '给队友转账 50G' },
        hint: { en: 'Pay 50G: your partner gains 70 Gold.', zh: '支付 50G：队友获得 70 金币。' },
        requires: allOf(needPartner, needGold(50)),
        resolve: (c) => {
          if (!c.pay(50)) return c.noGold(50);
          addGold(c.run, partnerOf(c.run, c.build).playerNum, 70);
          return { en: 'Bulk discount: partner gained +70G (-50G).', zh: '批发折扣：队友获得 +70G（-50G）。' };
        },
      },
    ],
  },
  {
    id: 'shared_capacitor',
    title: { en: 'Twin-Link Capacitor', zh: '双联电容器' },
    body: {
      en: 'A paired shield capacitor bank, built for two vehicles. Link up and it charges both — at the cost of your own armor.',
      zh: '一组为两辆车设计的成对护盾电容。连上之后能同时为两车充能——代价是你自己的装甲。',
    },
    accentColor: '#38bdf8',
    weight: 8,
    available: (run) => run.playerCount === 2,
    choices: [
      {
        id: 'link_shield',
        label: { en: 'Link the capacitor to your partner', zh: '把电容连到队友车上' },
        hint: { en: 'Max Hull -1: your partner gains 1 Shield layer (max 3).', zh: '车体上限 -1：队友获得 1 层护盾（最多 3 层）。' },
        maxHullCost: 1,
        requires: allOf(needPartner, (b, run) => {
          const p = partnerOf(run, b);
          return p.maxShield >= MAX_SHIELD_LAYERS || p.relics['cursed_berserk_engine']
            ? { en: 'Partner cannot take another shield.', zh: '队友无法再获得护盾。' }
            : null;
        }),
        resolve: (c) => {
          c.loseMaxHull(1);
          const p = partnerOf(c.run, c.build);
          p.shieldMaxBonus = (p.shieldMaxBonus ?? 0) + 1;
          syncBuildCapacities(p);
          p.shield = p.maxShield;
          return { en: `Linked: partner now has ${p.maxShield} Shield layer(s) (Max Hull -1).`, zh: `已连接：队友护盾 ${p.maxShield} 层（车体上限 -1）。` };
        },
      },
      {
        id: 'self_charge',
        label: { en: 'Charge your own shield', zh: '给自己充能' },
        hint: { en: 'Max Hull -2, gain 1 Shield layer (max 3).', zh: '车体上限 -2，获得 1 层护盾（最多 3 层）。' },
        maxHullCost: 2,
        grantsShield: true,
        resolve: (c) => {
          c.loseMaxHull(2);
          c.addShieldLayer();
          return { en: `Charged: ${c.build.maxShield} Shield layer(s) (Max Hull -2).`, zh: `充能完成：护盾 ${c.build.maxShield} 层（车体上限 -2）。` };
        },
      },
    ],
  },
  {
    id: 'buddy_drill',
    title: { en: 'Wingman Drill', zh: '僚机协同演练' },
    body: {
      en: 'An instructor offers a crossfire drill for two-tank teams. Run it together and both of you sharpen up.',
      zh: '一名教官提供双车交叉火力演练。两车一起练，都能更上一层楼。',
    },
    accentColor: '#a78bfa',
    weight: 8,
    available: (run) => run.playerCount === 2,
    choices: [
      {
        id: 'drill',
        label: { en: 'Run the drill (40G)', zh: '参加演练 (40G)' },
        hint: { en: 'Pay 40G: your lower-level weapon gains +1 level.', zh: '支付 40G：等级较低的武器 +1 级。' },
        requires: allOf(needPartner, needGold(40)),
        resolve: (c) => (c.pay(40) ? c.upgradeOutcome(c.lowestUpgradeSlot(), ' (-40G)', '（-40G）') : c.noGold(40)),
      },
      {
        id: 'cover_partner',
        label: { en: 'Cover your partner instead', zh: '为队友打掩护' },
        hint: { en: 'Your partner gains +40 Gold and refills ammo.', zh: '队友获得 +40 金币并补满弹药。' },
        requires: needPartner,
        resolve: (c) => {
          const p = partnerOf(c.run, c.build);
          addGold(c.run, p.playerNum, 40);
          p.specialAmmo = maxAmmoFor(p.subWeapon, p);
          return { en: 'Covered your partner: they gained +40G and full ammo.', zh: '为队友打掩护：队友获得 +40G 并补满弹药。' };
        },
      },
    ],
  },
];
