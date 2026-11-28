/**
 * Repair Depot (campfire style): every currently available action is offered and the player takes
 * exactly one. Unavailable actions are hidden, and `supply` is always available, so a depot is never
 * a dead node (balance v2 §9.3). The choice list is derived from the run state only, so host and
 * guest always agree on it.
 */
import { WeaponType } from '../../../../data/constants';
import type { DelphiRng } from '../../../../engine/rng';
import { getRelicDef, getRelicMaxStacks } from '../content/relics';
import { MAX_WEAPON_LEVEL, getMainGunDef } from '../content/weapons';
import { getLocalizedWeaponName } from '../render/visualRegistry';
import {
  addGold,
  canGainRelic,
  canUpgradeWeapon,
  getPlayerBuild,
  getRelicStacks,
  grantRelicToBuild,
  hasRelic,
  maxAmmoFor,
  removeRelicFromBuild,
  repairHull,
  syncBuildCapacities,
  upgradeWeapon,
} from '../state';
import type { DepotChoiceId, PlayerBuildState, RunState } from '../types';
import { describeOffer } from './lootSystem';

/** Display / evaluation order of the depot cards */
export const DEPOT_CHOICES: readonly DepotChoiceId[] = [
  'heal',
  'main',
  'sub',
  'mastery_drum',
  'mastery_breech',
  'mastery_sub',
  'reinforce',
  'refine',
  'purge',
  'base',
  'supply',
];

export const DEPOT_SUPPLY_GOLD = 40;
export const DEPOT_REINFORCE_MAX = 2;

/** Hull repaired by a Depot (30% of max, min 2; 20% at Protocol 8+; +1 per Field Toolkit). 0 with Chrono-Trigger Core. */
export function getDepotRepairAmount(run: RunState, playerNum: 1 | 2): number {
  const b = getPlayerBuild(run, playerNum);
  if (hasRelic(b, 'boss_hyper_overclock')) return 0;
  const pct = run.protocol >= 8 ? 0.2 : 0.3;
  return Math.max(2, Math.round(b.maxHull * pct)) + getRelicStacks(b, 'field_toolkit');
}

/** Owned non-cursed relics that can take another stack (Refine candidates, in ownership order) */
export function getRefinableRelics(b: PlayerBuildState): string[] {
  return Object.keys(b.relics).filter((id) => {
    const def = getRelicDef(id);
    return !!def && def.rarity !== 'cursed' && getRelicMaxStacks(def) > 1 && canGainRelic(b, id);
  });
}

/** The cursed relic Purge would remove (first one owned) */
export function getPurgeTarget(b: PlayerBuildState): string | null {
  return Object.keys(b.relics).find((id) => getRelicDef(id)?.rarity === 'cursed') ?? null;
}

function refillSubAmmo(b: PlayerBuildState): void {
  b.specialAmmo = Math.max(b.specialAmmo, maxAmmoFor(b.subWeapon as WeaponType, b));
}

function isAvailable(run: RunState, b: PlayerBuildState, playerNum: 1 | 2, choice: DepotChoiceId): boolean {
  switch (choice) {
    case 'heal':
      return b.hull < b.maxHull && getDepotRepairAmount(run, playerNum) > 0;
    case 'main':
    case 'sub':
      return canUpgradeWeapon(b, choice);
    case 'mastery_drum':
    case 'mastery_breech':
      return b.mainLevel >= MAX_WEAPON_LEVEL && !b.mainMastery;
    case 'mastery_sub':
      return b.subLevel >= MAX_WEAPON_LEVEL && !b.subMastery;
    case 'reinforce':
      return (b.reinforceCount ?? 0) < DEPOT_REINFORCE_MAX;
    case 'refine':
      return getRefinableRelics(b).length > 0;
    case 'purge':
      return getPurgeTarget(b) !== null;
    case 'base':
      return run.flagHp < run.flagMaxHp;
    case 'supply':
      return true;
  }
}

/** Every action this player can take at the depot right now (table order; never empty) */
export function getDepotChoices(run: RunState, playerNum: 1 | 2): DepotChoiceId[] {
  const b = getPlayerBuild(run, playerNum);
  return DEPOT_CHOICES.filter((c) => isAvailable(run, b, playerNum, c));
}

/** Applies one depot action. Returns false (and changes nothing) if it is not available. */
export function applyDepotChoice(run: RunState, playerNum: 1 | 2, choice: DepotChoiceId, rng: DelphiRng): boolean {
  const b = getPlayerBuild(run, playerNum);
  if (!isAvailable(run, b, playerNum, choice)) return false;
  switch (choice) {
    case 'heal':
      repairHull(b, getDepotRepairAmount(run, playerNum));
      refillSubAmmo(b);
      return true;
    case 'main':
    case 'sub':
      return upgradeWeapon(b, choice);
    case 'mastery_drum':
      b.mainMastery = 'drum';
      return true;
    case 'mastery_breech':
      b.mainMastery = 'breech';
      return true;
    case 'mastery_sub':
      b.subMastery = true;
      return true;
    case 'reinforce':
      b.hullMaxBonus += 1;
      syncBuildCapacities(b);
      repairHull(b, 1);
      b.reinforceCount = (b.reinforceCount ?? 0) + 1;
      return true;
    case 'refine': {
      const pool = getRefinableRelics(b);
      return grantRelicToBuild(b, pool[rng.random(pool.length)], true, run);
    }
    case 'purge': {
      const id = getPurgeTarget(b)!;
      while (getRelicStacks(b, id) > 0) removeRelicFromBuild(b, id);
      return true;
    }
    case 'base':
      run.flagHp += 1;
      return true;
    case 'supply':
      addGold(run, playerNum, DEPOT_SUPPLY_GOLD);
      b.specialAmmo = maxAmmoFor(b.subWeapon as WeaponType, b);
      return true;
  }
}

export type DepotTone = 'silver' | 'blue' | 'gold' | 'red' | 'jade';

/** Card text for one depot action */
export function describeDepotChoice(
  run: RunState,
  playerNum: 1 | 2,
  choice: DepotChoiceId,
  lang: 'en' | 'zh'
): { title: string; tag: string; desc: string; tone: DepotTone } {
  const zh = lang === 'zh';
  const b = getPlayerBuild(run, playerNum);
  const relicName = (id: string) => {
    const def = getRelicDef(id);
    return def ? (typeof def.name === 'string' ? def.name : def.name[lang]) : id;
  };
  const mainName = () => {
    const n = getMainGunDef(b.mainGun).name;
    return typeof n === 'string' ? n : n[lang];
  };
  switch (choice) {
    case 'heal': {
      const amt = getDepotRepairAmount(run, playerNum);
      return {
        title: zh ? '抢修车体' : 'Repair Hull',
        tag: `+${amt} ${zh ? '车体' : 'HULL'}`,
        desc: zh ? `修复 ${amt} 点车体，并补满副武器弹药。` : `Repair ${amt} Hull and refill sub-weapon ammo.`,
        tone: 'jade',
      };
    }
    case 'main':
    case 'sub': {
      const d = describeOffer(b, 'upgrade', choice, lang);
      return { title: d.title, tag: d.tag, desc: d.desc, tone: 'gold' };
    }
    case 'mastery_drum':
      return {
        title: zh ? `${mainName()} · 转轮弹鼓` : `${mainName()} · Drum Magazine`,
        tag: zh ? '主炮专精' : 'MAIN MASTERY',
        desc: zh ? '主炮弹匣容量 +50%。主炮专精只能选一种，永久生效。' : 'Main-cannon magazine +50%. Only one main mastery; permanent.',
        tone: 'gold',
      };
    case 'mastery_breech':
      return {
        title: zh ? `${mainName()} · 速换炮闩` : `${mainName()} · Rapid Breech`,
        tag: zh ? '主炮专精' : 'MAIN MASTERY',
        desc: zh ? '主炮弹匣换弹时间 -30%。主炮专精只能选一种，永久生效。' : 'Magazine reload -30%. Only one main mastery; permanent.',
        tone: 'gold',
      };
    case 'mastery_sub':
      return {
        title: zh ? `${getLocalizedWeaponName(b.subWeapon as WeaponType, lang)} · 专精` : `${getLocalizedWeaponName(b.subWeapon as WeaponType, lang)} Mastery`,
        tag: zh ? '副武器专精' : 'SUB MASTERY',
        desc: zh ? '副武器弹药上限 +50%，射击间隔 -20%。' : 'Sub-weapon ammo cap +50% and fire interval -20%.',
        tone: 'gold',
      };
    case 'reinforce': {
      const used = b.reinforceCount ?? 0;
      return {
        title: zh ? '加固装甲' : 'Reinforce Armor',
        tag: `+1 ${zh ? '车体上限' : 'MAX HULL'}`,
        desc: zh
          ? `车体上限 +1，并修复 1 点车体（本局已用 ${used}/${DEPOT_REINFORCE_MAX} 次）。`
          : `+1 max Hull and repair 1 Hull (used ${used}/${DEPOT_REINFORCE_MAX} this run).`,
        tone: 'jade',
      };
    }
    case 'refine': {
      const names = getRefinableRelics(b).map(relicName);
      return {
        title: zh ? '精炼遗物' : 'Refine Relic',
        tag: zh ? '+1 层' : '+1 STACK',
        desc: zh
          ? `随机一件可叠加的遗物 +1 层：${names.join('、')}。`
          : `A random stackable relic gains +1 stack: ${names.join(', ')}.`,
        tone: 'blue',
      };
    }
    case 'purge': {
      const id = getPurgeTarget(b);
      return {
        title: zh ? '净化诅咒' : 'Purge Curse',
        tag: zh ? '移除诅咒' : 'REMOVE CURSE',
        desc: zh ? `移除「${id ? relicName(id) : ''}」（全部层数）。` : `Remove ${id ? relicName(id) : ''} (all stacks).`,
        tone: 'red',
      };
    }
    case 'base':
      return {
        title: zh ? '修复基地' : 'Repair Base',
        tag: `+1 ${zh ? '基地' : 'BASE'}`,
        desc: zh ? '修复 1 点基地耐久。' : 'Repair 1 Base HP.',
        tone: 'blue',
      };
    case 'supply':
      return {
        title: zh ? '补给' : 'Resupply',
        tag: `+${DEPOT_SUPPLY_GOLD}G`,
        desc: zh
          ? `获得 ${DEPOT_SUPPLY_GOLD} 金币，并补满副武器弹药。`
          : `Gain ${DEPOT_SUPPLY_GOLD} Gold and refill sub-weapon ammo.`,
        tone: 'silver',
      };
  }
}
