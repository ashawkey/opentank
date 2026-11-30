import type { RelicDef } from '../../types';
import { BASE_RELICS } from './base';
import { BOSS_SIGNATURE_RELICS } from './bossSignature';
import { BALANCE_V2_RELICS } from './balanceV2';
import { EVENT_RELICS } from './events';
import { EXPANSION_RELICS } from './expansion';

/**
 * Relic design rules:
 * - One sentence each: at most one condition + one effect.
 * - Stacking: `maxStacks` copies (default 1 = unique). Numeric `modifiers` add up per stack; relics with a
 *   special effect scale it per stack (`stackDesc`); drawback relics, aux cores and on/off effects stay unique.
 * - Boss relics are strong but always carry a drawback ("X, but Y"); Boss / Cursed fire-interval changes use the
 *   separate multiplicative `reloadScalePct`. Main cannons use magazines: fire interval (`fireCooldownPct`),
 *   magazine reload (`magReloadPct`) and magazine size (`magSizeFlat` / `magSizePct`) are distinct stats.
 * - Cursed relics only come from events.
 * Icons live in RlGlyphs.png (scripts/gen_rl_icons.py), keyed by relic id.
 * Append-only order: weighted draws iterate this list, so reordering changes seeded runs.
 */
export const RELICS: readonly RelicDef[] = [
  ...BASE_RELICS,
  ...BOSS_SIGNATURE_RELICS,
  ...EXPANSION_RELICS,
  ...BALANCE_V2_RELICS,
  ...EVENT_RELICS,
];

export const RELIC_MAP: Readonly<Record<string, RelicDef>> = Object.fromEntries(
  RELICS.map((r) => [r.id, r])
);

export function getRelicDef(id: string): RelicDef | undefined {
  return RELIC_MAP[id];
}

export function getRelicMaxStacks(def: RelicDef): number {
  return def.maxStacks ?? 1;
}
