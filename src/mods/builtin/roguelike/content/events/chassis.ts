import { WeaponType } from '../../../../../data/constants';
import { getRelicDef } from '../relics';
import { MAIN_GUNS, SUB_LASER, SUB_WEAPONS } from '../weapons';
import { MAX_SHIELD_LAYERS, canSwapSubWeapon, canUpgradeWeapon, getPlayerBuild, hasRelic, removeRelicFromBuild, runPlayerNums, switchMainGun, switchSubWeapon } from '../../state';
import type { FieldEventDef, PlayerBuildState } from '../../types';
import { joinOutcome, needGold, needHull, onlyChassis, canSwapSub } from './helpers';

function cursedRelicCount(b: PlayerBuildState): number {
  let n = 0;
  for (const [id, stacks] of Object.entries(b.relics)) {
    if (stacks > 0 && getRelicDef(id)?.rarity === 'cursed') n += stacks;
  }
  return n;
}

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
        hint: { en: 'Vanguard / Falcon: main cannon +1 level and +30 Gold.', zh: '先锋号 / 猎隼专属：主炮 +1 级并获得 +30 金币。' },
        requires: onlyChassis(['vanguard', 'falcon'], { en: 'Vanguard / Falcon', zh: '先锋号 / 猎隼' }),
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
  {
    id: 'optics_lab',
    title: { en: 'Abandoned Optics Lab', zh: '废弃光学实验室' },
    body: {
      en: 'Dusty prism arrays and a half-charged laser emitter hum behind shattered glass. The emitter still holds a lethal charge.',
      zh: '碎裂的玻璃后，蒙尘的棱镜阵列与一台半充能的激光发射器仍在嗡鸣。',
    },
    accentColor: '#c084fc',
    weight: 7,
    choices: [
      {
        id: 'prism_calibrate',
        label: { en: 'Calibrate the prism array', zh: '校准棱镜阵列' },
        hint: { en: 'Prism Striker: sub-weapon +1 level, full ammo and +40 Gold.', zh: '棱镜号专属：副武器 +1 级、补满弹药并获得 +40 金币。' },
        requires: onlyChassis(['prism'], { en: 'Prism Striker', zh: '棱镜号' }),
        resolve: (c) => {
          const out = c.upgradeOutcome(canUpgradeWeapon(c.build, 'sub') ? 'sub' : null);
          c.refillAmmo();
          c.gainGold(40);
          return joinOutcome(out, '+40G, ammo refilled.', '+40G，弹药补满。');
        },
      },
      {
        id: 'take_laser',
        label: { en: 'Strip the laser emitter', zh: '拆下原型激光发射器' },
        hint: { en: 'Lose 1 Hull, switch sub-weapon to Laser Cannon and refill ammo.', zh: '损失 1 点车体，副武器换为激光炮并补满弹药。' },
        requires: (b, run) => needHull(2)(b, run) ?? canSwapSub(b, run),
        resolve: (c) => {
          if (!switchSubWeapon(c.build, SUB_LASER)) {
            return { en: 'Your sub-weapon mount is locked.', zh: '副武器已锁定。' };
          }
          c.loseHull(1);
          c.refillAmmo();
          return { en: 'Mounted Laser Cannon, ammo full (-1 Hull).', zh: '已换装激光炮并补满弹药（-1 车体）。' };
        },
      },
      {
        id: 'salvage_lenses',
        label: { en: 'Salvage the crystal lenses', zh: '回收光学晶镜' },
        hint: { en: 'Gain +40 Gold.', zh: '获得 +40 金币。' },
        resolve: (c) => {
          c.gainGold(40);
          return { en: 'Sold the lenses: +40G.', zh: '售出光学晶镜：+40G。' };
        },
      },
    ],
  },
  {
    id: 'blackbox_wreck',
    title: { en: 'Encrypted Wreckage', zh: '加密残骸' },
    body: {
      en: 'An unmarked experimental hull lies half-buried in concrete. Its cockpit is gone, leaving only a sealed blackbox pulsing with emerald code.',
      zh: '一台无编号的实验车体半埋在混凝土里。驾驶舱早已损毁，只剩一只闪烁着翠绿代码的封存黑匣子。',
    },
    accentColor: '#34d399',
    acts: [1],
    weight: 8,
    available: (run, pn) => {
      const pns = pn ? [pn] : runPlayerNums(run);
      return pns.some((p) => {
        const b = getPlayerBuild(run, p);
        return !hasRelic(b, 'sealed_blackbox') && !hasRelic(b, 'awakened_blackbox');
      });
    },
    choices: [
      {
        id: 'take_blackbox',
        label: { en: 'Carry the Sealed Blackbox', zh: '带走封存黑匣子' },
        hint: { en: 'Gain Sealed Blackbox. Perhaps a terminal in Act 2 can decode it.', zh: '获得「封存黑匣子」，也许第 2 战区的终端能解开它。' },
        resolve: (c) => c.relicOutcome('sealed_blackbox'),
      },
      {
        id: 'scrap_wreck',
        label: { en: 'Strip the hull for scrap', zh: '拆解残骸换钱' },
        hint: { en: 'Gain +45 Gold.', zh: '获得 +45 金币。' },
        resolve: (c) => {
          c.gainGold(45);
          return { en: 'Stripped the unmarked hull: +45G.', zh: '拆解了残骸：+45G。' };
        },
      },
    ],
  },
  {
    id: 'blackbox_decoder',
    title: { en: 'Old-World Decoder Terminal', zh: '旧时代解码终端' },
    body: {
      en: 'A dusty bunker terminal lights up as your Sealed Blackbox approaches. Decoding the core requires either a power siphon from your hull or heavy bribed cells.',
      zh: '蒙尘的掩体终端在封存黑匣子靠近时骤然亮起。启动解码需要抽取你的车体能源，或投入大量高价电池。',
    },
    accentColor: '#34d399',
    acts: [2],
    weight: 50,
    available: (run, pn) => {
      const pns = pn ? [pn] : runPlayerNums(run);
      return pns.some((p) => hasRelic(getPlayerBuild(run, p), 'sealed_blackbox'));
    },
    choices: [
      {
        id: 'decode_hull',
        label: { en: 'Feed hull power into the decoder', zh: '抽取车体能源解码' },
        hint: { en: 'Max Hull -1; decode Sealed Blackbox into Awakened Blackbox.', zh: '车体上限 -1；将封存黑匣子解码为「觉醒黑匣子」。' },
        maxHullCost: 1,
        requires: (b) =>
          hasRelic(b, 'sealed_blackbox') ? null : { en: 'Requires Sealed Blackbox.', zh: '需要持有「封存黑匣子」。' },
        resolve: (c) => {
          c.loseMaxHull(1);
          removeRelicFromBuild(c.build, 'sealed_blackbox');
          return c.relicOutcome('awakened_blackbox', ' (-1 Max Hull)', '（-1 车体上限）');
        },
      },
      {
        id: 'decode_gold',
        label: { en: 'Buy high-grade cells (120G)', zh: '购买高能电池解码 (120G)' },
        hint: { en: 'Pay 120G; decode Sealed Blackbox into Awakened Blackbox.', zh: '支付 120G；将封存黑匣子解码为「觉醒黑匣子」。' },
        requires: (b, run) =>
          (hasRelic(b, 'sealed_blackbox') ? null : { en: 'Requires Sealed Blackbox.', zh: '需要持有「封存黑匣子」。' }) ??
          needGold(120)(b, run),
        resolve: (c) => {
          if (!c.pay(120)) return c.noGold(120);
          removeRelicFromBuild(c.build, 'sealed_blackbox');
          return c.relicOutcome('awakened_blackbox', ' (-120G)', '（-120G）');
        },
      },
      {
        id: 'sell_blackbox',
        label: { en: 'Sell the encrypted core', zh: '出售加密核心' },
        hint: { en: 'Discard Sealed Blackbox and gain +80 Gold.', zh: '交出封存黑匣子，获得 +80 金币。' },
        requires: (b) =>
          hasRelic(b, 'sealed_blackbox') ? null : { en: 'Requires Sealed Blackbox.', zh: '需要持有「封存黑匣子」。' },
        resolve: (c) => {
          removeRelicFromBuild(c.build, 'sealed_blackbox');
          c.gainGold(80);
          return { en: 'Sold the sealed core: +80G.', zh: '出售封存核心：+80G。' };
        },
      },
    ],
  },
  {
    id: 'bloodpact_altar',
    title: { en: 'Altar of the Bloodpact', zh: '血誓祭坛' },
    body: {
      en: 'The curses you carry resonate with a cracked crimson altar. An ancient chassis frame hums beneath the stone, demanding one more curse and a vow of blood.',
      zh: '你背负的诅咒与裂开的猩红祭坛产生共鸣。石台下沉睡的古老车架低鸣着，索要又一份诅咒与血誓。',
    },
    accentColor: '#f43f5e',
    acts: [1, 2, 3],
    weight: 50,
    available: (run, pn) => {
      const pns = pn ? [pn] : runPlayerNums(run);
      return pns.some((p) => {
        const b = getPlayerBuild(run, p);
        return cursedRelicCount(b) >= 2 && !hasRelic(b, 'bloodpact_sigil');
      });
    },
    choices: [
      {
        id: 'sign_bloodpact',
        label: { en: 'Seal the Bloodpact', zh: '签下血誓契约' },
        hint: { en: 'Max Hull -1; gain a Cursed relic and Bloodpact Sigil.', zh: '车体上限 -1；获得 1 件诅咒遗物与「血誓印记」。' },
        maxHullCost: 1,
        requires: (b) =>
          cursedRelicCount(b) >= 2 && !hasRelic(b, 'bloodpact_sigil')
            ? null
            : { en: 'Requires at least 2 Cursed relics.', zh: '需要至少持有 2 件诅咒遗物。' },
        resolve: (c) => {
          c.loseMaxHull(1);
          const cur = c.randomRelic(['cursed']);
          const sig = c.relicOutcome('bloodpact_sigil', ' (-1 Max Hull)', '（-1 车体上限）');
          return joinOutcome(cur, sig.en, sig.zh);
        },
      },
      {
        id: 'walk_away_altar',
        label: { en: 'Leave the altar untouched', zh: '远离祭坛' },
        hint: { en: 'Nothing happens.', zh: '什么都不做，直接离开。' },
        resolve: () => ({ en: 'You backed away from the crimson altar.', zh: '你退离了猩红祭坛。' }),
      },
    ],
  },
  {
    id: 'blackbox_archive',
    title: { en: 'Iron Protocol Archive', zh: '铁血协议核心库' },
    body: {
      en: 'An underground vault recognizes your prototype signature "00" and unlocks a sealed terminal full of tactical overrides.',
      zh: '一座地下核心库识别出了你的「00」号原型机签名，为你敞开了封存的战术覆写终端。',
    },
    accentColor: '#34d399',
    weight: 12,
    available: (run, pn) => {
      const pns = pn ? [pn] : runPlayerNums(run);
      return pns.some((p) => getPlayerBuild(run, p).chassisId === 'blackbox');
    },
    choices: [
      {
        id: 'bb_blueprint',
        label: { en: 'Download Tactical Blueprint', zh: '下载战术蓝图' },
        hint: { en: 'Blackbox-00: gain Tactical Blueprint and +40 Gold.', zh: '黑匣子零号专属：获得「战术蓝图」与 +40 金币。' },
        requires: onlyChassis(['blackbox'], { en: 'Blackbox-00', zh: '黑匣子零号' }),
        resolve: (c) => {
          c.gainGold(40);
          return c.relicOutcome('tactical_blueprint', ' (+40G)', '（+40G）');
        },
      },
      {
        id: 'bb_overclock',
        label: { en: 'Override weapon protocol', zh: '覆写武器协议' },
        hint: { en: 'Blackbox-00: lose 1 Hull, upgrade lowest weapon +1 and gain a Rare relic.', zh: '黑匣子零号专属：损失 1 点车体，最低级武器 +1 级并获得 1 件随机稀有遗物。' },
        requires: (b, run) => onlyChassis(['blackbox'], { en: 'Blackbox-00', zh: '黑匣子零号' })(b, run) ?? needHull(2)(b, run),
        resolve: (c) => {
          c.loseHull(1);
          const up = c.upgradeOutcome(c.lowestUpgradeSlot());
          const rel = c.randomRelic(['rare'], ' (-1 Hull)', '（-1 车体）');
          return joinOutcome(up, rel.en, rel.zh);
        },
      },
      {
        id: 'bb_gold',
        label: { en: 'Export supply coordinates', zh: '导出加密补给坐标' },
        hint: { en: 'Gain +90 Gold.', zh: '获得 +90 金币。' },
        resolve: (c) => {
          c.gainGold(90);
          return { en: 'Exported archive coordinates: +90G.', zh: '导出核心库坐标：+90G。' };
        },
      },
    ],
  },
  {
    id: 'revenant_forge',
    title: { en: 'Crimson Curseforge', zh: '猩红咒炉' },
    body: {
      en: 'A furnace burning with cursed embers reveals itself only to a Bloodpact hull. The runes on your armor hunger for another curse.',
      zh: '一座只对血誓车体显现的猩红熔炉在废墟中燃起，你装甲上的咒纹渴望吞噬更多诅咒。',
    },
    accentColor: '#f43f5e',
    weight: 12,
    available: (run, pn) => {
      const pns = pn ? [pn] : runPlayerNums(run);
      return pns.some((p) => getPlayerBuild(run, p).chassisId === 'revenant');
    },
    choices: [
      {
        id: 'rev_embrace_curse',
        label: { en: 'Drink from the Curseforge', zh: '饮下咒炉余火' },
        hint: { en: 'Bloodpact Husk: gain a random Cursed relic, repair 2 Hull and refill ammo.', zh: '血誓骸骨专属：获得 1 件随机诅咒遗物，恢复 2 点车体并补满弹药。' },
        requires: onlyChassis(['revenant'], { en: 'Bloodpact Husk', zh: '血誓骸骨' }),
        resolve: (c) => {
          const healed = c.repair(2);
          c.refillAmmo();
          const extraEn = healed > 0 ? ` (+${healed} Hull, ammo full)` : ' (ammo full)';
          const extraZh = healed > 0 ? `（+${healed} 车体，弹药补满）` : '（弹药补满）';
          return c.randomRelic(['cursed'], extraEn, extraZh);
        },
      },
      {
        id: 'rev_blood_forge',
        label: { en: 'Temper hull in bloodfire', zh: '血火淬炼武装' },
        hint: { en: 'Bloodpact Husk: lose 2 Hull, upgrade lowest weapon +1 and gain a Rare relic.', zh: '血誓骸骨专属：损失 2 点车体，最低级武器 +1 级并获得 1 件随机稀有遗物。' },
        requires: (b, run) => onlyChassis(['revenant'], { en: 'Bloodpact Husk', zh: '血誓骸骨' })(b, run) ?? needHull(3)(b, run),
        resolve: (c) => {
          c.loseHull(2);
          const up = c.upgradeOutcome(c.lowestUpgradeSlot());
          const rel = c.randomRelic(['rare'], ' (-2 Hull)', '（-2 车体）');
          return joinOutcome(up, rel.en, rel.zh);
        },
      },
      {
        id: 'rev_drain',
        label: { en: 'Collect furnace slag', zh: '收集炉火残渣' },
        hint: { en: 'Gain +60 Gold.', zh: '获得 +60 金币。' },
        resolve: (c) => {
          c.gainGold(60);
          return { en: 'Gathered cursed slag: +60G.', zh: '收集了咒炉残渣：+60G。' };
        },
      },
    ],
  },
  {
    id: 'chameleon_lab',
    title: { en: 'Adaptive Arsenal Lab', zh: '拟态武器试验场' },
    body: {
      en: 'Your frequent weapon refits triggered an automated weapons lab. A suspended prism core offers to rewrite your mounts on the fly.',
      zh: '你频繁的武器换装记录唤醒了一座自动化军械试验场。悬浮在中央的棱镜核心正等待同步你的武装槽位。',
    },
    accentColor: '#22d3ee',
    acts: [1, 2, 3],
    weight: 50,
    available: (run, pn) => {
      if ((run.stats.weaponSwaps ?? 0) < 2) return false;
      const pns = pn ? [pn] : runPlayerNums(run);
      return pns.some((p) => !hasRelic(getPlayerBuild(run, p), 'mimic_core'));
    },
    choices: [
      {
        id: 'sync_mimic',
        label: { en: 'Sync the Mimic Core', zh: '接入拟态核心' },
        hint: {
          en: 'Randomize Main & Sub weapons (keep levels), refill ammo, and gain Mimic Core.',
          zh: '随机重构主炮与副武器（保留等级）、补满弹药，并获得「拟态核心」。',
        },
        requires: (b) =>
          !hasRelic(b, 'mimic_core') ? null : { en: 'Already carrying Mimic Core.', zh: '已持有「拟态核心」。' },
        resolve: (c) => {
          const mainPool = MAIN_GUNS.filter((g) => g.id !== c.build.mainGun);
          if (mainPool.length > 0) switchMainGun(c.build, mainPool[c.rng.random(mainPool.length)].id);
          if (canSwapSubWeapon(c.build)) {
            const subPool = SUB_WEAPONS.filter((w) => w !== c.build.subWeapon);
            if (subPool.length > 0) switchSubWeapon(c.build, subPool[c.rng.random(subPool.length)]);
          }
          c.refillAmmo();
          return c.relicOutcome('mimic_core', ' (Loadout shifted!)', '（武装已随机重构！）');
        },
      },
      {
        id: 'test_prototype',
        label: { en: 'Calibrate current mounts', zh: '校准现有武装' },
        hint: { en: 'Upgrade lowest weapon +1 (or +60G if maxed).', zh: '最低级武器 +1 级（满级则获得 +60G）。' },
        resolve: (c) => c.upgradeOutcome(c.lowestUpgradeSlot()),
      },
    ],
  },
  {
    id: 'chameleon_chamber',
    title: { en: 'Chameleon Calibration Bay', zh: '变色龙校准舱' },
    body: {
      en: 'A morphing gantry locks onto your Chameleon-X frame, spinning up universal barrels and adaptive feed rails.',
      zh: '一座变形龙门架自动锁定了你的变色龙车体，通用炮管与自适应供弹轨同时开始预热。',
    },
    accentColor: '#22d3ee',
    weight: 12,
    available: (run, pn) => {
      const pns = pn ? [pn] : runPlayerNums(run);
      return pns.some((p) => getPlayerBuild(run, p).chassisId === 'chameleon');
    },
    choices: [
      {
        id: 'cham_overdrive',
        label: { en: 'Full-spectrum calibration', zh: '全谱过载校准' },
        hint: {
          en: 'Chameleon-X: lose 1 Hull; upgrade both Main and Sub weapons +1 level.',
          zh: '变色龙专属：损失 1 点车体；主炮与副武器同时 +1 级。',
        },
        requires: (b, run) => onlyChassis(['chameleon'], { en: 'Chameleon-X', zh: '变色龙' })(b, run) ?? needHull(2)(b, run),
        resolve: (c) => {
          c.loseHull(1);
          const m = c.upgradeOutcome(canUpgradeWeapon(c.build, 'main') ? 'main' : null);
          const s = c.upgradeOutcome(canUpgradeWeapon(c.build, 'sub') ? 'sub' : null);
          return joinOutcome(m, `${s.en} (-1 Hull)`, `${s.zh}（-1 车体）`);
        },
      },
      {
        id: 'cham_rare',
        label: { en: 'Install universal module', zh: '安装通用模组' },
        hint: {
          en: 'Chameleon-X: gain a random Rare relic and +40 Gold.',
          zh: '变色龙专属：获得 1 件随机稀有遗物与 +40 金币。',
        },
        requires: onlyChassis(['chameleon'], { en: 'Chameleon-X', zh: '变色龙' }),
        resolve: (c) => {
          c.gainGold(40);
          return c.randomRelic(['rare'], ' (+40G)', '（+40G）');
        },
      },
      {
        id: 'cham_salvage',
        label: { en: 'Salvage spare actuators', zh: '回收备用致动器' },
        hint: { en: 'Gain +70 Gold and refill ammo.', zh: '获得 +70 金币并补满弹药。' },
        resolve: (c) => {
          c.gainGold(70);
          c.refillAmmo();
          return { en: 'Salvaged actuators: +70G, ammo full.', zh: '回收备用组件：+70G，弹药补满。' };
        },
      },
    ],
  },
];
