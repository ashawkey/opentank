import type { DelphiRng } from '../../../../engine/rng';
import { CHAIN_DEFS, chainKey } from '../content/events/chains';
import { runPlayerNums } from '../state';
import type { RunState } from '../types';
import { createEventCtx } from './lootSystem';

/**
 * Settles chain promises whose window has expired (or every promise when `nextAct` is beyond the run).
 * The fallback is deterministic: fixed Gold / repair / one weapon upgrade, never a random relic.
 */
export function settleExpiredChains(run: RunState, rng: DelphiRng, nextAct: number): void {
  const notices: NonNullable<RunState['chainNotices']> = [];
  for (const pn of runPlayerNums(run)) {
    for (const def of CHAIN_DEFS) {
      const key = chainKey(def.flag, pn);
      const value = run.eventFlags?.[key] ?? 0;
      if (value <= 0) continue;
      const openedAct = run.chainOpenedAct?.[key] ?? run.act;
      if (nextAct <= openedAct + 1) continue;
      const ctx = createEventCtx(run, rng, pn);
      notices.push({ playerNum: pn, text: def.fallback(ctx, value) });
      run.eventFlags = { ...(run.eventFlags ?? {}), [key]: -1 };
      if (run.chainWaits) delete run.chainWaits[key];
      if (run.chainOpenedAct) delete run.chainOpenedAct[key];
    }
  }
  if (notices.length > 0) run.chainNotices = notices;
}
