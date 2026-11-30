import { WeaponType } from '../../../../../data/constants';
import { MAX_SHIELD_LAYERS, canUpgradeWeapon, switchSubWeapon } from '../../state';
import type { FieldEventDef } from '../../types';
import { joinOutcome, needGold, needHull, onlyChassis, canSwapSub } from './helpers';

/** Events with a special option for one chassis (ids compared as strings: later chassis work too) */
export const CHASSIS_EVENTS: readonly FieldEventDef[] = [
  {
    id: 'napalm_refinery',
    title: { en: 'Napalm Refinery', zh: '凝固汽油精炼厂' },
    body: {
      en: 'Vats of jellied fuel bubble in a half-collapsed refinery. Only a fire-proofed crew can work this close to the flames.',
      zh: '半塌的精炼厂里，一缸缸凝胶燃料正咕嘟冒泡。只有耐火的车组才敢靠得这么近。',
    },
    accentColor: '#f97316',
    weight: 7,
    choices: [
      {
        id: 'pyro_brew',
        label: { en: 'Brew a hotter mix', zh: '调配更猛烈的燃料' },
        hint: { en: 'Pyromancer: sub-weapon +1 level, full ammo and +40 Gold.', zh: '纵火者专属：副武器 +1 级、补满弹药并获得 +40 金币。' },
        requires: onlyChassis(['pyromancer'], { en: 'Pyromancer', zh: '纵火者' }),
        resolve: (c) => {
          const out = c.upgradeOutcome(canUpgradeWeapon(c.build, 'sub') ? 'sub' : null);
          c.refillAmmo();
          c.gainGold(40);
          return joinOutcome(out, '+40G, ammo refilled.', '+40G，弹药补满。');
        },
      },
      {
        id: 'take_tips',
        label: { en: 'Dip your shells in napalm', zh: '把炮弹浸入燃料' },
        hint: { en: 'Lose 1 Hull, gain Incendiary Tip.', zh: '损失 1 点车体，获得「燃烧弹头」。' },
        requires: needHull(2),
        resolve: (c) => {
          c.loseHull(1);
          return c.relicOutcome('incendiary_tip', ' (-1 Hull)', '（-1 车体）');
        },
      },
      {
        id: 'sell_fuel',
        label: { en: 'Sell the fuel drums', zh: '出售燃料桶' },
        hint: { en: 'Gain +45 Gold.', zh: '获得 +45 金币。' },
        resolve: (c) => {
          c.gainGold(45);
          return { en: 'Sold the drums: +45G.', zh: '卖掉燃料桶：+45G。' };
        },
      },
    ],
  },
  {
    id: 'collapsed_tunnel',
    title: { en: 'Collapsed Supply Tunnel', zh: '坍塌的补给隧道' },
    body: {
      en: 'An old supply tunnel caved in with crates still inside. Digging is slow and risky — unless you were built for it.',
      zh: '一条旧补给隧道塌方了，里面还有不少货箱。挖掘既慢又危险——除非你天生就是干这个的。',
    },
    accentColor: '#a16207',
    weight: 7,
    choices: [
      {
        id: 'sapper_dig',
        label: { en: 'Tunnel in like a mole', zh: '像鼹鼠一样钻进去' },
        hint: { en: 'Sapper: gain a random Rare relic and +30 Gold.', zh: '工兵鼠专属：获得 1 件随机稀有遗物与 +30 金币。' },
        requires: onlyChassis(['sapper'], { en: 'Sapper Mole', zh: '工兵鼠' }),
        resolve: (c) => {
          c.gainGold(30);
          return c.randomRelic(['rare'], ' (+30G)', '（+30G）');
        },
      },
      {
        id: 'blast_open',
        label: { en: 'Blast the entrance open', zh: '炸开入口' },
        hint: { en: 'Lose 2 Hull, gain a random Common relic and +40 Gold.', zh: '损失 2 点车体，获得 1 件随机普通遗物与 +40 金币。' },
        requires: needHull(3),
        resolve: (c) => {
          c.loseHull(2);
          c.gainGold(40);
          return c.randomRelic(['common'], ' (+40G, -2 Hull)', '（+40G，-2 车体）');
        },
      },
      {
        id: 'take_mines',
        label: { en: 'Salvage the mine crates', zh: '回收地雷箱' },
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
    ],
  },
  {
    id: 'bastion_drill',
    title: { en: 'Fortress Engineering Corps', zh: '要塞工兵团' },
    body: {
      en: 'A corps of fortress engineers is reinforcing a forward line. They respect heavy armor and offer to share their kit.',
      zh: '一支要塞工兵团正在加固前沿防线。他们敬重重甲战车，愿意分享自己的器材。',
    },
    accentColor: '#94a3b8',
    weight: 7,
    choices: [
      {
        id: 'bastion_plate',
        label: { en: 'Weld on fortress plating', zh: '焊上要塞装甲' },
        hint: { en: 'Bastion: Max Hull +2.', zh: '壁垒号专属：车体上限 +2。' },
        requires: onlyChassis(['bastion', 'warden'], { en: 'Bastion / Warden', zh: '壁垒号 / 守望者' }),
        resolve: (c) => {
          c.gainMaxHull(2);
          return { en: 'Fortress plating: Max Hull +2.', zh: '要塞装甲：车体上限 +2。' };
        },
      },
      {
        id: 'fortify_base',
        label: { en: 'Fortify your base', zh: '加固你的基地' },
        hint: { en: 'Base max HP +1 and repair 1 Base HP.', zh: '基地耐久上限 +1 并修复 1 点基地耐久。' },
        resolve: (c) => {
          c.run.flagMaxHp += 1;
          c.run.flagHp = Math.min(c.run.flagMaxHp, c.run.flagHp + 1);
          return { en: `Base fortified: ${c.run.flagHp}/${c.run.flagMaxHp} HP.`, zh: `基地已加固：耐久 ${c.run.flagHp}/${c.run.flagMaxHp}。` };
        },
      },
      {
        id: 'buy_bunker',
        label: { en: 'Buy a bunker kit (60G)', zh: '购买掩体套件 (60G)' },
        hint: { en: 'Pay 60G for Emergency Bunker.', zh: '支付 60G，获得「紧急铁壁护圈」。' },
        requires: needGold(60),
        resolve: (c) => (c.pay(60) ? c.relicOutcome('flag_auto_iron', ' (-60G)', '（-60G）') : c.noGold(60)),
      },
    ],
  },
  {
    id: 'flooded_dock',
    title: { en: 'Flooded Naval Dock', zh: '被淹没的海军船坞' },
    body: {
      en: 'A drowned dockyard hides a submerged arsenal. The water is deep — only a hover hull can reach the lower bays.',
      zh: '一座被淹的船坞下藏着一座水下军械库。水很深——只有悬浮车体能到达下层船舱。',
    },
    accentColor: '#0ea5e9',
    weight: 7,
    choices: [
      {
        id: 'skiff_dive',
        label: { en: 'Skim into the lower bays', zh: '滑入下层船舱' },
        hint: { en: 'Phantom Skiff: gain a random Rare relic and 1 Shield layer (if possible).', zh: '幽灵舰专属：获得 1 件随机稀有遗物，并尽可能获得 1 层护盾。' },
        requires: onlyChassis(['amphibian'], { en: 'Phantom Skiff', zh: '幽灵舰' }),
        resolve: (c) => {
          const canShield = c.build.maxShield < MAX_SHIELD_LAYERS && !c.build.relics['cursed_berserk_engine'];
          if (canShield) c.addShieldLayer();
          return c.randomRelic(['rare'], canShield ? ' (+1 Shield layer)' : '', canShield ? '（+1 层护盾）' : '');
        },
      },
      {
        id: 'take_amphi',
        label: { en: 'Pull up a hover core', zh: '打捞悬浮核心' },
        hint: { en: 'Lose 1 Hull, gain AmphiTank Core.', zh: '损失 1 点车体，获得「两栖推进核心」。' },
        requires: needHull(2),
        resolve: (c) => {
          c.loseHull(1);
          return c.relicOutcome('aux_amphi', ' (-1 Hull)', '（-1 车体）');
        },
      },
      {
        id: 'skim_scrap',
        label: { en: 'Skim floating scrap', zh: '捞取漂浮废料' },
        hint: { en: 'Gain +35 Gold.', zh: '获得 +35 金币。' },
        resolve: (c) => {
          c.gainGold(35);
          return { en: 'Fished out +35G.', zh: '捞到 +35G。' };
        },
      },
    ],
  },
  {
    id: 'proving_ground',
    title: { en: 'Abandoned Proving Ground', zh: '废弃试车场' },
    body: {
      en: 'A test track with live target drones. Each chassis can push its strengths here — or anyone can just strip the drones.',
      zh: '一条仍有活动靶机的试车跑道。每种底盘都能在此发挥所长——或者干脆把靶机拆了。',
    },
    accentColor: '#eab308',
    weight: 7,
    choices: [
      {
        id: 'vanguard_drill',
        label: { en: 'Run the assault course', zh: '跑完突击课目' },
        hint: { en: 'Vanguard / Falcon / Tempest: main cannon +1 level and +30 Gold.', zh: '先锋号 / 猎隼 / 风暴专属：主炮 +1 级并获得 +30 金币。' },
        requires: onlyChassis(['vanguard', 'falcon', 'tempest'], { en: 'Vanguard / Falcon / Tempest', zh: '先锋号 / 猎隼 / 风暴' }),
        resolve: (c) => {
          c.gainGold(30);
          return c.upgradeOutcome(canUpgradeWeapon(c.build, 'main') ? 'main' : null, ' (+30G)', '（+30G）');
        },
      },
      {
        id: 'scavenger_strip',
        label: { en: 'Strip the whole range', zh: '把整个靶场拆光' },
        hint: { en: 'Scavenger: gain +110 Gold.', zh: '拾荒者专属：获得 +110 金币。' },
        requires: onlyChassis(['scavenger'], { en: 'Scavenger', zh: '拾荒者' }),
        resolve: (c) => {
          c.gainGold(110);
          return { en: 'Range stripped bare: +110G.', zh: '靶场被拆光：+110G。' };
        },
      },
      {
        id: 'shoot_drones',
        label: { en: 'Shoot down the drones', zh: '击落靶机' },
        hint: { en: 'Gain +40 Gold and refill ammo.', zh: '获得 +40 金币并补满弹药。' },
        resolve: (c) => {
          c.gainGold(40);
          c.refillAmmo();
          return { en: 'Drones down: +40G, ammo refilled.', zh: '击落靶机：+40G，弹药补满。' };
        },
      },
    ],
  },
];
