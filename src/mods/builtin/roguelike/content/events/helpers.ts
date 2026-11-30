import { getChassisDef } from '../chassis';
import { getRelicDef, getRelicMaxStacks } from '../relics';
import { canSwapSubWeapon, getPlayerBuild, removeRelicFromBuild, runPlayerNums, syncBuildCapacities } from '../../state';
import type { EventCtx, EventOutcome, PlayerBuildState, Rarity, RunState } from '../../types';

/** Shared building blocks for the expansion field events (gold / relic / partner gates and trades) */

type Requires = (b: PlayerBuildState, run: RunState) => EventOutcome | null;

export function relicNames(id: string): EventOutcome {
  const name = getRelicDef(id)?.name ?? id;
  return typeof name === 'string' ? { en: name, zh: name } : name;
}

/** Relics this player may trade away: owned, of the given rarities, and not a chassis starting relic */
export function tradableRelics(b: PlayerBuildState, rarities: readonly Rarity[]): string[] {
  const starting = getChassisDef(b.chassisId).startingRelics;
  return Object.keys(b.relics).filter((id) => {
    const def = getRelicDef(id);
    return !!def && rarities.includes(def.rarity) && !starting.includes(id);
  });
}

/** Owned stackable relics that can still take another stack */
export function stackableRelics(b: PlayerBuildState): string[] {
  return Object.keys(b.relics).filter((id) => {
    const def = getRelicDef(id);
    return !!def && getRelicMaxStacks(def) > 1 && (b.relics[id] ?? 0) < getRelicMaxStacks(def);
  });
}

/** Removes one stack of a random tradable relic; returns its id (null when none) */
export function takeRandomRelic(c: EventCtx, rarities: readonly Rarity[]): string | null {
  const pool = tradableRelics(c.build, rarities);
  if (pool.length === 0) return null;
  const id = pool[c.rng.random(pool.length)];
  removeRelicFromBuild(c.build, id);
  syncBuildCapacities(c.build);
  return id;
}

export function needGold(cost: number): Requires {
  return (b) => (b.gold >= cost ? null : { en: `Needs ${cost} Gold.`, zh: `需要 ${cost} 金币。` });
}

export function needRelic(rarities: readonly Rarity[], what: EventOutcome): Requires {
  return (b) => (tradableRelics(b, rarities).length > 0 ? null : { en: `Needs a ${what.en} relic.`, zh: `需要一件${what.zh}遗物。` });
}

export const needCursed: Requires = (b) =>
  tradableRelics(b, ['cursed']).length > 0 ? null : { en: 'Needs a Cursed relic.', zh: '需要一件诅咒遗物。' };

export const needStackable: Requires = (b) =>
  stackableRelics(b).length > 0 ? null : { en: 'Needs a relic that can stack further.', zh: '需要一件尚可继续叠加的遗物。' };

export function needHull(n: number): Requires {
  return (b) => (b.hull >= n ? null : { en: `Needs ${n}+ Hull.`, zh: `车体需 ≥ ${n}。` });
}

/** Bandolier (boss relic) locks the sub-weapon mount */
export const canSwapSub: Requires = (b) =>
  canSwapSubWeapon(b) ? null : { en: 'Sub-weapon locked by Bandolier.', zh: '弹药带已锁定副武器。' };

/** Chassis-gated option (ids compared as strings so chassis added later work too) */
export function onlyChassis(ids: readonly string[], who: EventOutcome): Requires {
  return (b) => (ids.includes(b.chassisId as string) ? null : { en: `${who.en} only.`, zh: `仅限${who.zh}。` });
}

export function allOf(...rules: Requires[]): Requires {
  return (b, run) => {
    for (const r of rules) {
      const block = r(b, run);
      if (block) return block;
    }
    return null;
  };
}

/** True if the target player (or any player in the run when omitted) passes the rule */
export function anyPlayer(run: RunState, rule: Requires, playerNum?: 1 | 2): boolean {
  if (playerNum) return rule(getPlayerBuild(run, playerNum), run) === null;
  return runPlayerNums(run).some((pn) => rule(getPlayerBuild(run, pn), run) === null);
}

export function partnerOf(run: RunState, b: PlayerBuildState): PlayerBuildState {
  return getPlayerBuild(run, b.playerNum === 1 ? 2 : 1);
}

export const needPartner: Requires = (_b, run) =>
  run.playerCount === 2 ? null : { en: 'Needs a co-op partner.', zh: '需要一名合作队友。' };

export function joinOutcome(a: EventOutcome, en: string, zh: string): EventOutcome {
  return { en: `${en} ${a.en}`, zh: `${zh}${a.zh}` };
}

/** Fallback when a relic-trade choice is resolved without an eligible relic (normally blocked by `requires`) */
export const NOTHING_TO_TRADE: EventOutcome = { en: 'Nothing eligible to trade — moved on.', zh: '没有可交易的遗物，继续前进。' };
