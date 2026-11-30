import type { FieldEventDef } from '../../types';
import {
  allOf,
  anyPlayer,
  joinOutcome,
  needCursed,
  needGold,
  needRelic,
  needStackable,
  relicNames,
  stackableRelics,
  takeRandomRelic,
  tradableRelics,
  NOTHING_TO_TRADE,
} from './helpers';

const COMMON = { en: 'Common', zh: '普通' };
const RARE = { en: 'Rare', zh: '稀有' };

/** Relic trading / transformation: sacrifice, duplicate and purge relics */
export const TRADE_EVENTS: readonly FieldEventDef[] = [
  {
    id: 'relic_exchange',
    title: { en: 'Relic Exchange Post', zh: '遗物交换站' },
    body: {
      en: 'A fortified trading post deals in battlefield relics. The quartermaster only trades up — for the right sacrifice.',
      zh: '一座加固的交易站专营战场遗物。军需官只做“以旧换新”的买卖——前提是你肯割爱。',
    },
    accentColor: '#facc15',
    weight: 8,
    available: (run, pn) => anyPlayer(run, needRelic(['common', 'rare'], COMMON), pn),
    choices: [
      {
        id: 'trade_common',
        label: { en: 'Trade up a Common relic', zh: '以普通遗物换稀有' },
        hint: { en: 'Lose a random Common relic, gain a random Rare relic.', zh: '失去 1 件随机普通遗物，获得 1 件随机稀有遗物。' },
        requires: needRelic(['common'], COMMON),
        resolve: (c) => {
          const lost = takeRandomRelic(c, ['common']);
          if (!lost) return NOTHING_TO_TRADE;
          const n = relicNames(lost);
          return c.randomRelic(['rare'], ` (traded ${n.en})`, `（交出【${n.zh}】）`);
        },
      },
      {
        id: 'trade_rare',
        label: { en: 'Trade up a Rare relic (40G)', zh: '以稀有遗物换首领级 (40G)' },
        hint: { en: 'Pay 40G and lose a random Rare relic, gain a random Boss relic.', zh: '支付 40G 并失去 1 件随机稀有遗物，获得 1 件随机首领遗物。' },
        requires: allOf(needRelic(['rare'], RARE), needGold(40)),
        resolve: (c) => {
          if (c.build.gold < 40) return c.noGold(40);
          const lost = takeRandomRelic(c, ['rare']);
          if (!lost) return NOTHING_TO_TRADE;
          c.pay(40);
          const n = relicNames(lost);
          return c.randomRelic(['boss'], ` (traded ${n.en}, -40G)`, `（交出【${n.zh}】，-40G）`);
        },
      },
      {
        id: 'sell_relic',
        label: { en: 'Sell a relic for scrip', zh: '出售遗物换金币' },
        hint: { en: 'Lose a random Common or Rare relic, gain +70 Gold.', zh: '失去 1 件随机普通或稀有遗物，获得 +70 金币。' },
        requires: needRelic(['common', 'rare'], COMMON),
        resolve: (c) => {
          const nId = takeRandomRelic(c, ['common', 'rare']);
          if (!nId) return NOTHING_TO_TRADE;
          const n = relicNames(nId);
          c.gainGold(70);
          return { en: `Sold ${n.en}: +70G.`, zh: `售出【${n.zh}】：+70G。` };
        },
      },
    ],
  },
  {
    id: 'replicator_lab',
    title: { en: 'Matter Replicator Lab', zh: '物质复制实验室' },
    body: {
      en: 'A humming replicator can print one more copy of a component you already carry — if you feed it scrip or armor.',
      zh: '一台嗡嗡作响的复制机可以为你已携带的部件再打印一份——只要你喂给它金币或装甲。',
    },
    accentColor: '#22d3ee',
    weight: 8,
    available: (run, pn) => anyPlayer(run, needStackable, pn),
    choices: [
      {
        id: 'replicate_gold',
        label: { en: 'Replicate a relic (60G)', zh: '复制遗物 (60G)' },
        hint: { en: 'Pay 60G: a random stackable relic you own gains +1 stack.', zh: '支付 60G：随机 1 件可叠加的已有遗物 +1 层。' },
        requires: allOf(needStackable, needGold(60)),
        resolve: (c) => {
          const pool = stackableRelics(c.build);
          if (pool.length === 0) return NOTHING_TO_TRADE;
          if (!c.pay(60)) return c.noGold(60);
          return c.relicOutcome(pool[c.rng.random(pool.length)], ' (-60G)', '（-60G）');
        },
      },
      {
        id: 'replicate_hull',
        label: { en: 'Feed it armor plating', zh: '投喂装甲板' },
        hint: { en: 'Max Hull -1: a random stackable relic you own gains +1 stack.', zh: '车体上限 -1：随机 1 件可叠加的已有遗物 +1 层。' },
        maxHullCost: 1,
        requires: needStackable,
        resolve: (c) => {
          const pool = stackableRelics(c.build);
          if (pool.length === 0) return NOTHING_TO_TRADE;
          const id = pool[c.rng.random(pool.length)];
          c.loseMaxHull(1);
          return c.relicOutcome(id, ' (Max Hull -1)', '（车体上限 -1）');
        },
      },
      {
        id: 'strip_lab',
        label: { en: 'Strip the replicator', zh: '拆解复制机' },
        hint: { en: 'Gain +35 Gold.', zh: '获得 +35 金币。' },
        resolve: (c) => {
          c.gainGold(35);
          return { en: 'Stripped the lab: +35G.', zh: '拆解实验室：+35G。' };
        },
      },
    ],
  },
  {
    id: 'purification_shrine',
    title: { en: 'Purification Shrine', zh: '净化圣坛' },
    body: {
      en: 'A chapel of field chaplains offers to burn away a curse. The ritual leaves something behind — scrip or steel.',
      zh: '一座随军牧师的小教堂愿意为你焚尽诅咒。仪式过后，总会留下些什么——金币或钢铁。',
    },
    accentColor: '#e9d5ff',
    weight: 8,
    available: (run, pn) => anyPlayer(run, needCursed, pn),
    choices: [
      {
        id: 'purge_gold',
        label: { en: 'Purge a curse for Gold', zh: '净化诅咒换金币' },
        hint: { en: 'Remove a random Cursed relic, gain +60 Gold.', zh: '移除 1 件随机诅咒遗物，获得 +60 金币。' },
        requires: needCursed,
        resolve: (c) => {
          const nId = takeRandomRelic(c, ['cursed']);
          if (!nId) return NOTHING_TO_TRADE;
          const n = relicNames(nId);
          c.gainGold(60);
          return { en: `Purged ${n.en}: +60G.`, zh: `净化了【${n.zh}】：+60G。` };
        },
      },
      {
        id: 'purge_hull',
        label: { en: 'Purge a curse for steel', zh: '净化诅咒换装甲' },
        hint: { en: 'Remove a random Cursed relic, gain +1 Max Hull.', zh: '移除 1 件随机诅咒遗物，车体上限 +1。' },
        requires: needCursed,
        resolve: (c) => {
          const nId = takeRandomRelic(c, ['cursed']);
          if (!nId) return NOTHING_TO_TRADE;
          const n = relicNames(nId);
          c.gainMaxHull(1);
          return { en: `Purged ${n.en}: Max Hull +1.`, zh: `净化了【${n.zh}】：车体上限 +1。` };
        },
      },
      {
        id: 'pray',
        label: { en: 'Say a quiet prayer', zh: '默默祈祷' },
        hint: { en: 'Repair 1 Hull.', zh: '修复 1 点车体。' },
        resolve: (c) => {
          c.repair(1);
          return { en: 'Repaired 1 Hull.', zh: '修复了 1 点车体。' };
        },
      },
    ],
  },
  {
    id: 'relic_pawnbroker',
    title: { en: 'Wasteland Pawnbroker', zh: '废土当铺' },
    body: {
      en: 'A one-eyed broker weighs your gear on rusty scales. Everything has a price here — both ways.',
      zh: '独眼当铺老板把你的装备放上生锈的天平。这里一切都有价——买卖皆然。',
    },
    accentColor: '#f59e0b',
    weight: 8,
    choices: [
      {
        id: 'pawn_rare',
        label: { en: 'Pawn a Rare relic', zh: '典当稀有遗物' },
        hint: { en: 'Lose a random Rare relic, gain +120 Gold.', zh: '失去 1 件随机稀有遗物，获得 +120 金币。' },
        requires: needRelic(['rare'], RARE),
        resolve: (c) => {
          const nId = takeRandomRelic(c, ['rare']);
          if (!nId) return NOTHING_TO_TRADE;
          const n = relicNames(nId);
          c.gainGold(120);
          return { en: `Pawned ${n.en}: +120G.`, zh: `典当了【${n.zh}】：+120G。` };
        },
      },
      {
        id: 'pawn_common',
        label: { en: 'Pawn a Common relic', zh: '典当普通遗物' },
        hint: { en: 'Lose a random Common relic, gain +50 Gold and repair 1 Hull.', zh: '失去 1 件随机普通遗物，获得 +50 金币并修复 1 点车体。' },
        requires: needRelic(['common'], COMMON),
        resolve: (c) => {
          const nId = takeRandomRelic(c, ['common']);
          if (!nId) return NOTHING_TO_TRADE;
          const n = relicNames(nId);
          c.gainGold(50);
          c.repair(1);
          return { en: `Pawned ${n.en}: +50G, +1 Hull.`, zh: `典当了【${n.zh}】：+50G，修复 1 车体。` };
        },
      },
      {
        id: 'buy_common',
        label: { en: 'Buy an unclaimed lot (70G)', zh: '买下无人认领的货品 (70G)' },
        hint: { en: 'Pay 70G for a random Common relic.', zh: '支付 70G，获得 1 件随机普通遗物。' },
        requires: needGold(70),
        resolve: (c) => (c.pay(70) ? c.randomRelic(['common'], ' (-70G)', '（-70G）') : c.noGold(70)),
      },
    ],
  },
  {
    id: 'alchemist_forge',
    title: { en: 'Alchemist Smelter', zh: '炼金熔炉' },
    body: {
      en: 'An old smelter hums with strange heat. Throw two lesser relics in and something rarer may crawl out.',
      zh: '一座老熔炉散发着诡异的热量。把两件普通遗物扔进去，也许会炼出更珍贵的东西。',
    },
    accentColor: '#f97316',
    weight: 8,
    available: (run, pn) => anyPlayer(run, needRelic(['common', 'cursed'], COMMON), pn),
    choices: [
      {
        id: 'fuse_commons',
        label: { en: 'Fuse two Common relics', zh: '熔合两件普通遗物' },
        hint: { en: 'Lose 2 random Common relics, gain a random Rare relic and repair 1 Hull.', zh: '失去 2 件随机普通遗物，获得 1 件随机稀有遗物并修复 1 点车体。' },
        requires: (b) =>
          tradableRelics(b, ['common']).reduce((n, id) => n + (b.relics[id] ?? 0), 0) >= 2
            ? null
            : { en: 'Needs 2 Common relics.', zh: '需要 2 件普通遗物。' },
        resolve: (c) => {
          if (tradableRelics(c.build, ['common']).reduce((n, id) => n + (c.build.relics[id] ?? 0), 0) < 2) return NOTHING_TO_TRADE;
          const aId = takeRandomRelic(c, ['common']);
          if (!aId) return NOTHING_TO_TRADE;
          const a = relicNames(aId);
          const bId = takeRandomRelic(c, ['common']);
          if (!bId) return NOTHING_TO_TRADE;
          const b = relicNames(bId);
          c.repair(1);
          return c.randomRelic(['rare'], ` (fused ${a.en} + ${b.en})`, `（熔合【${a.zh}】+【${b.zh}】）`);
        },
      },
      {
        id: 'transmute_curse',
        label: { en: 'Transmute a curse', zh: '嬗变诅咒' },
        hint: { en: 'Lose a random Cursed relic, gain a random Rare relic.', zh: '失去 1 件随机诅咒遗物，获得 1 件随机稀有遗物。' },
        requires: needCursed,
        resolve: (c) => {
          const nId = takeRandomRelic(c, ['cursed']);
          if (!nId) return NOTHING_TO_TRADE;
          const n = relicNames(nId);
          return c.randomRelic(['rare'], ` (transmuted ${n.en})`, `（嬗变了【${n.zh}】）`);
        },
      },
      {
        id: 'smelt_common',
        label: { en: 'Smelt a relic into barrel steel', zh: '把遗物熔成炮管钢' },
        hint: { en: 'Lose a random Common relic, your lower-level weapon gains +1 level.', zh: '失去 1 件随机普通遗物，等级较低的武器 +1 级。' },
        requires: needRelic(['common'], COMMON),
        resolve: (c) => {
          const nId = takeRandomRelic(c, ['common']);
          if (!nId) return NOTHING_TO_TRADE;
          const n = relicNames(nId);
          return joinOutcome(c.upgradeOutcome(c.lowestUpgradeSlot()), `Smelted ${n.en}.`, `熔掉了【${n.zh}】。`);
        },
      },
    ],
  },
];
