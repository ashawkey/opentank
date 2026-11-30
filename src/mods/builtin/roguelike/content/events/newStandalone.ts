import { WeaponType } from '../../../../../data/constants';
import { canUpgradeWeapon, switchSubWeapon } from '../../state';
import type { FieldEventDef } from '../../types';
import {
  NOTHING_TO_TRADE,
  canSwapSub,
  joinOutcome,
  needGold,
  needHull,
  needRelic,
  relicNames,
  takeRandomRelic,
} from './helpers';

/** Standalone field events added by the v3 event expansion (weighted, non-chain) */
export const NEW_STANDALONE_EVENTS: readonly FieldEventDef[] = [
  {
    id: 'courier_wreck',
    title: { en: 'Courier Wreck', zh: '信使残骸' },
    body: {
      en: 'A courier bike is wrapped around a tree, dispatch bag still sealed. The engine is dead; the cargo is not.',
      zh: '一辆信使摩托撞在树上，邮包还没拆封。引擎死了，货还在。',
    },
    accentColor: '#fbbf24',
    weight: 10,
    choices: [
      {
        id: 'take_beacon',
        label: { en: 'Take the courier beacon', zh: '拿走信使信标' },
        hint: { en: 'Gain Courier Beacon (event relic: +15G after each field event).', zh: '获得「信使信标」（事件遗物：每次奇遇结算后 +15G）。' },
        resolve: (c) => c.relicOutcome('courier_beacon'),
      },
      {
        id: 'mount_gun',
        label: { en: 'Mount the bike’s rapid gun', zh: '拆下摩托的速射炮' },
        hint: { en: 'Switch sub-weapon to Rapid and refill ammo.', zh: '副武器换为连发炮并补满弹药。' },
        requires: canSwapSub,
        resolve: (c) => {
          if (!switchSubWeapon(c.build, WeaponType.Rapid)) {
            return { en: 'Your sub-weapon mount is locked.', zh: '副武器已锁定。' };
          }
          c.refillAmmo();
          return { en: 'Sub-weapon is now Rapid, ammo full.', zh: '副武器换为连发炮，弹药已满。' };
        },
      },
      {
        id: 'take_dispatch',
        label: { en: 'Take the dispatch bag', zh: '拿走邮包' },
        hint: { en: 'Gain +35 Gold and refill ammo.', zh: '获得 +35 金币并补满弹药。' },
        resolve: (c) => {
          c.gainGold(35);
          c.refillAmmo();
          return { en: 'Dispatch sold: +35G, ammo refilled.', zh: '卖掉邮包：+35G，弹药补满。' };
        },
      },
    ],
  },
  {
    id: 'mine_shaft',
    title: { en: 'Collapsed Mine Shaft', zh: '废弃矿井' },
    body: {
      en: 'A collapsed mine still has working drills and a sealed explosives locker. The supports are not happy about it.',
      zh: '塌方矿井里还有能用的钻机和一柜炸药。支架看起来不太高兴。',
    },
    accentColor: '#a16207',
    weight: 10,
    acts: [1, 2],
    choices: [
      {
        id: 'dig_deep',
        label: { en: 'Dig into the deep seam', zh: '往深层矿脉挖' },
        hint: { en: 'Lose 2 Hull, gain a random Common/Rare relic.', zh: '损失 2 点车体，获得 1 件随机普通/稀有遗物。' },
        requires: needHull(3),
        resolve: (c) => {
          c.loseHull(2);
          return c.randomRelic(['common', 'rare'], ' (-2 Hull)', '（-2 车体）');
        },
      },
      {
        id: 'take_mines',
        label: { en: 'Salvage the mine locker', zh: '回收地雷柜' },
        hint: { en: 'Switch sub-weapon to Mine and refill ammo.', zh: '副武器换为战术地雷并补满弹药。' },
        requires: canSwapSub,
        resolve: (c) => {
          if (!switchSubWeapon(c.build, WeaponType.Mine)) {
            return { en: 'Your sub-weapon mount is locked.', zh: '副武器已锁定。' };
          }
          c.refillAmmo();
          return { en: 'Sub-weapon is now Mine, ammo full.', zh: '副武器换为战术地雷，弹药已满。' };
        },
      },
      {
        id: 'salvage_gear',
        label: { en: 'Strip the drilling gear', zh: '拆走钻机零件' },
        hint: { en: 'Gain +55 Gold.', zh: '获得 +55 金币。' },
        resolve: (c) => {
          c.gainGold(55);
          return { en: 'Drilling gear sold: +55G.', zh: '钻机零件卖掉：+55G。' };
        },
      },
    ],
  },
  {
    id: 'refugee_column',
    title: { en: 'Refugee Column', zh: '难民车队' },
    body: {
      en: 'A column of refugees blocks the road, asking for escort through the shelling. They have children and a working field kitchen.',
      zh: '一群难民堵住道路，请求护送他们穿过炮击区。他们有孩子，还有一台能用的野战炊事车。',
    },
    accentColor: '#fda4af',
    weight: 10,
    choices: [
      {
        id: 'escort',
        label: { en: 'Escort them through', zh: '护送他们穿过炮击区' },
        hint: { en: 'Lose 1 Hull; gain Field Rations (event relic) and repair 1 Base HP.', zh: '损失 1 点车体；获得「野战口粮」（事件遗物）并修复 1 点基地耐久。' },
        requires: needHull(2),
        resolve: (c) => {
          c.loseHull(1);
          c.run.flagHp = Math.min(c.run.flagMaxHp, c.run.flagHp + 1);
          return joinOutcome(c.relicOutcome('field_rations', ' (-1 Hull)', '（-1 车体）'), '+1 Base HP.', '修复 1 基地耐久。');
        },
      },
      {
        id: 'share_supplies',
        label: { en: 'Share supplies and turn back', zh: '分些补给后原路返回' },
        hint: { en: 'Pay 30G; repair 1 Hull and 1 Base HP.', zh: '支付 30G；修复 1 点车体和 1 点基地耐久。' },
        requires: needGold(30),
        resolve: (c) => {
          if (!c.pay(30)) return c.noGold(30);
          c.repair(1);
          c.run.flagHp = Math.min(c.run.flagMaxHp, c.run.flagHp + 1);
          return { en: 'Shared supplies (-30G): +1 Hull, +1 Base HP.', zh: '分出补给（-30G）：修复 1 车体、1 基地耐久。' };
        },
      },
      {
        id: 'rob',
        label: { en: 'Requisition their valuables', zh: '征用他们的财物' },
        hint: { en: 'Gain +65 Gold.', zh: '获得 +65 金币。' },
        resolve: (c) => {
          c.gainGold(65);
          return { en: 'Took their valuables: +65G.', zh: '拿走他们的财物：+65G。' };
        },
      },
    ],
  },
  {
    id: 'abandoned_radio',
    title: { en: 'Abandoned Radio Post', zh: '废弃电台' },
    body: {
      en: 'A radio set in a bunker still has power. The frequency is alive with traffic — supply drops, patrols, a distress call.',
      zh: '掩体里的电台还有电，频率上全是活人的声音——空投、巡逻，还有一条求救信号。',
    },
    accentColor: '#22d3ee',
    weight: 12,
    acts: [1],
    choices: [
      {
        id: 'call_drop',
        label: { en: 'Call in a supply drop', zh: '呼叫空投' },
        hint: { en: '50%: random Rare relic. 50%: lose 2 Hull.', zh: '50%：获得 1 件随机稀有遗物；50%：损失 2 点车体。' },
        resolve: (c) => {
          if (c.rng.random(2) === 0) return c.randomRelic(['rare'], ' (supply drop)', '（空投）');
          c.loseHull(2);
          return { en: 'The drop was a decoy: -2 Hull.', zh: '空投是诱饵：-2 车体。' };
        },
      },
      {
        id: 'take_set',
        label: { en: 'Take the radio set', zh: '带走电台' },
        hint: { en: 'Gain Courier Beacon (event relic: +15G after each field event).', zh: '获得「信使信标」（事件遗物：每次奇遇结算后 +15G）。' },
        resolve: (c) => c.relicOutcome('courier_beacon'),
      },
      {
        id: 'recalibrate',
        label: { en: 'Recalibrate your fire control', zh: '校准火控' },
        hint: { en: 'Main cannon +1 level (60G if already maxed).', zh: '主炮 +1 级（已满级则折算 60G）。' },
        resolve: (c) => c.upgradeOutcome(canUpgradeWeapon(c.build, 'main') ? 'main' : null),
      },
    ],
  },
  {
    id: 'armored_payroll',
    title: { en: 'Armored Payroll Truck', zh: '装甲军饷车' },
    body: {
      en: 'A payroll truck is flipped across the road, safe intact and guards dead. The armor is still good.',
      zh: '军饷车翻在路边，保险柜完好，守卫已经死了。装甲板看起来还能用。',
    },
    accentColor: '#f59e0b',
    weight: 10,
    acts: [2, 3],
    choices: [
      {
        id: 'crack_safe',
        label: { en: 'Crack the safe', zh: '撬开保险柜' },
        hint: { en: '50%: random Rare relic. 50%: lose 2 Hull.', zh: '50%：获得 1 件随机稀有遗物；50%：损失 2 点车体。' },
        resolve: (c) => {
          if (c.rng.random(2) === 0) return c.randomRelic(['rare'], ' (payroll safe)', '（军饷保险柜）');
          c.loseHull(2);
          return { en: 'The safe was rigged: -2 Hull.', zh: '保险柜有诡雷：-2 车体。' };
        },
      },
      {
        id: 'tow_armor',
        label: { en: 'Cut the truck armor', zh: '拆下卡车装甲' },
        hint: { en: 'Base max HP +1 and repair 1 Base HP.', zh: '基地耐久上限 +1 并修复 1 点基地耐久。' },
        resolve: (c) => {
          c.run.flagMaxHp += 1;
          c.run.flagHp = Math.min(c.run.flagMaxHp, c.run.flagHp + 1);
          return { en: `Truck armor fitted: Base ${c.run.flagHp}/${c.run.flagMaxHp} HP.`, zh: `卡车装甲已加装：基地 ${c.run.flagHp}/${c.run.flagMaxHp}。` };
        },
      },
      {
        id: 'take_scrip',
        label: { en: 'Take the military scrip', zh: '拿走军费券' },
        hint: { en: 'Gain +90 Gold.', zh: '获得 +90 金币。' },
        resolve: (c) => {
          c.gainGold(90);
          return { en: 'Scrip collected: +90G.', zh: '军费券到手：+90G。' };
        },
      },
    ],
  },
  {
    id: 'officer_duel',
    title: { en: 'Officer’s Duel', zh: '军官决斗' },
    body: {
      en: 'An enemy officer broadcasts a challenge, turret pointed at your hull. His crew is watching; so is yours.',
      zh: '敌军军官在广播里点名挑战你，炮口已经转了过来。他的车组在看，你的也在看。',
    },
    accentColor: '#ef4444',
    weight: 12,
    acts: [3],
    choices: [
      {
        id: 'accept_duel',
        label: { en: 'Accept the duel', zh: '接受决斗' },
        hint: { en: '50%: gain War Chest (Boss relic), lose 1 Hull. 50%: lose 3 Hull.', zh: '50%：获得「战争金库」首领遗物并损失 1 车体；50%：损失 3 点车体。' },
        resolve: (c) => {
          if (c.rng.random(2) === 0) {
            c.loseHull(1);
            return c.relicOutcome('war_chest', ' (-1 Hull)', '（-1 车体）');
          }
          c.loseHull(3);
          return { en: 'The officer wins the exchange: -3 Hull.', zh: '军官赢下了对射：-3 车体。' };
        },
      },
      {
        id: 'decline',
        label: { en: 'Decline and move on', zh: '拒绝并继续前进' },
        hint: { en: 'Gain +35 Gold.', zh: '获得 +35 金币。' },
        resolve: (c) => {
          c.gainGold(35);
          return { en: 'Ignored the challenge: +35G.', zh: '无视挑战：+35G。' };
        },
      },
      {
        id: 'snipe',
        label: { en: 'Snipe him during the broadcast', zh: '在广播时狙击他' },
        hint: { en: 'Lose 1 Hull, gain +60 Gold.', zh: '损失 1 点车体，获得 +60 金币。' },
        requires: needHull(2),
        resolve: (c) => {
          c.loseHull(1);
          c.gainGold(60);
          return { en: 'Sniped the officer: +60G (-1 Hull).', zh: '狙击了军官：+60G（-1 车体）。' };
        },
      },
    ],
  },
  {
    id: 'field_hospital',
    title: { en: 'Field Hospital', zh: '野战医院' },
    body: {
      en: 'A field hospital runs triage in a ruined church. They need supplies more than thanks.',
      zh: '一所野战医院在破教堂里做分诊。他们缺的是补给，不是感谢。',
    },
    accentColor: '#4ade80',
    weight: 10,
    choices: [
      {
        id: 'donate',
        label: { en: 'Donate supplies (50G)', zh: '捐赠补给 (50G)' },
        hint: { en: 'Pay 50G; gain Field Rations (event relic) and repair 1 Hull.', zh: '支付 50G；获得「野战口粮」（事件遗物）并修复 1 点车体。' },
        requires: needGold(50),
        resolve: (c) => {
          if (!c.pay(50)) return c.noGold(50);
          c.repair(1);
          return joinOutcome(c.relicOutcome('field_rations', ' (-50G)', '（-50G）'), '+1 Hull.', '修复 1 车体。');
        },
      },
      {
        id: 'conscript_medic',
        label: { en: 'Ask for treatment', zh: '请求治疗' },
        hint: { en: 'Repair 2 Hull.', zh: '修复 2 点车体。' },
        resolve: (c) => {
          const healed = c.repair(2);
          return { en: `Treated: +${healed} Hull.`, zh: `接受治疗：修复 ${healed} 车体。` };
        },
      },
      {
        id: 'loot_supplies',
        label: { en: 'Loot the supply tent', zh: '洗劫补给帐篷' },
        hint: { en: 'Gain +50 Gold.', zh: '获得 +50 金币。' },
        resolve: (c) => {
          c.gainGold(50);
          return { en: 'Looted the tent: +50G.', zh: '洗劫帐篷：+50G。' };
        },
      },
    ],
  },
  {
    id: 'salvage_auction',
    title: { en: 'Salvage Auction', zh: '废土拍卖会' },
    body: {
      en: 'A salvage auction runs in a shelled town square. Everything is sold as-is, and the auctioneer takes scrip only.',
      zh: '炮击后的城镇广场上正在拍卖废土战利品，一律按现状出售，拍卖师只收军费券。',
    },
    accentColor: '#facc15',
    weight: 10,
    acts: [2, 3],
    choices: [
      {
        id: 'bid_seal',
        label: { en: 'Bid on the quartermaster seal (120G)', zh: '竞拍军需官印章 (120G)' },
        hint: { en: 'Pay 120G; gain Quartermaster Seal (shop prices -15%).', zh: '支付 120G；获得「军需官印章」（商店价格 -15%）。' },
        requires: needGold(120),
        resolve: (c) => (c.pay(120) ? c.relicOutcome('quartermaster_seal', ' (-120G)', '（-120G）') : c.noGold(120)),
      },
      {
        id: 'bid_broker',
        label: { en: 'Bid on the promise broker (140G)', zh: '竞拍承诺经纪人 (140G)' },
        hint: { en: 'Pay 140G; gain Promise Broker (chain Gold payouts +25%). Only useful if you hold a promise.', zh: '支付 140G；获得「承诺经纪人」（链式金币兑现 +25%）。仅在你还有未兑现承诺时值得买。' },
        requires: needGold(140),
        resolve: (c) => (c.pay(140) ? c.relicOutcome('promise_broker', ' (-140G)', '（-140G）') : c.noGold(140)),
      },
      {
        id: 'sell_lot',
        label: { en: 'Sell a relic lot', zh: '寄卖一件遗物' },
        hint: { en: 'Sell a random Common/Rare relic for +80 Gold.', zh: '卖掉 1 件随机普通/稀有遗物，获得 +80 金币。' },
        requires: needRelic(['common', 'rare'], { en: 'Common or Rare', zh: '普通或稀有' }),
        resolve: (c) => {
          const id = takeRandomRelic(c, ['common', 'rare']);
          if (!id) return NOTHING_TO_TRADE;
          const n = relicNames(id);
          c.gainGold(80);
          return { en: `Sold ${n.en} at auction: +80G.`, zh: `在拍卖会上卖掉【${n.zh}】：+80G。` };
        },
      },
    ],
  },
];
