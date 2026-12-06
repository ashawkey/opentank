import type { DelphiRng } from '../../../../engine/rng';
import { drawActLaws } from '../content/actLaws';
import { drawActBoss } from '../content/bosses';
import { drawMarketVariant } from '../content/markets';
import { drawVaultVariant } from '../content/vaults';
import { getPlayerBuild, hasRelic, runPlayerNums } from '../state';
import type { NodeType, RunState, SectorMap, SectorNode } from '../types';

const FLOORS_PER_ACT = 12; // 0..11 (Floor 11 = Act Boss)
const COLS = 5;            // 0..4

/**
 * Deterministic Slay-the-Spire style 12-floor x 5-column non-crossing DAG Sector Map Generator.
 * Uses only engine.rng (DelphiRng) for 100% replay & lockstep determinism.
 */
export function generateSectorMap(act: number, protocol: number, rng: DelphiRng, bossHistory: readonly string[] = []): SectorMap {
  // Grid of active nodes for floors 0..10 (floor 11 is the single Boss node at col 2)
  const exists: boolean[][] = Array.from({ length: FLOORS_PER_ACT }, () =>
    new Array<boolean>(COLS).fill(false)
  );
  // Edges from (floor, col) -> set of nextCols on floor+1
  const edges: Set<number>[][] = Array.from({ length: FLOORS_PER_ACT }, () =>
    Array.from({ length: COLS }, () => new Set<number>())
  );

  // 1. Generate 5 independent upward paths with non-crossing enforcement
  const startCols: number[] = [];
  const pathCount = 5;
  for (let p = 0; p < pathCount; p++) {
    let col: number;
    if (p === 0) {
      col = rng.random(COLS);
    } else if (p === 1) {
      // Ensure at least 2 distinct starting columns
      do {
        col = rng.random(COLS);
      } while (col === startCols[0]);
    } else {
      col = rng.random(COLS);
    }
    startCols.push(col);
    exists[0][col] = true;

    for (let f = 0; f < FLOORS_PER_ACT - 2; f++) {
      const candidates: number[] = [];
      for (const delta of [-1, 0, 1]) {
        const nc = col + delta;
        if (nc < 0 || nc >= COLS) continue;
        // Prevent crossing existing diagonal edges
        if (delta === -1 && col > 0 && edges[f][col - 1].has(col)) continue;
        if (delta === 1 && col < COLS - 1 && edges[f][col + 1].has(col)) continue;
        candidates.push(nc);
      }
      const nextCol = candidates.length > 0 ? candidates[rng.random(candidates.length)] : col;
      edges[f][col].add(nextCol);
      exists[f + 1][nextCol] = true;
      col = nextCol;
    }

    // Floor 10 -> Floor 11 Boss at col 2
    edges[FLOORS_PER_ACT - 2][col].add(2);
  }
  exists[FLOORS_PER_ACT - 1][2] = true;

  // 2. Assign node types using Slay-the-Spire ratio-based room bag & spacing rules
  const typeGrid: (NodeType | null)[][] = Array.from({ length: FLOORS_PER_ACT }, () =>
    new Array<NodeType | null>(COLS).fill(null)
  );

  const isUtility = (t: NodeType | null): boolean => t === 'shop' || t === 'depot';

  const hasParentMatching = (f: number, c: number, pred: (t: NodeType | null) => boolean): boolean => {
    if (f <= 0) return false;
    for (let pc = 0; pc < COLS; pc++) {
      if (edges[f - 1][pc].has(c) && pred(typeGrid[f - 1][pc])) return true;
    }
    return false;
  };
  const hasChildMatching = (f: number, c: number, pred: (t: NodeType | null) => boolean): boolean => {
    for (const nc of edges[f][c]) {
      if (pred(typeGrid[f + 1]?.[nc] ?? null)) return true;
    }
    return false;
  };
  const hasSiblingOfType = (f: number, c: number, t: NodeType): boolean => {
    if (f <= 0) return false;
    for (let pc = 0; pc < COLS; pc++) {
      if (!edges[f - 1][pc].has(c)) continue;
      for (const sc of edges[f - 1][pc]) {
        if (sc !== c && typeGrid[f][sc] === t) return true;
      }
    }
    return false;
  };

  const canPlace = (f: number, c: number, t: NodeType): boolean => {
    // Floor restrictions (StS style: no early elites/depots, no utility right before Floor 10 Depot)
    if (t === 'elite' && f < 3) return false;
    if (t === 'depot' && (f < 4 || f === 9)) return false;
    if (t === 'shop' && (f < 1 || f === 9)) return false;
    // Never chain utility nodes (shop/depot -> shop/depot) or consecutive elites
    if (isUtility(t) && (hasParentMatching(f, c, isUtility) || hasChildMatching(f, c, isUtility))) {
      return false;
    }
    if (
      t === 'elite' &&
      (hasParentMatching(f, c, (x) => x === 'elite') || hasChildMatching(f, c, (x) => x === 'elite'))
    ) {
      return false;
    }
    // Branching choices: two children of the same parent never share a special type
    if ((t === 'shop' || t === 'depot' || t === 'elite' || t === 'blitz') && hasSiblingOfType(f, c, t)) {
      return false;
    }
    return true;
  };

  const MID_FLOOR = 5;
  const fixedType = (f: number): NodeType | null => {
    if (f === 0) return 'skirmish';
    // Mid-act Treasure Vault (mirrors StS mid-act treasure row; avoids forcing a shop in the middle)
    if (f === MID_FLOOR) return 'vault';
    // Pre-boss floor (Floor 10): guaranteed Repair Depot
    if (f === FLOORS_PER_ACT - 2) return 'depot';
    if (f === FLOORS_PER_ACT - 1) return 'boss';
    return null;
  };

  const unassigned: [number, number][] = [];
  for (let f = 0; f < FLOORS_PER_ACT; f++) {
    for (let c = 0; c < COLS; c++) {
      if (!exists[f][c]) continue;
      const fixed = fixedType(f);
      if (fixed) typeGrid[f][c] = fixed;
      else unassigned.push([f, c]);
    }
  }

  // Slay-the-Spire room bag: compute balanced counts from total unassigned nodes (typically 24..30)
  // so combat nodes (skirmish/elite/blitz/vault) sit around ~60%, events ~22%+, and utility nodes stay paced.
  const totalMid = unassigned.length;
  const depotTarget = Math.max(1, Math.min(2, Math.round(totalMid * 0.07)));
  const shopTarget = Math.max(2, Math.min(3, Math.round(totalMid * 0.09)));
  const eliteTarget = Math.max(2, Math.round(totalMid * (protocol >= 1 ? 0.16 : 0.13)));
  const blitzTarget = Math.max(1, Math.round(totalMid * 0.08));
  const eventTarget = Math.max(5, Math.round(totalMid * 0.31));

  const shuffleCoords = (coords: [number, number][]): void => {
    for (let i = coords.length - 1; i > 0; i--) {
      const j = rng.random(i + 1);
      const tmp = coords[i];
      coords[i] = coords[j];
      coords[j] = tmp;
    }
  };

  const placeFromBag = (t: NodeType, count: number): void => {
    const candidates = unassigned.filter(([f, c]) => !typeGrid[f][c] && canPlace(f, c, t));
    shuffleCoords(candidates);
    let placed = 0;
    for (const [f, c] of candidates) {
      if (placed >= count) break;
      if (!typeGrid[f][c] && canPlace(f, c, t)) {
        typeGrid[f][c] = t;
        placed++;
      }
    }
  };

  // Place most-constrained room types first, then fill all remaining slots with Skirmish combats
  placeFromBag('depot', depotTarget);
  placeFromBag('shop', shopTarget);
  placeFromBag('elite', eliteTarget);
  placeFromBag('blitz', blitzTarget);
  placeFromBag('event', eventTarget);
  for (const [f, c] of unassigned) {
    if (!typeGrid[f][c]) typeGrid[f][c] = 'skirmish';
  }

  // 3. Serialize flat SectorNode list (the Act Boss is drawn now so the map can show it from the start)
  const bossId = drawActBoss(act, rng, bossHistory);
  const nodeId = (f: number, c: number) => `a${act}_f${f}_c${c}`;
  const nodes: SectorNode[] = [];
  for (let f = 0; f < FLOORS_PER_ACT; f++) {
    for (let c = 0; c < COLS; c++) {
      if (!exists[f][c] || !typeGrid[f][c]) continue;
      const nextIds = Array.from(edges[f][c])
        .sort((a, b) => a - b)
        .map((nc) => nodeId(f + 1, nc));
      const type = typeGrid[f][c]!;
      nodes.push({
        id: nodeId(f, c),
        act,
        floor: f,
        col: c,
        type,
        nextIds,
        visited: false,
        ...(type === 'boss' ? { bossId } : {}),
        ...(type === 'vault' ? { envTag: drawVaultVariant(act, rng) } : {}),
        ...(type === 'shop' ? { envTag: drawMarketVariant(act, rng) } : {}),
      });
    }
  }

  return {
    act,
    floors: FLOORS_PER_ACT,
    nodes,
  };
}

export function findSectorNode(map: SectorMap | null, id: string | null): SectorNode | undefined {
  if (!map || !id) return undefined;
  return map.nodes.find((n) => n.id === id);
}

/** Remembers the current map's boss so later Acts (Endless) avoid repeating it */
export function recordActBoss(run: RunState): void {
  const boss = run.sectorMap?.nodes.find((n) => n.type === 'boss')?.bossId;
  if (!boss) return;
  const hist = run.bossHistory ?? [];
  if (!hist.includes(boss)) hist.push(boss);
  run.bossHistory = hist;
}

/** Returns IDs of nodes the player can currently click to enter on the DAG map */
export function getSelectableNodeIds(run: RunState): string[] {
  const map = run.sectorMap;
  if (!map) return [];
  if (!run.lastCompletedNodeId) {
    return map.nodes.filter((n) => n.floor === 0).map((n) => n.id);
  }
  const prev = findSectorNode(map, run.lastCompletedNodeId);
  if (!prev) {
    return map.nodes.filter((n) => n.floor === 0).map((n) => n.id);
  }
  return prev.nextIds.slice();
}

export function advanceToNextAct(run: RunState, rng: DelphiRng): void {
  run.act += 1;
  if (run.act > 3) {
    run.endlessLoop += 1;
  }
  // Act Laws are drawn before the map (keeps the RNG order: laws, then map)
  drawActLaws(run, rng);
  run.sectorMap = generateSectorMap(run.act, run.protocol, rng, run.bossHistory ?? []);
  recordActBoss(run);
  run.currentNodeId = null;
  run.lastCompletedNodeId = null;
  // Cross-act rest: Hull fully restored (the only free full heal in a run); base +1 (not with Citadel Core)
  for (const key of ['1', '2'] as const) {
    const b = run.players[key];
    b.hull = b.maxHull;
    b.shield = b.maxShield;
  }
  const citadel = runPlayerNums(run).some((pn) => hasRelic(getPlayerBuild(run, pn), 'boss_citadel'));
  if (!citadel) run.flagHp = Math.min(run.flagMaxHp, run.flagHp + 1);
  run.phase = 'sector_map';
}
