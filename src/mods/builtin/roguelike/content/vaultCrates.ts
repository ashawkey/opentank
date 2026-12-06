import { CookieType, TILE_SIZE } from '../../../../data/constants';
import { getTankHitbox, rectsOverlap, TankEntity } from '../../../../engine/entities';
import type { GameEngine } from '../../../../engine/gameEngine';
import type { DelphiRng } from '../../../../engine/rng';
import { computeEffectiveBuildStats } from '../core/statPipeline';
import { addGold, getPlayerBuild, repairHull } from '../state';
import type { RunState, VaultCrateKind, VaultRuntimeState } from '../types';

/**
 * Vault treasure crates. Every crate is backed by a MaxCaissonArmor cookie (enemies almost never
 * pick it up) with `hideSprite = true` so the vanilla hidden-treasure icon is hidden and the
 * overlay draws a distinct 32x32 custom pixel-art crate icon per kind.
 */
export const CRATE_COOKIE = CookieType.MaxCaissonArmor;

/** A vault loot entry: a plain Roguelike score cookie or a special crate */
export type VaultLoot = CookieType | VaultCrateKind;

export const CRATE_GOLD = 60;
export const CRATE_REPAIR = 4;

/** Score cookies filling non-treasure spots in a vault */
export const VAULT_SCORE_TABLE: readonly (readonly [CookieType, number])[] = [
  [CookieType.Score500, 30],
  [CookieType.Score1000, 45],
  [CookieType.Score2000, 25],
];

export interface CrateVisualDef {
  color: string;
  palette: Readonly<Record<string, string>>;
  /** 16x16 pixel-art crate drawn at scale 2 (32x32 px) in place of the vanilla Cookie sprite */
  rows: readonly string[];
}

export const CRATE_STYLE: Readonly<Record<VaultCrateKind, CrateVisualDef>> = {
  relic: {
    color: '#c084fc',
    palette: {
      K: '#1a0b2e',
      D: '#3b0764',
      B: '#7c3aed',
      L: '#c084fc',
      G: '#facc15',
      C: '#e9d5ff',
      W: '#ffffff',
    },
    rows: [
      '..KKKKKKKKKKKK..',
      '.KGGGGGGGGGGGGK.',
      'KGBBBBBBBBBBBBGK',
      'KGBDDDDDDDDDDBGK',
      'KGBD...KK...DBGK',
      'KGBD..KWWK..DBGK',
      'KGBD.KWCCWK.DBGK',
      'KGBDKWCCCCWKDBGK',
      'KGBDKWCCCCWKDBGK',
      'KGBD.KCLCCK.DBGK',
      'KGBD..KLLK..DBGK',
      'KGBD...KK...DBGK',
      'KGBDDDDDDDDDDBGK',
      'KGBBBBBBBBBBBBGK',
      '.KGGGGGGGGGGGGK.',
      '..KKKKKKKKKKKK..',
    ],
  },
  repair: {
    color: '#4ade80',
    palette: {
      K: '#052e16',
      D: '#14532d',
      B: '#16a34a',
      L: '#4ade80',
      C: '#bbf7d0',
      W: '#ffffff',
    },
    rows: [
      '..KKKKKKKKKKKK..',
      '.KLLLLLLLLLLLLK.',
      'KLBBBBBBBBBBBBLK',
      'KLBDDDDDDDDDDBLK',
      'KLBD..KKKK..DBLK',
      'KLBD..KWWK..DBLK',
      'KLBKKKKWWKKKKBLK',
      'KLBKWWWWWWWWKBLK',
      'KLBKWWWCCWWWKBLK',
      'KLBKKKKCCKKKKBLK',
      'KLBD..KCCK..DBLK',
      'KLBD..KKKK..DBLK',
      'KLBDDDDDDDDDDBLK',
      'KLBBBBBBBBBBBBLK',
      '.KLLLLLLLLLLLLK.',
      '..KKKKKKKKKKKK..',
    ],
  },
  gold: {
    color: '#facc15',
    palette: {
      K: '#382008',
      D: '#78350f',
      B: '#b45309',
      L: '#facc15',
      C: '#eab308',
      W: '#fef9c3',
    },
    rows: [
      '..KKKKKKKKKKKK..',
      '.KLLLLLLLLLLLLK.',
      'KLBBBBBBBBBBBBLK',
      'KLBDDDDDDDDDDBLK',
      'KLBD..KKKK..DBLK',
      'KLBD.KWWWWK.DBLK',
      'KLBDKWLLLLWKDBLK',
      'KLBDKWLCCLWKDBLK',
      'KLBDKWLCCLWKDBLK',
      'KLBDKWLLLLWKDBLK',
      'KLBD.KCCCCK.DBLK',
      'KLBD..KKKK..DBLK',
      'KLBDDDDDDDDDDBLK',
      'KLBBBBBBBBBBBBLK',
      '.KLLLLLLLLLLLLK.',
      '..KKKKKKKKKKKK..',
    ],
  },
};

/** Fresh per-battle vault state (every variant's populate starts with this) */
export function resetVaultState(run: RunState): VaultRuntimeState {
  run.vault = { crates: {}, vars: {} };
  return run.vault;
}

function pickWeightedEntry<T>(rng: DelphiRng, table: readonly (readonly [T, number])[]): T {
  let total = 0;
  for (const [, w] of table) total += w;
  let roll = rng.random(total);
  for (const [entry, w] of table) {
    roll -= w;
    if (roll < 0) return entry;
  }
  return table[table.length - 1][0];
}

/**
 * Draws `n` vault rewards: at most one typed treasure crate (`VaultCrateKind`) and score cookies
 * on every other spot.
 */
export function rollVaultRewards(
  rng: DelphiRng,
  n: number,
  crateTable: readonly (readonly [VaultCrateKind, number])[],
  scoreTable: readonly (readonly [CookieType, number])[] = VAULT_SCORE_TABLE,
  treasureIndex?: number
): VaultLoot[] {
  if (n <= 0) return [];
  const out: VaultLoot[] = [];
  for (let i = 0; i < n; i++) out.push(pickWeightedEntry(rng, scoreTable));
  if (crateTable.length > 0) {
    const idx = treasureIndex !== undefined ? Math.max(0, Math.min(n - 1, treasureIndex)) : rng.random(n);
    out[idx] = pickWeightedEntry(rng, crateTable);
  }
  return out;
}

/** Draws `n` loot entries from a weighted table (at most 1 treasure crate; extras become score cookies) */
export function rollVaultLoot(rng: DelphiRng, table: readonly (readonly [VaultLoot, number])[], n: number): VaultLoot[] {
  const out: VaultLoot[] = [];
  let hasCrate = false;
  for (let i = 0; i < n; i++) {
    let pick = pickWeightedEntry(rng, table);
    if (typeof pick === 'string') {
      if (hasCrate) pick = pickWeightedEntry(rng, VAULT_SCORE_TABLE);
      else hasCrate = true;
    }
    out.push(pick);
  }
  return out;
}

/** Spawns a long-lived cookie sitting still at a 2x2 spot (playable tile coords); returns its id or -1 */
export function placeVaultCookie(engine: GameEngine, px: number, py: number, cookie: CookieType, lifeMs: number): number {
  const before = engine.cookies.length;
  const x = (px + 1) * TILE_SIZE;
  const y = (py + 1) * TILE_SIZE;
  engine.spawnCookieAt(x, y, cookie, lifeMs);
  if (engine.cookies.length === before) return -1;
  const last = engine.cookies[engine.cookies.length - 1];
  last.targetX = x;
  last.targetY = y;
  return last.id;
}

/** Places one loot entry (cookie or crate) at a 2x2 spot (playable tile coords) */
export function placeVaultLoot(engine: GameEngine, run: RunState, px: number, py: number, loot: VaultLoot, lifeMs = 45000): void {
  if (typeof loot === 'number') {
    placeVaultCookie(engine, px, py, loot, lifeMs);
    return;
  }
  const id = placeVaultCookie(engine, px, py, CRATE_COOKIE, lifeMs);
  if (id >= 0) {
    const last = engine.cookies[engine.cookies.length - 1];
    if (last && last.id === id) last.hideSprite = true;
    if (run.vault) run.vault.crates[String(id)] = loot;
  }
}

/** Drops crate entries whose cookie is gone (collected by an enemy or expired) */
export function pruneVaultCrates(engine: GameEngine, run: RunState): void {
  const crates = run.vault?.crates;
  if (!crates) return;
  for (const id of Object.keys(crates)) {
    if (!engine.cookies.some((c) => !c.dead && String(c.id) === id)) delete crates[id];
  }
}

function crateFloat(engine: GameEngine, tank: TankEntity, en: string, zh: string): void {
  engine.spawnFloatingText(en, tank.x - 16, tank.y - 14, 'Text', { kind: 'localized', en, zh });
}

/**
 * Applies a crate the player tank just collected (the cookie was marked dead right before the
 * pickup hook). Returns false when the cookie is not a tracked crate (plain vault cache).
 */
export function openVaultCrate(engine: GameEngine, run: RunState, tank: TankEntity): boolean {
  if ((run.battleNodeType !== 'vault' && run.battleNodeType !== 'blitz') || !run.vault || !tank.isPlayer) return false;
  const crates = run.vault.crates;
  const hit = getTankHitbox(tank);
  const cookie = engine.cookies.find(
    (c) => c.dead && c.lifeMs > -5000 && crates[String(c.id)] && rectsOverlap({ x: c.x, y: c.y, w: 32, h: 32 }, hit)
  );
  if (!cookie) return false;
  const kind = crates[String(cookie.id)];
  delete crates[String(cookie.id)];

  const build = getPlayerBuild(run, tank.playerNum as 1 | 2);
  const stats = computeEffectiveBuildStats(run, build, engine, tank);
  const giveGold = (base: number) => {
    const gained = Math.round(base * stats.goldMult);
    addGold(run, build.playerNum, gained);
    return gained;
  };
  build.hull = tank.armor;

  switch (kind) {
    case 'gold': {
      const g = giveGold(CRATE_GOLD);
      crateFloat(engine, tank, `GOLD CRATE +${g}G`, `金币箱 +${g}G`);
      break;
    }
    case 'repair': {
      const healed = repairHull(build, CRATE_REPAIR);
      tank.maxArmor = build.maxHull;
      tank.armor = Math.max(1, Math.min(build.maxHull, build.hull));
      build.hull = tank.armor;
      if (healed > 0) crateFloat(engine, tank, `REPAIR CRATE +${healed} HULL`, `维修箱 +${healed} 车体`);
      else {
        const g = giveGold(40);
        crateFloat(engine, tank, `REPAIR CRATE +${g}G`, `维修箱 +${g}G`);
      }
      break;
    }
    case 'relic':
      run.bonusDrafts = (run.bonusDrafts ?? 0) + 1;
      crateFloat(engine, tank, 'RELIC CRATE! +1 DRAFT', '遗物箱！战后 +1 次遗物挑选');
      break;
  }
  engine.playSfx('GetCookie');
  return true;
}
