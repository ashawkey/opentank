/**
 * Repair Depot (campfire style): every currently available action is offered and the player takes
 * exactly one. Unavailable actions are hidden and `supply` is always available, so a depot is never
 * a dead node. The choice list is derived from the run state only, so host and guest always agree.
 *
 * Deliberately short and obvious:
 *   heal (3 Hull) / base (2 Base HP) / main (+1 Lv) / sub (+1 Lv) / refill (sub ammo) / supply (80G)
 */
import { WeaponType } from '../../../../data/constants';
import type { DelphiRng } from '../../../../engine/rng';
import { getLocalizedWeaponName } from '../render/visualRegistry';
import {
  addGold,
  canUpgradeWeapon,
  getPlayerBuild,
  getRelicStacks,
  hasRelic,
  maxAmmoFor,
  repairHull,
  upgradeWeapon,
} from '../state';
import type { DepotChoiceId, RunState } from '../types';
import { describeOffer } from './lootSystem';

/** Display / evaluation order of the depot cards */
export const DEPOT_CHOICES: readonly DepotChoiceId[] = ['heal', 'base', 'main', 'sub', 'refill', 'supply'];

/** Hull & Base repaired by a Depot (dropped to 1 at Protocol 8+; +1 Hull per Field Toolkit). 0 Hull with Chrono-Trigger Core. */
export const DEPOT_HEAL_BASE = 3;
export const DEPOT_HEAL_PROTOCOL8 = 1;
export const DEPOT_BASE_REPAIR = 2;
export const DEPOT_BASE_REPAIR_PROTOCOL8 = 1;
export const DEPOT_SUPPLY_GOLD = 80;

export function getDepotRepairAmount(run: RunState, playerNum: 1 | 2): number {
  const b = getPlayerBuild(run, playerNum);
  if (hasRelic(b, 'boss_hyper_overclock') || b.chassisId === 'revenant') return 0;
  const base = run.protocol >= 8 ? DEPOT_HEAL_PROTOCOL8 : DEPOT_HEAL_BASE;
  return base + getRelicStacks(b, 'field_toolkit');
}

export function getDepotBaseRepairAmount(run: RunState): number {
  return run.protocol >= 8 ? DEPOT_BASE_REPAIR_PROTOCOL8 : DEPOT_BASE_REPAIR;
}

function subAmmoMax(b: ReturnType<typeof getPlayerBuild>): number {
  return maxAmmoFor(b.subWeapon as WeaponType, b);
}

function isAvailable(run: RunState, playerNum: 1 | 2, choice: DepotChoiceId): boolean {
  const b = getPlayerBuild(run, playerNum);
  switch (choice) {
    case 'heal':
      return b.hull < b.maxHull && getDepotRepairAmount(run, playerNum) > 0;
    case 'base':
      return run.flagHp < run.flagMaxHp;
    case 'main':
    case 'sub':
      return canUpgradeWeapon(b, choice);
    case 'refill':
      return b.specialAmmo < subAmmoMax(b);
    case 'supply':
      return true;
  }
}

/** Every action this player can take at the depot right now (table order; never empty) */
export function getDepotChoices(run: RunState, playerNum: 1 | 2): DepotChoiceId[] {
  return DEPOT_CHOICES.filter((c) => isAvailable(run, playerNum, c));
}

/** Applies one depot action. Returns false (and changes nothing) if it is not available. */
export function applyDepotChoice(run: RunState, playerNum: 1 | 2, choice: DepotChoiceId, _rng: DelphiRng): boolean {
  const b = getPlayerBuild(run, playerNum);
  if (!isAvailable(run, playerNum, choice)) return false;
  switch (choice) {
    case 'heal':
      repairHull(b, getDepotRepairAmount(run, playerNum));
      return true;
    case 'base':
      run.flagHp = Math.min(run.flagMaxHp, run.flagHp + getDepotBaseRepairAmount(run));
      return true;
    case 'main':
    case 'sub':
      return upgradeWeapon(b, choice);
    case 'refill':
      b.specialAmmo = subAmmoMax(b);
      return true;
    case 'supply':
      addGold(run, playerNum, DEPOT_SUPPLY_GOLD);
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
  switch (choice) {
    case 'heal': {
      const amt = getDepotRepairAmount(run, playerNum);
      return {
        title: zh ? '抢修车体' : 'Repair Hull',
        tag: `+${amt} ${zh ? '车体' : 'HULL'}`,
        desc: zh ? `修复 ${amt} 点车体。` : `Repair ${amt} Hull.`,
        tone: 'jade',
      };
    }
    case 'base': {
      const amt = getDepotBaseRepairAmount(run);
      return {
        title: zh ? '修复基地' : 'Repair Base',
        tag: `+${amt} ${zh ? '基地' : 'BASE'}`,
        desc: zh ? `修复 ${amt} 点基地耐久。` : `Repair ${amt} Base HP.`,
        tone: 'blue',
      };
    }
    case 'main':
    case 'sub': {
      const d = describeOffer(b, 'upgrade', choice, lang);
      return { title: d.title, tag: d.tag, desc: d.desc, tone: 'gold' };
    }
    case 'refill':
      return {
        title: zh ? '补充弹药' : 'Refill Ammo',
        tag: zh ? '弹药全满' : 'FULL AMMO',
        desc: zh
          ? `${getLocalizedWeaponName(b.subWeapon as WeaponType, lang)}弹药补满（${subAmmoMax(b)} 发）。`
          : `Refill ${getLocalizedWeaponName(b.subWeapon as WeaponType, lang)} ammo (${subAmmoMax(b)} rounds).`,
        tone: 'silver',
      };
    case 'supply':
      return {
        title: zh ? '补给' : 'Resupply',
        tag: `+${DEPOT_SUPPLY_GOLD}G`,
        desc: zh ? `获得 ${DEPOT_SUPPLY_GOLD} 金币。` : `Gain ${DEPOT_SUPPLY_GOLD} Gold.`,
        tone: 'gold',
      };
  }
}
