import type { DelphiRng } from '../../../../../engine/rng';
import { IRON_HOWITZER, MINEFIELD_QUEEN, PHANTOM_STALKER, SIEGE_CRUSHER } from './act1';
import { BASTION_ARCHITECT, GLACIER_LEVIATHAN, HIVE_CARRIER, TESLA_WEAVER } from './act2';
import { MIRROR_ACE, ORBITAL_ARBITER } from './act3';
import { INFERNO_JUGGERNAUT, OMEGA_CORE, TWIN_RAIL_STRIDERS } from './classic';
import type { BossBehavior, BossSpec } from './types';

export type { BossArena, BossBehavior, BossCtx, BossSpec } from './types';

/** Every Act Boss. Order is stable (draws index into the per-Act pool, so keep append-only for determinism). */
export const BOSS_LIST: readonly BossBehavior[] = [
  INFERNO_JUGGERNAUT,
  TWIN_RAIL_STRIDERS,
  OMEGA_CORE,
  MINEFIELD_QUEEN,
  SIEGE_CRUSHER,
  HIVE_CARRIER,
  GLACIER_LEVIATHAN,
  MIRROR_ACE,
  IRON_HOWITZER,
  PHANTOM_STALKER,
  TESLA_WEAVER,
  BASTION_ARCHITECT,
  ORBITAL_ARBITER,
];

export const BOSS_REGISTRY: Readonly<Record<string, BossBehavior>> = Object.fromEntries(BOSS_LIST.map((b) => [b.spec.id, b]));

/** Act 1..3 pool index for any Act (Endless Act 4 = Act 1 pool, ...) */
export function actPoolOf(act: number): 1 | 2 | 3 {
  return (((act - 1) % 3) + 1) as 1 | 2 | 3;
}

export function getBossPool(act: number): BossBehavior[] {
  const a = actPoolOf(act);
  return BOSS_LIST.filter((b) => b.spec.acts.includes(a));
}

export function getBossBehavior(id: string | null | undefined): BossBehavior {
  return (id && BOSS_REGISTRY[id]) || BOSS_LIST[0];
}

export function getBossSpec(id: string | null | undefined): BossSpec {
  return getBossBehavior(id).spec;
}

/**
 * Draws this Act's boss (shown on the sector map from the start). Bosses already in `history`
 * are avoided while the pool still has unseen ones.
 */
export function drawActBoss(act: number, rng: DelphiRng, history: readonly string[] = []): string {
  const pool = getBossPool(act);
  const fresh = pool.filter((b) => !history.includes(b.spec.id));
  const from = fresh.length > 0 ? fresh : pool;
  return from[rng.random(from.length)].spec.id;
}
