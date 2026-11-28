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

  // 2. Assign node types with Slay-the-Spire spacing & balance rules
  const typeGrid: (NodeType | null)[][] = Array.from({ length: FLOORS_PER_ACT }, () =>
    new Array<NodeType | null>(COLS).fill(null)
  );

  const hasParentOfType = (f: number, c: number, t: NodeType): boolean => {
    if (f <= 0) return false;
    for (let pc = 0; pc < COLS; pc++) {
      if (edges[f - 1][pc].has(c) && typeGrid[f - 1][pc] === t) return true;
    }
    return false;
  };
  const hasChildOfType = (f: number, c: number, t: NodeType): boolean => {
    for (const nc of edges[f][c]) if (typeGrid[f + 1]?.[nc] === t) return true;
    return false;
  };

  const rollMidNodeType = (f: number, c: number): NodeType => {
    const eliteBonus = protocol >= 1 ? 6 : 0;
    for (let attempt = 0; attempt < 16; attempt++) {
      const r = rng.random(100);
      let candidate: NodeType;
      if (f >= 3 && r < 18 + eliteBonus) {
        candidate = 'elite';
      } else if (r < 36 + eliteBonus) {
        candidate = 'event';
      } else if (r < 58 + eliteBonus) {
        candidate = 'shop';
      } else if (f >= 4 && r < 63 + eliteBonus) {
        candidate = 'depot';
      } else if (r < 75 + eliteBonus) {
        candidate = rng.random(2) === 0 ? 'blitz' : 'vault';
      } else {
        candidate = 'skirmish';
      }

      // Disallow consecutive elite / shop / depot on the same path (the fixed floors 5 / 10 are
      // assigned first, so their children are checked too)
      if (
        (candidate === 'elite' || candidate === 'shop' || candidate === 'depot') &&
        (hasParentOfType(f, c, candidate) || hasChildOfType(f, c, candidate))
      ) {
        continue;
      }
      // Keep Floor 9 free of depots since Floor 10 is guaranteed Depot
      if (f === 9 && candidate === 'depot') continue;
      return candidate;
    }
    return 'skirmish';
  };

  const MID_FLOOR = 5;
  const fixedType = (f: number, c: number): NodeType | null => {
    if (f === 0) return 'skirmish';
    // Mid-act breather: alternating Black Market & Vault
    if (f === MID_FLOOR) return (c + act) % 2 === 0 ? 'shop' : 'vault';
    // Pre-boss floor (Floor 10): guaranteed Repair Depot
    if (f === FLOORS_PER_ACT - 2) return 'depot';
    if (f === FLOORS_PER_ACT - 1) return 'boss';
    return null;
  };
  for (let f = 0; f < FLOORS_PER_ACT; f++) {
    for (let c = 0; c < COLS; c++) {
      if (exists[f][c]) typeGrid[f][c] = fixedType(f, c);
    }
  }
  for (let f = 0; f < FLOORS_PER_ACT; f++) {
    for (let c = 0; c < COLS; c++) {
      if (exists[f][c] && !typeGrid[f][c]) typeGrid[f][c] = rollMidNodeType(f, c);
    }
  }

  // Guarantee at least 1 Shop and 1 Elite exist in the Act
  const allMidCoords: [number, number][] = [];
  let hasShop = false;
  let hasElite = false;
  for (let f = 2; f <= 8; f++) {
    for (let c = 0; c < COLS; c++) {
      if (!exists[f][c]) continue;
      if (typeGrid[f][c] === 'shop') hasShop = true;
      if (typeGrid[f][c] === 'elite') hasElite = true;
      if (f !== 5) allMidCoords.push([f, c]);
    }
  }
  if (!hasShop && allMidCoords.length > 0) {
    const [sf, sc] = allMidCoords[rng.random(allMidCoords.length)];
    typeGrid[sf][sc] = 'shop';
  }
  if (!hasElite && allMidCoords.length > 1) {
    const highCoords = allMidCoords.filter(([f]) => f >= 3 && typeGrid[f] !== undefined);
    if (highCoords.length > 0) {
      const [ef, ec] = highCoords[rng.random(highCoords.length)];
      if (typeGrid[ef][ec] !== 'shop') typeGrid[ef][ec] = 'elite';
    }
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
