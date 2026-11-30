/**
 * Iron Protocol event / chain simulation.
 * Run with: npx vite-node scripts/eventSim.ts
 *
 * Pure logical model (no battle engine): samples a 3-Act route, draws field events with the real
 * weighted pool, opens every chain it sees, and reports chain resolution/fallback rates.
 */
import { DelphiRng } from '../src/engine/rng';
import { CHAIN_DEFS, chainKey, pendingChains } from '../src/mods/builtin/roguelike/content/events/chains';
import { drawFieldEvent } from '../src/mods/builtin/roguelike/content/events';
import { createFreshRunState } from '../src/mods/builtin/roguelike/state';
import { settleExpiredChains } from '../src/mods/builtin/roguelike/systems/chainSystem';

type Mode = 'random' | 'hunt';

const OPEN_VALUE: Record<string, number> = {
  stranded_scout: 1,
  bounty_board: 60,
  buried_cache: 1,
  deserter_engineer: 1,
  signal_relay: 2,
  pow_camp: 1,
  coded_ledger: 2,
  wrecked_command: 1,
};

function eventsThisAct(rng: DelphiRng, mode: Mode): number {
  if (mode === 'hunt') return 4;
  let n = 0;
  for (let floor = 0; floor < 8; floor++) {
    const pct = floor < 2 ? 36 : 18; // runDirector: early floors roll 36%, later 18%
    if (rng.random(100) < pct) n++;
  }
  return n;
}

function resolveChain(run: ReturnType<typeof createFreshRunState>, def: (typeof CHAIN_DEFS)[number]): void {
  const key = chainKey(def.flag, 1);
  run.eventFlags = { ...(run.eventFlags ?? {}), [key]: -1 };
  if (run.chainWaits) delete run.chainWaits[key];
  if (run.chainOpenedAct) delete run.chainOpenedAct[key];
}

function runOnce(seed: number, mode: Mode) {
  const rng = new DelphiRng(seed);
  const run = createFreshRunState('vanguard', 0);
  const stats = { events: 0, opened: 0, resolved: 0, fallback: 0 };
  const byOpen = new Map<string, { opened: number; resolved: number; fallback: number }>();
  for (const def of CHAIN_DEFS) byOpen.set(def.id, { opened: 0, resolved: 0, fallback: 0 });

  for (let act = 1; act <= 3; act++) {
    run.act = act;
    const count = eventsThisAct(rng, mode);
    for (let i = 0; i < count; i++) {
      stats.events++;
      const id = drawFieldEvent(run, rng, undefined, 1);
      const def = CHAIN_DEFS.find((c) => c.followUpId === id);
      if (def) {
        stats.resolved++;
        byOpen.get(def.id)!.resolved++;
        resolveChain(run, def);
        continue;
      }
      const opener = CHAIN_DEFS.find((c) => c.openerId === id);
      if (opener) {
        const key = chainKey(opener.flag, 1);
        run.eventFlags = { ...(run.eventFlags ?? {}), [key]: OPEN_VALUE[id] ?? 1 };
        run.chainWaits = { ...(run.chainWaits ?? {}), [key]: 0 };
        run.chainOpenedAct = { ...(run.chainOpenedAct ?? {}), [key]: act };
        stats.opened++;
        byOpen.get(opener.id)!.opened++;
      }
    }
    const nextAct = act + 1;
    const expiring = pendingChains(run, 1).filter((p) => nextAct > p.openedAct + 1);
    if (expiring.length > 0) {
      stats.fallback += expiring.length;
      for (const p of expiring) byOpen.get(p.def.id)!.fallback++;
      settleExpiredChains(run, rng, nextAct);
    }
  }
  const remaining = pendingChains(run, 1);
  if (remaining.length > 0) {
    stats.fallback += remaining.length;
    for (const p of remaining) byOpen.get(p.def.id)!.fallback++;
    settleExpiredChains(run, rng, 99);
  }
  return { stats, byOpen };
}

function main(): void {
  const runs = 5000;
  for (const mode of ['random', 'hunt'] as Mode[]) {
    let events = 0;
    let opened = 0;
    let resolved = 0;
    let fallback = 0;
    const perChain = new Map<string, { opened: number; resolved: number; fallback: number }>();
    for (const def of CHAIN_DEFS) perChain.set(def.id, { opened: 0, resolved: 0, fallback: 0 });
    for (let i = 0; i < runs; i++) {
      const r = runOnce(10_000 + i, mode);
      events += r.stats.events;
      opened += r.stats.opened;
      resolved += r.stats.resolved;
      fallback += r.stats.fallback;
      for (const [id, v] of r.byOpen) {
        const acc = perChain.get(id)!;
        acc.opened += v.opened;
        acc.resolved += v.resolved;
        acc.fallback += v.fallback;
      }
    }
    const pct = (n: number, d: number) => (d > 0 ? ((n / d) * 100).toFixed(1) + '%' : '-');
    console.log(`\n=== ${mode} route (${runs} runs) ===`);
    console.log(`events/run: ${(events / runs).toFixed(2)}`);
    console.log(`chains opened/run: ${(opened / runs).toFixed(2)}`);
    console.log(`follow-up resolved: ${resolved} / ${opened} (${pct(resolved, opened)})`);
    console.log(`fallback settled: ${fallback} / ${opened} (${pct(fallback, opened)})`);
    console.log('chain          opened  resolved  fallback  resolve%');
    for (const def of CHAIN_DEFS) {
      const v = perChain.get(def.id)!;
      console.log(
        `${def.id.padEnd(14)} ${String(v.opened).padStart(6)}  ${String(v.resolved).padStart(8)}  ${String(v.fallback).padStart(8)}  ${pct(v.resolved, v.opened).padStart(7)}`
      );
    }
  }
}

main();
