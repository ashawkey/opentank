import type { FieldEventDef } from '../../types';
import { NOTHING_TO_TRADE, needCursed, needGold, needHull, relicNames, takeRandomRelic } from './helpers';

/** Act-flavored events (stakes rise in later Acts), gambles and base (Flag HP) decisions */
export const ACT_EVENTS: readonly FieldEventDef[] = [
  // ---------- any Act: gambles ----------
  {
    id: 'roulette_bunker',
    title: { en: 'Roulette Bunker', zh: '轮盘地堡' },
    body: {
      en: 'Bored garrison troops run a dice table on an ammo crate. The house always wins — usually.',
      zh: '无聊的守备兵在弹药箱上开了一张骰子桌。庄家总是赢——通常如此。',
    },
    accentColor: '#f472b6',
    weight: 12,
    choices: [
      {
        id: 'roll_high',
        label: { en: 'Bet 60G on a high roll', zh: '押 60G 赌大' },
        hint: { en: '1 in 3: +180G. Otherwise lose the 60G.', zh: '1/3 概率：+180G；否则损失 60G。' },
        requires: needGold(60),
        resolve: (c) => {
          if (!c.pay(60)) return c.noGold(60);
          if (c.rng.random(3) === 0) {
            c.gainGold(180);
            return { en: 'Jackpot! +180G.', zh: '大奖！+180G。' };
          }
          return { en: 'Snake eyes. Lost 60G.', zh: '点数太小，损失 60G。' };
        },
      },
      {
        id: 'bet_hull',
        label: { en: 'Bet your plating', zh: '押上装甲板' },
        hint: { en: '50%: Max Hull +1. Otherwise lose 2 Hull.', zh: '50% 概率：车体上限 +1；否则损失 2 点车体。' },
        requires: needHull(3),
        resolve: (c) => {
          if (c.rng.random(2) === 0) {
            c.gainMaxHull(1);
            return { en: 'Won the plating: Max Hull +1.', zh: '赢下装甲板：车体上限 +1。' };
          }
          c.loseHull(2);
          return { en: 'Lost the bet: -2 Hull.', zh: '赌输了：-2 车体。' };
        },
      },
      {
        id: 'watch',
        label: { en: 'Just watch and pick pockets', zh: '旁观顺手摸点钱' },
        hint: { en: 'Gain +20 Gold.', zh: '获得 +20 金币。' },
        resolve: (c) => {
          c.gainGold(20);
          return { en: 'Pocketed +20G.', zh: '顺走了 +20G。' };
        },
      },
    ],
  },
  {
    id: 'mystery_crates',
    title: { en: 'Unmarked Supply Drop', zh: '无标记空投箱' },
    body: {
      en: 'Three crates drifted down on torn parachutes. No markings, no manifests — one of them is ticking.',
      zh: '三只货箱挂着破烂降落伞飘落下来。没有标记，没有清单——其中一只正在滴答作响。',
    },
    accentColor: '#a3e635',
    weight: 12,
    noLeave: true,
    choices: [
      {
        id: 'crate_left',
        label: { en: 'Open the heavy crate', zh: '打开沉重的箱子' },
        hint: { en: 'About 1/3 each: a Rare relic, +60G, or lose 2 Hull.', zh: '各约 1/3：获得 1 件稀有遗物、+60G，或损失 2 点车体。' },
        resolve: (c) => {
          const r = c.rng.random(3);
          if (r === 0) return c.randomRelic(['rare']);
          if (r === 1) {
            c.gainGold(60);
            return { en: 'Scrip inside: +60G.', zh: '箱里是军费券：+60G。' };
          }
          c.loseHull(2);
          return { en: 'Booby-trapped! -2 Hull.', zh: '是诡雷！-2 车体。' };
        },
      },
      {
        id: 'crate_safe',
        label: { en: 'Only take the light crate', zh: '只拿轻的箱子' },
        hint: { en: 'Gain +25 Gold and refill ammo.', zh: '获得 +25 金币并补满弹药。' },
        resolve: (c) => {
          c.gainGold(25);
          c.refillAmmo();
          return { en: 'Ammo and +25G.', zh: '弹药与 +25G。' };
        },
      },
    ],
  },
  // ---------- base (Flag HP) decisions ----------
  {
    id: 'base_contractor',
    title: { en: 'Fortification Contractor', zh: '工事承包商' },
    body: {
      en: 'A contractor with a truck of rebar offers base upgrades. Or you could strip your own base walls for parts.',
      zh: '一名开着钢筋卡车的承包商提供基地升级服务。你也可以拆下自家基地的墙体换零件。',
    },
    accentColor: '#fbbf24',
    weight: 12,
    choices: [
      {
        id: 'upgrade_base',
        label: { en: 'Reinforce the base (70G)', zh: '加固基地 (70G)' },
        hint: { en: 'Pay 70G: Base max HP +1 and fully repair the base.', zh: '支付 70G：基地耐久上限 +1，并完全修复基地。' },
        requires: needGold(70),
        resolve: (c) => {
          if (!c.pay(70)) return c.noGold(70);
          c.run.flagMaxHp += 1;
          c.run.flagHp = c.run.flagMaxHp;
          return { en: `Base reinforced: ${c.run.flagHp}/${c.run.flagMaxHp} HP (-70G).`, zh: `基地已加固：耐久 ${c.run.flagHp}/${c.run.flagMaxHp}（-70G）。` };
        },
      },
      {
        id: 'strip_base',
        label: { en: 'Strip the base walls', zh: '拆下基地墙体' },
        hint: { en: 'Base max HP -1, gain +100 Gold.', zh: '基地耐久上限 -1，获得 +100 金币。' },
        requires: (_b, run) => (run.flagMaxHp >= 2 ? null : { en: 'Base max HP is already 1.', zh: '基地耐久上限已为 1。' }),
        resolve: (c) => {
          c.run.flagMaxHp = Math.max(1, c.run.flagMaxHp - 1);
          c.run.flagHp = Math.min(c.run.flagMaxHp, c.run.flagHp);
          c.gainGold(100);
          return { en: `Walls sold: +100G (Base ${c.run.flagHp}/${c.run.flagMaxHp}).`, zh: `墙体卖出：+100G（基地 ${c.run.flagHp}/${c.run.flagMaxHp}）。` };
        },
      },
      {
        id: 'patch_base',
        label: { en: 'Ask for a free patch', zh: '讨个免费修补' },
        hint: { en: 'Repair 1 Base HP.', zh: '修复 1 点基地耐久。' },
        resolve: (c) => {
          c.run.flagHp = Math.min(c.run.flagMaxHp, c.run.flagHp + 1);
          return { en: 'Repaired 1 Base HP.', zh: '修复了 1 点基地耐久。' };
        },
      },
    ],
  },
  // ---------- Act 1 ----------
  {
    id: 'border_checkpoint',
    title: { en: 'Abandoned Border Checkpoint', zh: '废弃边境检查站' },
    body: {
      en: 'The first border post of the campaign lies deserted. Its armory locker and toolbox are still bolted shut.',
      zh: '战役中的第一座边境哨所空无一人。军械柜和工具箱都还牢牢锁着。',
    },
    accentColor: '#86efac',
    weight: 12,
    acts: [1],
    choices: [
      {
        id: 'armory_locker',
        label: { en: 'Pry open the armory locker', zh: '撬开军械柜' },
        hint: { en: 'Lose 1 Hull, gain a random Common relic.', zh: '损失 1 点车体，获得 1 件随机普通遗物。' },
        requires: needHull(2),
        resolve: (c) => {
          c.loseHull(1);
          return c.randomRelic(['common'], ' (-1 Hull)', '（-1 车体）');
        },
      },
      {
        id: 'toolbox',
        label: { en: 'Take the toolbox', zh: '拿走工具箱' },
        hint: { en: 'Repair 2 Hull.', zh: '修复 2 点车体。' },
        resolve: (c) => {
          c.repair(2);
          return { en: 'Repaired 2 Hull.', zh: '修复了 2 点车体。' };
        },
      },
    ],
  },
  // ---------- Act 2 ----------
  {
    id: 'frozen_reactor',
    title: { en: 'Frozen Reactor Hall', zh: '冰封反应堆大厅' },
    body: {
      en: 'Deep in enemy territory, a reactor sits under a crust of ice. Restarting it is dangerous — and very lucrative.',
      zh: '在敌境深处，一座反应堆被冰壳覆盖。重启它很危险——但收益极高。',
    },
    accentColor: '#7dd3fc',
    weight: 12,
    acts: [2],
    choices: [
      {
        id: 'restart_reactor',
        label: { en: 'Restart the reactor', zh: '重启反应堆' },
        hint: { en: 'Max Hull -1, gain a random Rare relic and +50 Gold.', zh: '车体上限 -1，获得 1 件随机稀有遗物与 +50 金币。' },
        maxHullCost: 1,
        resolve: (c) => {
          c.loseMaxHull(1);
          c.gainGold(50);
          return c.randomRelic(['rare'], ' (+50G, Max Hull -1)', '（+50G，车体上限 -1）');
        },
      },
      {
        id: 'harvest_coolant',
        label: { en: 'Harvest the coolant', zh: '回收冷却液' },
        hint: { en: 'Gain +70 Gold.', zh: '获得 +70 金币。' },
        resolve: (c) => {
          c.gainGold(70);
          return { en: 'Sold the coolant: +70G.', zh: '卖掉冷却液：+70G。' };
        },
      },
      {
        id: 'warm_up',
        label: { en: 'Warm up by the core', zh: '在堆芯旁取暖修车' },
        hint: { en: 'Repair 2 Hull.', zh: '修复 2 点车体。' },
        resolve: (c) => {
          c.repair(2);
          return { en: 'Repaired 2 Hull.', zh: '修复了 2 点车体。' };
        },
      },
    ],
  },
  {
    id: 'war_profiteer',
    title: { en: 'War Profiteer', zh: '战争投机商' },
    body: {
      en: 'A slick profiteer in a tailored greatcoat sells premium hardware at a premium price. He also buys curses.',
      zh: '一名身穿定制大衣的投机商高价出售顶级装备。他也收购诅咒之物。',
    },
    accentColor: '#eab308',
    weight: 12,
    acts: [2, 3],
    choices: [
      {
        id: 'buy_boss',
        label: { en: 'Buy premium hardware (220G)', zh: '购买顶级装备 (220G)' },
        hint: { en: 'Pay 220G for a random Boss relic.', zh: '支付 220G，获得 1 件随机首领遗物。' },
        requires: needGold(220),
        resolve: (c) => (c.pay(220) ? c.randomRelic(['boss'], ' (-220G)', '（-220G）') : c.noGold(220)),
      },
      {
        id: 'take_cursed_deal',
        label: { en: 'Take his "special offer"', zh: '接受他的“特别优惠”' },
        hint: { en: 'Gain a random Cursed relic and +120 Gold.', zh: '获得 1 件随机诅咒遗物与 +120 金币。' },
        resolve: (c) => {
          c.gainGold(120);
          return c.randomRelic(['cursed'], ' (+120G)', '（+120G）');
        },
      },
      {
        id: 'sell_curse',
        label: { en: 'Sell him a curse', zh: '把诅咒卖给他' },
        hint: { en: 'Lose a random Cursed relic, gain +40 Gold.', zh: '失去 1 件随机诅咒遗物，获得 +40 金币。' },
        requires: needCursed,
        resolve: (c) => {
          const nId = takeRandomRelic(c, ['cursed']);
          if (!nId) return NOTHING_TO_TRADE;
          const n = relicNames(nId);
          c.gainGold(40);
          return { en: `Sold ${n.en}: +40G.`, zh: `卖掉了【${n.zh}】：+40G。` };
        },
      },
    ],
  },
  // ---------- Act 3 ----------
  {
    id: 'command_bunker',
    title: { en: 'Enemy Command Bunker', zh: '敌军指挥地堡' },
    body: {
      en: 'The enemy high command fled their bunker in a hurry. Prototype gear and war funds are still inside — and the self-destruct is armed.',
      zh: '敌军最高指挥部仓皇撤离了地堡。原型装备和军费还在里面——自毁装置也已启动。',
    },
    accentColor: '#ef4444',
    weight: 12,
    acts: [3],
    choices: [
      {
        id: 'grab_prototype',
        label: { en: 'Grab the prototype', zh: '抢出原型装备' },
        hint: { en: 'Lose 3 Hull, gain a random Boss relic.', zh: '损失 3 点车体，获得 1 件随机首领遗物。' },
        requires: needHull(4),
        resolve: (c) => {
          c.loseHull(3);
          return c.randomRelic(['boss'], ' (-3 Hull)', '（-3 车体）');
        },
      },
      {
        id: 'grab_funds',
        label: { en: 'Grab the war chest', zh: '抢走军费箱' },
        hint: { en: 'Lose 1 Hull, gain +150 Gold.', zh: '损失 1 点车体，获得 +150 金币。' },
        requires: needHull(2),
        resolve: (c) => {
          c.loseHull(1);
          c.gainGold(150);
          return { en: 'Escaped with +150G (-1 Hull).', zh: '带着 +150G 逃出（-1 车体）。' };
        },
      },
      {
        id: 'disarm',
        label: { en: 'Disarm the self-destruct', zh: '拆除自毁装置' },
        hint: { en: 'Repair 1 Hull and 1 Base HP.', zh: '修复 1 点车体与 1 点基地耐久。' },
        resolve: (c) => {
          c.repair(1);
          c.run.flagHp = Math.min(c.run.flagMaxHp, c.run.flagHp + 1);
          return { en: 'Disarmed: +1 Hull, +1 Base HP.', zh: '拆除成功：修复 1 车体与 1 基地耐久。' };
        },
      },
    ],
  },
  {
    id: 'last_stand_shrine',
    title: { en: 'Last Stand Memorial', zh: '最后防线纪念碑' },
    body: {
      en: 'At the edge of the enemy capital stands a memorial to every crew that fell before you. Their legacy can carry you — for a price.',
      zh: '敌方首都边缘矗立着一座纪念碑，铭记着所有在你之前倒下的车组。他们的遗志能助你一程——但要付出代价。',
    },
    accentColor: '#fca5a5',
    weight: 12,
    acts: [3],
    choices: [
      {
        id: 'oath',
        label: { en: 'Swear the oath', zh: '立下誓言' },
        hint: { en: 'Max Hull -2, your lower-level weapon gains +1 level twice.', zh: '车体上限 -2，等级较低的武器 +1 级，共两次。' },
        maxHullCost: 2,
        resolve: (c) => {
          c.loseMaxHull(2);
          const a = c.upgradeOutcome(c.lowestUpgradeSlot());
          const b = c.upgradeOutcome(c.lowestUpgradeSlot());
          return { en: `${a.en} ${b.en} (Max Hull -2)`, zh: `${a.zh}${b.zh}（车体上限 -2）` };
        },
      },
      {
        id: 'honor',
        label: { en: 'Honor the fallen', zh: '告慰英灵' },
        hint: { en: 'Fully repair Hull.', zh: '车体完全修复。' },
        resolve: (c) => {
          const healed = c.repair(c.build.maxHull);
          return { en: `Fully repaired (+${healed} Hull).`, zh: `完全修复（+${healed} 车体）。` };
        },
      },
      {
        id: 'base_vigil',
        label: { en: 'Hold a vigil at the base', zh: '在基地守夜' },
        hint: { en: 'Fully repair the base.', zh: '基地完全修复。' },
        resolve: (c) => {
          c.run.flagHp = c.run.flagMaxHp;
          return { en: `Base fully repaired (${c.run.flagHp}/${c.run.flagMaxHp}).`, zh: `基地完全修复（${c.run.flagHp}/${c.run.flagMaxHp}）。` };
        },
      },
    ],
  },
];
