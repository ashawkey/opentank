import type { DelphiRng } from '../../../../engine/rng';
import type { LocalizedText } from '../../../modHost';
import type { ActLawId, RunState } from '../types';

/**
 * Act Laws (Hades "Heat" / Monster Train covenant style): drawn when an Act starts and active for the
 * whole Act, shown on the sector map so the player can plan around them. Act 1 has none, Act 2 one,
 * Act 3 keeps it and adds a second (Protocol 7+: one more; Endless: three).
 */
export interface ActLawDef {
  id: ActLawId;
  name: LocalizedText;
  desc: LocalizedText;
  color: string;
}

export const ACT_LAWS: readonly ActLawDef[] = [
  {
    id: 'electronic_war',
    name: { en: 'Electronic Warfare', zh: '电子战' },
    desc: { en: 'EMP Freeze and Aegis pickups last half as long; Jammer veterans are twice as common.', zh: '电磁冻结与无敌拾取的持续时间减半；干扰型老兵出现率翻倍。' },
    color: '#7dd3fc',
  },
  {
    id: 'artillery_cover',
    name: { en: 'Artillery Cover', zh: '重炮覆盖' },
    desc: { en: 'Every 18s a telegraphed mortar barrage lands around you.', zh: '每 18 秒会有一轮带预警的迫击炮弹落在你的周围。' },
    color: '#f59e0b',
  },
  {
    id: 'steel_tide',
    name: { en: 'Steel Tide', zh: '钢铁洪流' },
    desc: { en: 'Every enemy cannon fires Heavy shells that survive one interception.', zh: '所有敌军主炮都发射重弹，可以扛住一次拦截。' },
    color: '#e2e8f0',
  },
  {
    id: 'flank_breach',
    name: { en: 'Flank Breach', zh: '侧翼突破' },
    desc: { en: '40% of enemies are Flankers that hunt you down from the side.', zh: '40% 的敌军成为侧翼猎手，会从侧面包抄你。' },
    color: '#4ade80',
  },
  {
    id: 'scorched_earth',
    name: { en: 'Scorched Earth', zh: '焦土' },
    desc: { en: 'Battles start with hostile fire patches burning across the field.', zh: '战斗开局时战场上已有敌方火区燃烧（仅灼伤我方）。' },
    color: '#fb923c',
  },
];

export const ACT_LAW_MAP: Readonly<Record<ActLawId, ActLawDef>> = Object.fromEntries(ACT_LAWS.map((l) => [l.id, l])) as Record<
  ActLawId,
  ActLawDef
>;

/** Number of laws active in this Act */
export function actLawCount(act: number, protocol: number): number {
  if (act >= 4) return 3;
  return Math.min(3, Math.max(0, act - 1) + (protocol >= 7 && act >= 2 ? 1 : 0));
}

function drawFreshLaw(laws: readonly ActLawId[], rng: DelphiRng): ActLawId | null {
  const pool = ACT_LAWS.filter((l) => !laws.includes(l.id));
  return pool.length > 0 ? pool[rng.random(pool.length)].id : null;
}

/** Called when an Act starts: keeps earlier laws (Act 3 inherits Act 2's) and draws up to the Act's count */
export function drawActLaws(run: RunState, rng: DelphiRng): void {
  const laws = (run.actLaws ?? []).slice();
  const want = actLawCount(run.act, run.protocol);
  while (laws.length > want) laws.shift();
  while (laws.length < want) {
    const id = drawFreshLaw(laws, rng);
    if (!id) break;
    laws.push(id);
  }
  run.actLaws = laws;
}

/** Intel Post: replaces the newest law with a different one. Returns false when there is nothing to reroll. */
export function rerollNewestActLaw(run: RunState, rng: DelphiRng): boolean {
  const laws = (run.actLaws ?? []).slice();
  if (laws.length === 0) return false;
  const old = laws.pop()!;
  const id = drawFreshLaw([...laws, old], rng);
  if (!id) return false;
  laws.push(id);
  run.actLaws = laws;
  return true;
}

export function hasActLaw(run: RunState, id: ActLawId): boolean {
  return run.actLaws?.includes(id) ?? false;
}
