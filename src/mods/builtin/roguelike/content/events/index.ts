import type { DelphiRng } from '../../../../../engine/rng';
import type { FieldEventChoice, FieldEventDef, RunState } from '../../types';
import { CLASSIC_EVENTS } from './classic';
import { ACT_EVENTS } from './acts';
import { CHAIN_EVENTS, type PendingChain, pendingChains } from './chains';
import { CHASSIS_EVENTS } from './chassis';
import { COOP_EVENTS } from './coop';
import { NEW_STANDALONE_EVENTS } from './newStandalone';
import { TRADE_EVENTS } from './trade';

/** Generic "take neither" choice appended to every event except deliberately negative ones */
export const LEAVE_CHOICE: FieldEventChoice = {
  id: 'leave',
  label: { en: 'Leave it be', zh: '都不选，离开' },
  hint: { en: 'Take nothing and move on.', zh: '放弃本次奇遇，直接继续前进。' },
  resolve: () => ({ en: 'Left empty-handed and moved on.', zh: '一无所取，继续前进。' }),
};

/** Append-only: draws index into the filtered pool, so reordering changes seeded runs */
const EVENT_DEFS: readonly FieldEventDef[] = [
  ...CLASSIC_EVENTS,
  ...TRADE_EVENTS,
  ...CHAIN_EVENTS,
  ...CHASSIS_EVENTS,
  ...COOP_EVENTS,
  ...ACT_EVENTS,
  ...NEW_STANDALONE_EVENTS,
];

export const FIELD_EVENTS: readonly FieldEventDef[] = EVENT_DEFS.map((e) =>
  e.noLeave ? e : { ...e, choices: [...e.choices, LEAVE_CHOICE] }
);

export const FIELD_EVENT_MAP: Readonly<Record<string, FieldEventDef>> = Object.fromEntries(
  FIELD_EVENTS.map((e) => [e.id, e])
);

/**
 * Draws the next field event: filtered by Act pool and `available`, weighted, and without repeats
 * in a run (seen events come back only once every eligible one has been seen). Records it as seen.
 */
export function drawFieldEvent(
  run: RunState,
  rng: DelphiRng,
  excludeIds?: ReadonlySet<string>,
  playerNum?: 1 | 2
): string {
  const act = (((run.act - 1) % 3) + 1) as 1 | 2 | 3;
  const seen = run.seenEventIds ?? [];
  const eligible = FIELD_EVENTS.filter(
    (e) => (!e.acts || e.acts.includes(act)) && (!e.available || e.available(run, playerNum))
  );
  const pool0 = eligible.length > 0 ? eligible : FIELD_EVENTS;
  const notExcluded = excludeIds && excludeIds.size > 0 ? pool0.filter((e) => !excludeIds.has(e.id)) : pool0;
  const pool1 = notExcluded.length > 0 ? notExcluded : pool0;
  const fresh = pool1.filter((e) => e.repeatable || !seen.includes(e.id));
  const pool = fresh.length > 0 ? fresh : pool1;

  // Chain promises ramp up: every eligible draw they were not picked doubles their weight (capped).
  const chainWeights = new Map<string, number>();
  const counted: PendingChain[] = [];
  for (const p of pendingChains(run, playerNum)) {
    const followUp = FIELD_EVENT_MAP[p.def.followUpId];
    if (!followUp) continue;
    if (followUp.acts && !followUp.acts.includes(act)) continue;
    if (followUp.available && !followUp.available(run, p.playerNum)) continue;
    if (excludeIds?.has(followUp.id)) continue;
    if (seen.includes(followUp.id)) continue;
    counted.push(p);
    chainWeights.set(followUp.id, Math.min(p.def.capWeight * 2, p.def.baseWeight * 3 * 2 ** p.waits));
  }

  const weightOf = (e: FieldEventDef) => chainWeights.get(e.id) ?? e.weight ?? 10;
  let total = 0;
  for (const e of pool) total += weightOf(e);
  let roll = rng.random(total);
  let pick = pool[pool.length - 1];
  for (const e of pool) {
    roll -= weightOf(e);
    if (roll < 0) {
      pick = e;
      break;
    }
  }
  if (!seen.includes(pick.id)) run.seenEventIds = [...seen, pick.id];

  if (counted.length > 0) {
    const waits = { ...(run.chainWaits ?? {}) };
    for (const p of counted) {
      if (pick.id === p.def.followUpId) continue;
      waits[p.key] = p.waits + 1;
    }
    run.chainWaits = waits;
  }
  return pick.id;
}
