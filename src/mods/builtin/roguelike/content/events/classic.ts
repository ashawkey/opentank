import { AuxItem } from '../../../../../data/constants';
import { canUpgradeWeapon, hasRelic } from '../../state';
import type { FieldEventDef } from '../../types';
import { needGold, needHull } from './helpers';

/** The original 15 field events (any Act) */
export const CLASSIC_EVENTS: readonly FieldEventDef[] = [
  {
    id: 'abandoned_foundry',
    title: { en: 'Abandoned Tank Foundry', zh: '废弃坦克兵工厂' },
    body: {
      en: 'You discover an automated forge humming beneath collapsed iron rafters. Its induction coils can overclock a weapon — at a structural risk.',
      zh: '你在坍塌的钢铁厂房下发现一台仍在运转的自动锻炉。感应线圈可以超频强化你的武器，但也会灼伤车体。',
    },
    accentColor: '#fb923c',
    choices: [
      {
        id: 'forge_risk',
        label: { en: 'Overclock a weapon', zh: '超频锻造武器' },
        hint: { en: 'Lose 1 Hull. Your lower-level weapon gains +1 level.', zh: '损失 1 点车体，等级较低的武器 +1 级。' },
        resolve: (c) => {
          c.loseHull(1);
          return c.upgradeOutcome(c.lowestUpgradeSlot(), ' (-1 Hull)', '（-1 车体）');
        },
      },
      {
        id: 'salvage_scrap',
        label: { en: 'Strip the copper coils', zh: '拆解铜制线圈' },
        hint: { en: 'Gain +40 Gold.', zh: '获得 +40 金币。' },
        resolve: (c) => {
          c.gainGold(40);
          return { en: 'Collected +40G.', zh: '回收了 +40G。' };
        },
      },
      {
        id: 'rest_bay',
        label: { en: 'Use the welding bay', zh: '使用焊接维修台' },
        hint: { en: 'Repair 1 Hull.', zh: '修复 1 点车体。' },
        resolve: (c) => {
          c.repair(1);
          return { en: 'Repaired 1 Hull.', zh: '修复了 1 点车体。' };
        },
      },
    ],
  },
  {
    id: 'smuggler_convoy',
    title: { en: 'Black-Market Smuggler Convoy', zh: '走私军火商队' },
    body: {
      en: 'A battered amphibious half-track signals from the fog. The trader offers military-grade relics — no questions asked.',
      zh: '迷雾中驶出一辆破旧的两栖半履带车。商贩低声推销着军用级遗物与黑市货箱。',
    },
    accentColor: '#facc15',
    choices: [
      {
        id: 'buy_mystery',
        label: { en: 'Buy sealed crate (80G)', zh: '购买密封军火箱 (80G)' },
        hint: { en: 'Pay 80G for a random Rare relic.', zh: '花费 80G，获得 1 件随机稀有遗物。' },
        requires: needGold(80),
        resolve: (c) => (c.pay(80) ? c.randomRelic(['rare']) : c.noGold(80)),
      },
      {
        id: 'sell_armor',
        label: { en: 'Trade spare armor plates', zh: '出售备用装甲板' },
        hint: { en: 'Max Hull -1, gain +90 Gold.', zh: '车体上限 -1，换取 +90 金币。' },
        maxHullCost: 1,
        resolve: (c) => {
          c.loseMaxHull(1);
          c.gainGold(90);
          return { en: 'Sold plating: Max Hull -1, +90G.', zh: '出售装甲板：车体上限 -1，+90G。' };
        },
      },
      {
        id: 'move_on',
        label: { en: 'Decline and refill ammo', zh: '谢绝交易并顺手补弹' },
        hint: { en: 'Refill sub-weapon ammo.', zh: '补满副武器弹药。' },
        resolve: (c) => {
          c.refillAmmo();
          return { en: 'Sub-weapon ammo refilled.', zh: '副武器弹药已补满。' };
        },
      },
    ],
  },
  {
    id: 'cursed_monolith',
    title: { en: 'Crystal Obelisk of Power', zh: '失落水晶方尖碑' },
    body: {
      en: 'An indestructible crystal monolith radiates violent energy. Tapping its core grants forbidden firepower with a steep price.',
      zh: '一座无法摧毁的水晶方尖碑正散发着狂暴能量。汲取其核心能获得禁忌般的火力，但也伴随沉重诅咒。',
    },
    accentColor: '#c084fc',
    noLeave: true,
    choices: [
      {
        id: 'embrace_curse',
        label: { en: 'Absorb the forbidden core', zh: '吸收禁忌核心' },
        hint: { en: 'Gain a random Cursed relic and +60 Gold.', zh: '获得 1 件随机【诅咒遗物】与 +60 金币。' },
        resolve: (c) => {
          c.gainGold(60);
          return c.randomRelic(['cursed'], ' (+60G)', '（+60G）');
        },
      },
      {
        id: 'tune_shield',
        label: { en: 'Attune shield harmonics', zh: '调谐护盾共振' },
        hint: { en: 'Lose 2 Hull, gain Shield Capacitor (+1 Max Shield).', zh: '损失 2 点车体，获得「护盾电容器」（护盾上限 +1）。' },
        grantsShield: true,
        resolve: (c) => {
          c.loseHull(2);
          return c.relicOutcome('capacitor_cell', ' (-2 Hull)', '（-2 车体）');
        },
      },
      {
        id: 'seal_core',
        label: { en: 'Seal the core and take the scrip', zh: '封印核心，拿走军费券' },
        hint: { en: 'Gain +30 Gold. No curse.', zh: '获得 +30 金币，不受诅咒。' },
        resolve: (c) => {
          c.gainGold(30);
          return { en: 'Sealed the core: +30G.', zh: '封印了核心：+30G。' };
        },
      },
    ],
  },
  {
    id: 'field_medic_bunker',
    title: { en: 'Automated Field Bunker', zh: '自动战地医疗掩体' },
    body: {
      en: 'An intact supply depot from an earlier battalion still holds nanite canisters and base repair kits.',
      zh: '前线先遣营留下的完好掩体内，还储存着纳米修复罐和基地维修包。',
    },
    accentColor: '#4ade80',
    choices: [
      {
        id: 'full_repair',
        label: { en: 'Buy nanite repair (50G)', zh: '购买纳米修复 (50G)' },
        hint: { en: 'Pay 50G to repair 3 Hull.', zh: '花费 50G 修复 3 点车体。' },
        requires: needGold(50),
        resolve: (c) => {
          if (!c.pay(50)) return c.noGold(50);
          c.repair(3);
          return { en: 'Paid 50G: repaired 3 Hull.', zh: '支付 50G：修复 3 点车体。' };
        },
      },
      {
        id: 'fortify_core',
        label: { en: 'Patch the base', zh: '修补基地' },
        hint: { en: 'Repair 1 Base HP.', zh: '修复 1 点基地耐久。' },
        resolve: (c) => {
          c.run.flagHp = Math.min(c.run.flagMaxHp, c.run.flagHp + 1);
          return { en: 'Repaired 1 Base HP.', zh: '修复了 1 点基地耐久。' };
        },
      },
      {
        id: 'take_canisters',
        label: { en: 'Take the nanite canisters', zh: '拿走纳米修复罐' },
        hint: { en: 'Lose 1 Hull; gain Field Rations (event relic) and refill ammo.', zh: '损失 1 点车体；获得「野战口粮」（事件遗物）并补满弹药。' },
        requires: needHull(2),
        resolve: (c) => {
          c.loseHull(1);
          c.refillAmmo();
          const out = c.relicOutcome('field_rations', ' (-1 Hull)', '（-1 车体）');
          return { en: `${out.en} Ammo refilled.`, zh: `${out.zh}弹药补满。` };
        },
      },
    ],
  },
  {
    id: 'ancient_armory',
    title: { en: 'Buried Prototype Armory', zh: '地下原型机武器库' },
    body: {
      en: 'Beneath a cracked concrete slab lies a sealed rack of experimental auxiliary cores and cannon barrels.',
      zh: '碎裂的混凝土板下隐藏着一整排实验型辅助核心与特化炮管。',
    },
    accentColor: '#38bdf8',
    choices: [
      {
        id: 'take_aux',
        label: { en: 'Extract an Auxiliary Core', zh: '提取 1 枚未拥有的辅助核心' },
        hint: { en: 'Lose 1 Hull, gain a random unowned Aux core.', zh: '损失 1 点车体，随机获得 1 枚未拥有的辅助核心。' },
        resolve: (c) => {
          const aux = ['aux_amphi', 'aux_antiskid', 'aux_moon_shield'].filter((id) => !hasRelic(c.build, id));
          c.loseHull(1);
          if (aux.length === 0) {
            c.gainGold(50);
            return { en: 'All cores owned — +50G (-1 Hull).', zh: '已拥有全部核心，折算 +50G（-1 车体）。' };
          }
          return c.relicOutcome(aux[c.rng.random(aux.length)], ' (-1 Hull)', '（-1 车体）');
        },
      },
      {
        id: 'take_mod',
        label: { en: 'Graft prototype barrel parts', zh: '移植原型炮管零件' },
        hint: { en: 'Lose 1 Hull, main cannon +1 level.', zh: '损失 1 点车体，主炮 +1 级。' },
        resolve: (c) => {
          c.loseHull(1);
          return c.upgradeOutcome(canUpgradeWeapon(c.build, 'main') ? 'main' : null, ' (-1 Hull)', '（-1 车体）');
        },
      },
    ],
  },
  {
    id: 'scrap_gambler',
    title: { en: 'High-Stakes Scrap Terminal', zh: '高风险废铁博弈终端' },
    body: {
      en: 'A rogue supply drone offers a 45/55 wager using your Scrap Gold reserves.',
      zh: '一台失控的补给无人机提出了一场 45/55 的军火对赌。',
    },
    accentColor: '#f472b6',
    choices: [
      {
        id: 'bet_gold',
        label: { en: 'Wager 50 Gold', zh: '押注 50G' },
        hint: { en: '45%: +90G and a Common relic. Otherwise lose the 50G.', zh: '45% 概率：获得 +90G 与 1 件普通遗物；否则损失 50G。' },
        requires: needGold(50),
        resolve: (c) => {
          if (!c.pay(50)) return c.noGold(50);
          if (c.rng.random(100) < 45) {
            c.gainGold(90);
            return c.randomRelic(['common'], ' Won +90G!', '赢得 +90G！');
          }
          return { en: 'Bust! Lost 50G.', zh: '手气不佳，损失 50G。' };
        },
      },
      {
        id: 'hack_drone',
        label: { en: 'Shoot the drone for parts', zh: '直接击毁无人机拆零件' },
        hint: { en: 'Gain +30 Gold.', zh: '获得 +30 金币。' },
        resolve: (c) => {
          c.gainGold(30);
          return { en: 'Salvaged +30G.', zh: '拆解获得 +30G。' };
        },
      },
    ],
  },
  {
    id: 'orbital_relay',
    title: { en: 'Damaged Orbital Relay', zh: '损毁的轨道中继站' },
    body: {
      en: 'You intercept a satellite telemetry dish still linked to high-orbit munitions.',
      zh: '你截获了一座仍与近地轨道武器库保持连接的受损中继天线。',
    },
    accentColor: '#2dd4bf',
    choices: [
      {
        id: 'calibrate_optics',
        label: { en: 'Calibrate targeting uplink', zh: '校准火力上行链路' },
        hint: { en: 'Gain Hyper-Velocity Barrel (shell speed +30%).', zh: '获得「超高速身管」（弹速 +30%）。' },
        resolve: (c) => c.relicOutcome('high_velocity'),
      },
      {
        id: 'download_bounties',
        label: { en: 'Download sector bounty list', zh: '下载战区悬赏名单' },
        hint: { en: 'Gain +60 Gold.', zh: '获得 +60 金币。' },
        resolve: (c) => {
          c.gainGold(60);
          return { en: 'Bounty codes: +60G.', zh: '下载悬赏：+60G。' };
        },
      },
    ],
  },
  {
    id: 'war_memorial',
    title: { en: 'Fallen Ace Tank Wreck', zh: '王牌车长遗骸' },
    body: {
      en: 'The charred hull of a legendary commander tank rests beside a ruined bridge. Its data core is still warm.',
      zh: '断桥旁静卧着一台传奇王牌车长的战车残骸，其黑匣子核心仍散发着余温。',
    },
    accentColor: '#eab308',
    choices: [
      {
        id: 'claim_relic',
        label: { en: 'Recover the Ace Relic', zh: '回收王牌遗物' },
        hint: { en: 'Max Hull -1, gain a random Rare relic.', zh: '车体上限 -1，随机获得 1 件稀有遗物。' },
        maxHullCost: 1,
        resolve: (c) => {
          c.loseMaxHull(1);
          return c.randomRelic(['rare'], ' (Max Hull -1)', '（车体上限 -1）');
        },
      },
      {
        id: 'salute_repair',
        label: { en: 'Pay respects & scavenge plating', zh: '致敬并回收装甲板' },
        hint: { en: 'Repair 1 Hull.', zh: '修复 1 点车体。' },
        resolve: (c) => {
          c.repair(1);
          return { en: 'Repaired 1 Hull.', zh: '修复了 1 点车体。' };
        },
      },
      {
        id: 'take_core',
        label: { en: 'Download the ace’s targeting data', zh: '下载王牌火控数据' },
        hint: { en: 'Lose 1 Hull; main cannon +1 level (60G if maxed).', zh: '损失 1 点车体；主炮 +1 级（满级则折算 60G）。' },
        requires: needHull(2),
        resolve: (c) => {
          c.loseHull(1);
          return c.upgradeOutcome(canUpgradeWeapon(c.build, 'main') ? 'main' : null, ' (-1 Hull)', '（-1 车体）');
        },
      },
    ],
  },
  {
    id: 'glacier_convoy',
    title: { en: 'Frozen Supply Convoy', zh: '冰封补给车队' },
    body: {
      en: 'Half-buried cargo trucks lie trapped on a cracked glacier sheet. One truck holds an AntiSkid core.',
      zh: '几辆半埋在冰层中的补给卡车横卧在裂缝冰面上，其中一辆载着防滑扫雷核心。',
    },
    accentColor: '#7dd3fc',
    choices: [
      {
        id: 'take_gyro',
        label: { en: 'Salvage the AntiSkid Core', zh: '回收「防滑扫雷核心」' },
        hint: { en: 'Gain AntiSkid Core (no ice sliding, immune to small mines).', zh: '获得「防滑扫雷核心」（冰面不打滑，免疫小型地雷）。' },
        resolve: (c) => c.relicOutcome('aux_antiskid'),
      },
      {
        id: 'melt_crates',
        label: { en: 'Melt the ammo crates', zh: '融化弹药箱取走军资' },
        hint: { en: 'Gain +40 Gold and refill sub-weapon ammo.', zh: '获得 +40 金币并补满副武器弹药。' },
        resolve: (c) => {
          c.gainGold(40);
          c.refillAmmo();
          return { en: '+40G and ammo refilled.', zh: '+40G 并补满弹药。' };
        },
      },
    ],
  },
  {
    id: 'minefield_contract',
    title: { en: 'Sapper Clearing Contract', zh: '扫雷工兵悬赏' },
    body: {
      en: 'A forward outpost offers hefty bounty gold to clear an unstable mine corridor — or take their spare demolitions gear.',
      zh: '前哨站悬赏重金清理一片不稳定雷区，你也可以选择直接拿走他们的爆破装备。',
    },
    accentColor: '#c084fc',
    choices: [
      {
        id: 'clear_mines',
        label: { en: 'Clear the corridor carefully', zh: '小心排雷领取高额赏金' },
        hint: { en: 'Lose 1 Hull (none with AntiSkid Core), gain +80 Gold.', zh: '损失 1 点车体（持有防滑扫雷核心则无伤），获得 +80 金币。' },
        resolve: (c) => {
          const safe = c.build.auxCores.includes(AuxItem.AntiSkid);
          if (!safe) c.loseHull(1);
          c.gainGold(80);
          return safe
            ? { en: 'AntiSkid made it easy: +80G.', zh: '防滑扫雷核心轻松排雷：+80G。' }
            : { en: 'Cleared the minefield: +80G (-1 Hull).', zh: '完成排雷：+80G（-1 车体）。' };
        },
      },
      {
        id: 'take_detonator',
        label: { en: 'Claim the Seismic Detonator', zh: '拿走「震荡地雷增幅器」遗物' },
        hint: { en: 'Gain Seismic Detonator (every 5th kill leaves a mine).', zh: '获得「震荡地雷增幅器」（每第 5 次击杀留下一枚地雷）。' },
        resolve: (c) => c.relicOutcome('mine_magnetizer'),
      },
    ],
  },
  {
    id: 'rogue_artillery_ai',
    title: { en: 'Dormant Artillery AI Core', zh: '休眠炮兵 AI 核心' },
    body: {
      en: 'An old tank computer blinks softly inside a ruined radar dome. You can splice its targeting subroutine into your base or your cannon.',
      zh: '雷达穹顶废墟中有一枚微弱闪烁的旧式炮兵 AI 核心。你可以将其接入基地防卫或主炮火控系统。',
    },
    accentColor: '#f87171',
    choices: [
      {
        id: 'splice_base',
        label: { en: 'Wire into Base Defenses', zh: '接入基地防卫系统' },
        hint: { en: 'Gain Emergency Bunker relic.', zh: '获得「紧急铁壁护圈」遗物。' },
        resolve: (c) => c.relicOutcome('flag_auto_iron'),
      },
      {
        id: 'splice_cannon',
        label: { en: 'Splice into Fire Control', zh: '接入战车火控系统' },
        hint: { en: 'Max Hull -1, main cannon +1 level.', zh: '车体上限 -1，主炮 +1 级。' },
        maxHullCost: 1,
        resolve: (c) => {
          c.loseMaxHull(1);
          return c.upgradeOutcome(canUpgradeWeapon(c.build, 'main') ? 'main' : null, ' (Max Hull -1)', '（车体上限 -1）');
        },
      },
    ],
  },
  {
    id: 'ammunition_train',
    title: { en: 'Derailed Munitions Train', zh: '脱轨军火列车' },
    body: {
      en: 'Smoke curls from armored railcars packed with AP shells, napalm drums, and high-explosive warheads.',
      zh: '脱轨的装甲列车正冒着黑烟，车厢内堆满穿甲弹、凝固汽油桶与高爆弹头。',
    },
    accentColor: '#fb923c',
    choices: [
      {
        id: 'loot_warheads',
        label: { en: 'Grab experimental warheads', zh: '搬走实验型弹头' },
        hint: { en: 'Sub-weapon +1 level and full ammo.', zh: '副武器 +1 级并补满弹药。' },
        resolve: (c) => {
          const out = c.upgradeOutcome(canUpgradeWeapon(c.build, 'sub') ? 'sub' : null);
          c.refillAmmo();
          return { en: `${out.en} Ammo refilled.`, zh: `${out.zh}弹药已补满。` };
        },
      },
      {
        id: 'loot_fuel',
        label: { en: 'Siphon incendiary fuel', zh: '抽取燃烧燃料' },
        hint: { en: 'Gain Incendiary Tip relic and +30 Gold.', zh: '获得「燃烧弹头」遗物与 +30 金币。' },
        resolve: (c) => {
          c.gainGold(30);
          return c.relicOutcome('incendiary_tip', ' (+30G)', '（+30G）');
        },
      },
    ],
  },
  {
    id: 'veteran_mechanic',
    title: { en: 'Wandering Veteran Mechanic', zh: '流浪老牌机械师' },
    body: {
      en: 'An old mechanic from the original Battle Tank battalion offers to tune your weapons or patch your hull.',
      zh: '一位历经百战的老牌机械师正躲在掩体后修车，愿意帮你精调武器或紧急抢修。',
    },
    accentColor: '#4ade80',
    choices: [
      {
        id: 'tune_all',
        label: { en: 'Paid Master Tune-Up (100G)', zh: '付费大师级精调 (100G)' },
        hint: { en: 'Pay 100G: your lower-level weapon gains +1 level.', zh: '花费 100G，等级较低的武器 +1 级。' },
        requires: needGold(100),
        resolve: (c) => (c.pay(100) ? c.upgradeOutcome(c.lowestUpgradeSlot()) : c.noGold(100)),
      },
      {
        id: 'free_patch',
        label: { en: 'Accept free field patch', zh: '接受免费战地修补' },
        hint: { en: 'Repair 1 Hull.', zh: '修复 1 点车体。' },
        resolve: (c) => {
          c.repair(1);
          return { en: 'Patched 1 Hull.', zh: '修补了 1 点车体。' };
        },
      },
    ],
  },
  {
    id: 'armored_bank_vault',
    title: { en: 'Cracked Military Vault', zh: '破损的军费金库' },
    body: {
      en: 'A titanium vault door hangs ajar. Inside sit stacks of military scrip and a Quartermaster Voucher.',
      zh: '一扇钛合金金库大门半掩着，里面散落着大量军费废铁券与军需官折扣凭证。',
    },
    accentColor: '#fde047',
    choices: [
      {
        id: 'grab_voucher',
        label: { en: 'Take Quartermaster Voucher', zh: '拿走军需官折扣券' },
        hint: { en: 'Gain Quartermaster Voucher (+1 reward reroll).', zh: '获得「军需官折扣券」（战后奖励可多刷新 1 次）。' },
        resolve: (c) => c.relicOutcome('tactical_blueprint'),
      },
      {
        id: 'grab_gold',
        label: { en: 'Stuff the hull with Gold', zh: '装满整车废铁金币' },
        hint: { en: 'Gain +80 Gold.', zh: '获得 +80 金币。' },
        resolve: (c) => {
          c.gainGold(80);
          return { en: 'Hauled away +80G.', zh: '搬走了 +80G。' };
        },
      },
      {
        id: 'cut_armor',
        label: { en: 'Cut the vault armor plate', zh: '切下金库装甲板' },
        hint: { en: 'Max Hull +1.', zh: '车体上限 +1。' },
        resolve: (c) => {
          c.gainMaxHull(1);
          return { en: 'Vault armor fitted: Max Hull +1.', zh: '金库装甲已加装：车体上限 +1。' };
        },
      },
    ],
  },
  {
    id: 'shield_laboratory',
    title: { en: 'Moon-Shield Research Lab', zh: '月盾实验基地' },
    body: {
      en: 'Blue energy arcs dance across an intact test bench designed for directional shield matrices.',
      zh: '完好的实验台上跳动着湛蓝电弧，这里曾用于研发定向能量护盾矩阵。',
    },
    accentColor: '#38bdf8',
    choices: [
      {
        id: 'install_emitter',
        label: { en: 'Install a shield emitter', zh: '加装护盾发生器' },
        hint: { en: 'Max Hull -2, gain 1 Shield layer (max 3).', zh: '车体上限 -2，换取 1 层护盾（最多 3 层）。' },
        maxHullCost: 2,
        grantsShield: true,
        resolve: (c) => {
          c.loseMaxHull(2);
          c.addShieldLayer();
          return {
            en: `Shield emitter installed: ${c.build.maxShield} Shield layer(s) (Max Hull -2).`,
            zh: `护盾发生器已加装：护盾 ${c.build.maxShield} 层（车体上限 -2）。`,
          };
        },
      },
      {
        id: 'take_dynamo',
        label: { en: 'Take Aegis Dynamo', zh: '拿走「神盾发电机」' },
        hint: { en: 'Gain Aegis Dynamo (stand still 8s without damage to recharge 1 Shield).', zh: '获得「神盾发电机」（保持静止且未受伤 8 秒时恢复 1 层护盾）。' },
        resolve: (c) => c.relicOutcome('shield_regenerator'),
      },
    ],
  },
];
