import type { DelphiRng } from '../../../../../engine/rng';
import type { FieldEventChoice, FieldEventDef, RunState } from '../../types';
import { CLASSIC_EVENTS } from './classic';
import { ACT_EVENTS } from './acts';
import { CHAIN_EVENTS } from './chains';
import { CHASSIS_EVENTS } from './chassis';
import { COOP_EVENTS } from './coop';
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
  let total = 0;
  for (const e of pool) total += e.weight ?? 10;
  let roll = rng.random(total);
  let pick = pool[pool.length - 1];
  for (const e of pool) {
    roll -= e.weight ?? 10;
    if (roll < 0) {
      pick = e;
      break;
    }
  }
  if (!seen.includes(pick.id)) run.seenEventIds = [...seen, pick.id];
  return pick.id;
}
