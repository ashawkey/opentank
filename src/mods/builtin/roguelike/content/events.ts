import type { FieldEventDef } from '../types';

export const FIELD_EVENTS: readonly FieldEventDef[] = [
  {
    id: 'abandoned_foundry',
    title: { en: 'Abandoned Tank Foundry', zh: '废弃坦克兵工厂' },
    body: {
      en: 'You discover an automated forge humming beneath collapsed iron rafters. Its induction coils can super-heat one of your weapon mods — at a structural risk.',
      zh: '你在坍塌的钢铁厂房下发现一台仍在运转的自动锻炉。感应线圈可以超频强化你的武器模组，但也会灼伤车体装甲。',
    },
    accentColor: '#fb923c',
    choices: [
      {
        id: 'forge_risk',
        label: { en: 'Overclock a random Weapon Mod (+)', zh: '超频锻造 1 个随机武器模组 (+)' },
        hint: { en: 'Lose 2 Armor. Upgrade 1 installed mod (or gain a random mod if none).', zh: '损失 2 点装甲，强化 1 个已装模组（若无模组则获得 1 个新模组）。' },
      },
      {
        id: 'salvage_scrap',
        label: { en: 'Strip the copper coils', zh: '拆解铜制线圈' },
        hint: { en: 'Gain +90 Scrap Gold safely.', zh: '安全获得 +90 废铁金币。' },
      },
      {
        id: 'rest_bay',
        label: { en: 'Use the welding bay', zh: '使用焊接维修台' },
        hint: { en: 'Repair +3 Armor and +2 Flag HP.', zh: '修复 3 点装甲与 2 点基地耐久。' },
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
        label: { en: 'Buy sealed crate (75G)', zh: '购买密封军火箱 (75G)' },
        hint: { en: 'Spend 75G to receive a guaranteed Rare/Epic Relic.', zh: '花费 75G，必定获得 1 件稀有/史诗遗物。' },
      },
      {
        id: 'sell_armor',
        label: { en: 'Trade spare armor plates', zh: '出售备用装甲板' },
        hint: { en: 'Lose 2 Max Armor, gain +160 Scrap Gold.', zh: '装甲上限 -2，换取 +160 废铁金币。' },
      },
      {
        id: 'move_on',
        label: { en: 'Decline and refill ammo', zh: '谢绝交易并顺手补弹' },
        hint: { en: 'Refill Special Weapon ammo to full.', zh: '将当前特武弹药补充至满。' },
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
    choices: [
      {
        id: 'embrace_curse',
        label: { en: 'Absorb the forbidden core', zh: '吸收禁忌核心' },
        hint: { en: 'Gain a Cursed Relic + 120 Scrap Gold.', zh: '获得 1 件强力【诅咒遗物】与 +120 金币。' },
      },
      {
        id: 'tune_shield',
        label: { en: 'Attune shield harmonics', zh: '调谐护盾共振' },
        hint: { en: 'Permanently gain +1 Max Energy Shield.', zh: '能量护盾上限永久 +1。' },
      },
    ],
  },
  {
    id: 'field_medic_bunker',
    title: { en: 'Automated Field Bunker', zh: '自动战地医疗掩体' },
    body: {
      en: 'An intact supply depot from an earlier battalion still holds nanite canisters and bunker schematics.',
      zh: '前线先遣营留下的完好掩体内，还储存着纳米修复罐和基地加固图纸。',
    },
    accentColor: '#4ade80',
    choices: [
      {
        id: 'full_repair',
        label: { en: 'Inject full nanite repair', zh: '全面纳米修复' },
        hint: { en: 'Restore 50% of Max Armor and +3 Base Flag HP.', zh: '恢复 50% 最大装甲并回复 3 点基地耐久。' },
      },
      {
        id: 'fortify_core',
        label: { en: 'Download fortress blueprints', zh: '下载要塞加固蓝图' },
        hint: { en: '+3 Base Flag Max HP & +3 Base Flag HP.', zh: '基地耐久上限永久 +3 并回复 3 点耐久。' },
      },
    ],
  },
  {
    id: 'ancient_armory',
    title: { en: 'Buried Prototype Armory', zh: '地下原型机武器库' },
    body: {
      en: 'Beneath a cracked concrete slab lies a sealed rack of experimental auxiliary cores and weapon barrels.',
      zh: '碎裂的混凝土板下隐藏着一整排实验型辅助核心与特化炮管。',
    },
    accentColor: '#38bdf8',
    choices: [
      {
        id: 'take_aux',
        label: { en: 'Extract an Auxiliary Core', zh: '提取 1 枚未拥有的辅助核心' },
        hint: { en: 'Gain 1 random unowned Aux Core (Amphi/AntiSkid/Shield/Memory). Lose 1 Armor.', zh: '随机获得 1 枚尚未拥有的原版四大 Aux 核心芯片（损失 1 点装甲）。' },
      },
      {
        id: 'take_mod',
        label: { en: 'Extract a Weapon Mod', zh: '提取 1 件随机武器模组' },
        hint: { en: 'Gain 1 random Normal or Special Weapon Mod (auto-installed if slot free, else +80G).', zh: '随机获得 1 件武器模组（若槽位已满则折算为 +80G）。' },
      },
    ],
  },
  {
    id: 'scrap_gambler',
    title: { en: 'High-Stakes Scrap Terminal', zh: '高风险废铁博弈终端' },
    body: {
      en: 'A rogue supply drone offers a 50/50 wager using your Scrap Gold reserves.',
      zh: '一台失控的补给无人机提出了一场 50/50 的军火对赌。',
    },
    accentColor: '#f472b6',
    choices: [
      {
        id: 'bet_gold',
        label: { en: 'Wager 60 Gold (50% double + Relic)', zh: '押注 60G（50% 翻倍并赠遗物）' },
        hint: { en: 'Win: +140G & 1 Common Relic. Lose: lose 60G.', zh: '胜：获得 +140G 与 1 件普通遗物；负：损失 60G。' },
      },
      {
        id: 'hack_drone',
        label: { en: 'Shoot the drone for parts', zh: '直接击毁无人机拆零件' },
        hint: { en: 'Guaranteed +45 Gold and +1 Max Armor.', zh: '保底获得 +45G 与装甲上限 +1。' },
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
        hint: { en: 'Gain Optical Rangefinder relic (+18% Crit & +20% Bullet Speed).', zh: '获得「光学测距仪」遗物（暴击率 +18%，弹速 +20%）。' },
      },
      {
        id: 'download_bounties',
        label: { en: 'Download sector bounty list', zh: '下载战区悬赏名单' },
        hint: { en: 'Gain +110 Scrap Gold immediately.', zh: '立即获得 +110 废铁金币。' },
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
        hint: { en: 'Gain 1 random Rare Relic.', zh: '随机获得 1 件稀有遗物。' },
      },
      {
        id: 'salute_repair',
        label: { en: 'Pay respects & scavenge plating', zh: '致敬并回收装甲板' },
        hint: { en: '+2 Max Armor and repair +4 Armor.', zh: '装甲上限 +2 并修复 4 点装甲。' },
      },
    ],
  },
  {
    id: 'glacier_convoy',
    title: { en: 'Frozen Supply Convoy', zh: '冰封补给车队' },
    body: {
      en: 'Half-buried cargo trucks lie trapped on a cracked glacier sheet. One truck holds experimental cryo-gyros.',
      zh: '几辆半埋在冰层中的补给卡车横卧在裂缝冰面上，其中一辆载着实验型冰面陀螺仪。',
    },
    accentColor: '#7dd3fc',
    choices: [
      {
        id: 'take_gyro',
        label: { en: 'Salvage the Glacier Drift Gyro', zh: '回收「冰面漂移陀螺」遗物' },
        hint: { en: 'Gain Glacier Drift Gyro (+35% Crit on ice, +12% speed).', zh: '获得遗物「冰面漂移陀螺」（冰面暴击 +35%，移速 +12%）。' },
      },
      {
        id: 'melt_crates',
        label: { en: 'Melt the ammo crates', zh: '融化弹药箱取走军资' },
        hint: { en: 'Gain +85 Gold & refill Special Weapon ammo to max.', zh: '获得 +85G 并补满当前特武弹药。' },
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
        hint: { en: 'Lose 1 Armor (0 if you own AntiSkid Core!), gain +135 Gold.', zh: '损失 1 点装甲（持有防滑扫雷核心则无伤！），获得 +135G。' },
      },
      {
        id: 'take_detonator',
        label: { en: 'Claim the Seismic Detonator', zh: '拿走「震荡地雷增幅器」遗物' },
        hint: { en: 'Gain Seismic Detonator relic (+20% damage & free mines on kills).', zh: '获得稀有遗物「震荡地雷增幅器」。' },
      },
    ],
  },
  {
    id: 'rogue_artillery_ai',
    title: { en: 'Dormant Artillery AI Core', zh: '休眠炮兵 AI 核心' },
    body: {
      en: 'An old tank computer blinks softly inside a ruined radar dome. You can splice its targeting subroutine into your base or turret.',
      zh: '雷达穹顶废墟中有一枚微弱闪烁的旧式炮兵 AI 核心。你可以将其接入基地防卫或主炮火控系统。',
    },
    accentColor: '#f87171',
    choices: [
      {
        id: 'splice_base',
        label: { en: 'Install into Base Auto-Turret', zh: '接入基地自动防卫炮塔' },
        hint: { en: 'Gain Flag Auto-Defense Turret module (or +110G if already installed).', zh: '免费获得「基地自动防卫炮塔」模块（若已拥有则折算 +110G）。' },
      },
      {
        id: 'splice_cannon',
        label: { en: 'Splice into Fire Control', zh: '接入战车火控系统' },
        hint: { en: 'Gain Kinetic Penetrator relic (+2 bullet life, +1 damage).', zh: '获得「动能贯穿弹芯」遗物（全弹贯穿 +2、伤害 +1）。' },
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
        hint: { en: 'Gain 1 random Special Weapon Mod & refill ammo.', zh: '获得 1 件随机特武模组并补满弹药。' },
      },
      {
        id: 'loot_fuel',
        label: { en: 'Siphon wildfire accelerant', zh: '抽取野火助燃剂' },
        hint: { en: 'Gain Wildfire Accelerant relic + 60 Gold.', zh: '获得「野火助燃剂」遗物与 +60G。' },
      },
    ],
  },
  {
    id: 'veteran_mechanic',
    title: { en: 'Wandering Veteran Mechanic', zh: '流浪老牌机械师' },
    body: {
      en: 'An old mechanic from the original Battle Tank battalion offers to tune your turret slots or patch your armor.',
      zh: '一位历经百战的老牌机械师正躲在掩体后修车，愿意帮你打磨已装武器模组或紧急抢修。',
    },
    accentColor: '#4ade80',
    choices: [
      {
        id: 'tune_all',
        label: { en: 'Paid Master Tune-Up (80G)', zh: '付费大师级精调 (80G)' },
        hint: { en: 'Spend 80G to Forge-Upgrade (+) up to 2 installed Weapon Mods!', zh: '花费 80G，一次性将最多 2 个已装武器模组锻造升级为 (+)！' },
      },
      {
        id: 'free_patch',
        label: { en: 'Accept free field patch', zh: '接受免费战地修补' },
        hint: { en: 'Restore +4 Armor and +3 Base Flag HP.', zh: '恢复 4 点装甲与 3 点基地耐久。' },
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
        hint: { en: 'Gain Quartermaster Voucher (+1 Draft Reroll every battle & +15% Gold).', zh: '获得「军需官折扣券」（每战多 1 次免费三选一重随 + 15% 金币）。' },
      },
      {
        id: 'grab_gold',
        label: { en: 'Stuff the hull with Gold', zh: '装满整车废铁金币' },
        hint: { en: 'Gain +140 Scrap Gold immediately.', zh: '立即获得 +140 废铁金币。' },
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
        id: 'take_thorn',
        label: { en: 'Integrate Thorn Aegis Matrix', zh: '装载「荆棘护盾矩阵」' },
        hint: { en: 'Gain Thorn Aegis Matrix (+1 Max Shield, fires retaliation shots on shield hit).', zh: '获得稀有遗物「荆棘护盾矩阵」（护盾 +1，受击自动反击 2 发炮弹）。' },
      },
      {
        id: 'take_dynamo',
        label: { en: 'Take Aegis Dynamo', zh: '拿走「神盾发电机」' },
        hint: { en: 'Gain Aegis Dynamo (regenerates +1 Shield every 10s in combat).', zh: '获得稀有遗物「神盾发电机」（战斗中每 10 秒回 1 点护盾）。' },
      },
    ],
  },
];

export const FIELD_EVENT_MAP: Readonly<Record<string, FieldEventDef>> = Object.fromEntries(
  FIELD_EVENTS.map((e) => [e.id, e])
);
