import { PLAY_COLS, PLAY_ROWS } from '../constants';
import type { DelphiRng } from '../../engine/rng';
import { M, MapCanvas, isHardBlock, isIndestructibleMat, isWallMat } from './canvas';

const W = PLAY_COLS;
const H = PLAY_ROWS;
/** 2x2 tank footprint positions: x 0..38, y 0..28 */
const PW = W - 1;
const PH = H - 1;

/** Flag apron (2x2 position) every anchor must be reachable from */
export const APRON: readonly [number, number] = [19, 25];
/** P1 / P2 spawns and the three top enemy gates (2x2 positions) */
export const CORE_ANCHORS: readonly (readonly [number, number])[] = [
  [16, 27],
  [22, 27],
  [0, 0],
  [19, 0],
  [38, 0],
];

export interface ReserveSpec {
  extraAnchors?: readonly (readonly [number, number])[];
  reserveRects?: readonly (readonly [number, number, number, number])[];
}

function lockRect(c: MapCanvas, x: number, y: number, w: number, h: number): void {
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) {
      const cx = x + dx;
      const cy = y + dy;
      if (!c.inBounds(cx, cy)) continue;
      c.cells[cy * W + cx] = M.Empty;
      c.lock[cy * W + cx] = 1;
    }
  }
}

/**
 * Write-locks (and clears) every cell the engine or a mod needs free before any template draws:
 * the 3 enemy gates, the bottom base strip (player spawns, Flag, its ring and apron), mod anchors and rects.
 */
export function lockReservedCells(c: MapCanvas, spec: ReserveSpec): void {
  lockRect(c, 0, 0, 2, 2);
  lockRect(c, 18, 0, 4, 2);
  lockRect(c, 38, 0, 2, 2);
  lockRect(c, 16, 25, 8, 5);
  for (const [ax, ay] of spec.extraAnchors ?? []) lockRect(c, ax, ay, 2, 2);
  for (const [x, y, w, h] of spec.reserveRects ?? []) lockRect(c, x, y, w, h);
}

/** Gate exits (2 rows below each enemy gate) never start behind water / iron / crystal */
export function openGateExits(c: MapCanvas): void {
  for (const gx of [0, 19, 38]) {
    for (let y = 2; y <= 3; y++) {
      for (let x = gx; x <= gx + 1; x++) if (isHardBlock(c.get(x, y))) c.set(x, y, M.Brick);
    }
  }
}

function hardCount(c: MapCanvas, px: number, py: number): number {
  let n = 0;
  for (let dy = 0; dy <= 1; dy++) for (let dx = 0; dx <= 1; dx++) if (isHardBlock(c.get(px + dx, py + dy))) n++;
  return n;
}

/** A hard cell of this footprint is write-locked (e.g. a placed bulwark), so repair can't route through it */
function footprintLockedHard(c: MapCanvas, px: number, py: number): boolean {
  for (let dy = 0; dy <= 1; dy++) {
    for (let dx = 0; dx <= 1; dx++) if (isHardBlock(c.get(px + dx, py + dy)) && c.isLocked(px + dx, py + dy)) return true;
  }
  return false;
}

function reachable(c: MapCanvas): Uint8Array {
  const seen = new Uint8Array(PW * PH);
  const [sx, sy] = APRON;
  if (hardCount(c, sx, sy) > 0) return seen;
  const queue = new Int32Array(PW * PH);
  let head = 0;
  let tail = 0;
  seen[sy * PW + sx] = 1;
  queue[tail++] = sy * PW + sx;
  while (head < tail) {
    const p = queue[head++];
    const x = p % PW;
    const y = (p - x) / PW;
    for (let d = 0; d < 4; d++) {
      const nx = x + (d === 1 ? 1 : d === 3 ? -1 : 0);
      const ny = y + (d === 0 ? -1 : d === 2 ? 1 : 0);
      if (nx < 0 || ny < 0 || nx >= PW || ny >= PH) continue;
      const np = ny * PW + nx;
      if (seen[np] || hardCount(c, nx, ny) > 0) continue;
      seen[np] = 1;
      queue[tail++] = np;
    }
  }
  return seen;
}

/**
 * Top-row 2x2 positions the wave spawner can use (it picks any wall/water-free slot on the top row, not just
 * the 3 gates). Every slot without a hard block is returned, since bricks there can be shot away later; all of
 * them must be reachable or enemies can spawn in a sealed pocket and the stage can't be cleared.
 */
export function topSpawnSlots(c: MapCanvas): [number, number][] {
  const out: [number, number][] = [];
  for (let x = 0; x < PW; x++) if (hardCount(c, x, 0) === 0) out.push([x, 0]);
  return out;
}

/**
 * Every 2x2 position free of hard blocks. Used as repair anchors so no open pocket stays sealed off by
 * iron / crystal / water (only an amphibious hull could enter it, yet enemies and cookies can end up there).
 */
export function openSlots(c: MapCanvas): [number, number][] {
  const out: [number, number][] = [];
  for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) if (hardCount(c, x, y) === 0) out.push([x, y]);
  return out;
}

export function isConnected(c: MapCanvas, anchors: readonly (readonly [number, number])[]): boolean {
  const seen = reachable(c);
  return anchors.every(([ax, ay]) => seen[ay * PW + ax] === 1);
}

/** Hard blocker -> the closest passable look-alike (iron/crystal doors become concrete, water fords become ice) */
function softenCell(c: MapCanvas, x: number, y: number): boolean {
  const m = c.get(x, y);
  if (!isHardBlock(m) || c.isLocked(x, y)) return false;
  c.set(x, y, m === M.Water ? M.Ice : m === M.GrassWater ? M.Grass : M.Concrete);
  return true;
}

/**
 * Guarantees every anchor is 2x2-reachable from the Flag apron. Each unreachable anchor is joined to the
 * reachable region along the path that crosses the fewest hard-blocking cells (Dijkstra), and only those
 * cells are softened, so the template's look survives. Returns the number of softened cells.
 */
export function repairConnectivity(c: MapCanvas, anchors: readonly (readonly [number, number])[]): number {
  let softened = 0;
  let seen = reachable(c);
  for (const [ax, ay] of anchors) {
    if (seen[ay * PW + ax]) continue;

    // Dijkstra from the anchor; any reachable position is a goal
    const n = PW * PH;
    const dist = new Int32Array(n).fill(0x3fffffff);
    const prev = new Int32Array(n).fill(-1);
    const done = new Uint8Array(n);
    const start = ay * PW + ax;
    dist[start] = 0;
    // Bucket queue (costs are small integers)
    const buckets: number[][] = [[start]];
    let goal = -1;
    for (let d = 0; d < buckets.length && goal < 0; d++) {
      const bucket = buckets[d];
      if (!bucket) continue;
      for (let k = 0; k < bucket.length; k++) {
        const p = bucket[k];
        if (done[p] || dist[p] !== d) continue;
        done[p] = 1;
        if (seen[p]) {
          goal = p;
          break;
        }
        const x = p % PW;
        const y = (p - x) / PW;
        for (let dir = 0; dir < 4; dir++) {
          const nx = x + (dir === 1 ? 1 : dir === 3 ? -1 : 0);
          const ny = y + (dir === 0 ? -1 : dir === 2 ? 1 : 0);
          if (nx < 0 || ny < 0 || nx >= PW || ny >= PH) continue;
          const np = ny * PW + nx;
          if (done[np]) continue;
          const hard = hardCount(c, nx, ny);
          if (hard > 0 && footprintLockedHard(c, nx, ny)) continue; // can't soften reserved cells
          const nd = d + 1 + hard * 12;
          if (nd < dist[np]) {
            dist[np] = nd;
            prev[np] = p;
            (buckets[nd] ??= []).push(np);
          }
        }
      }
    }
    for (let p = goal; p >= 0; p = prev[p]) {
      const x = p % PW;
      const y = (p - x) / PW;
      for (let dy = 0; dy <= 1; dy++) for (let dx = 0; dx <= 1; dx++) if (softenCell(c, x + dx, y + dy)) softened++;
    }
    seen = reachable(c);
  }
  return softened;
}

// --- Midfield Bulwark (anti-AP screen above the Flag) ---

// Per difficulty: 2x2 crystal blocks on each side of the Flag column (x 18..21 is the first pair),
// then 2x2 iron wing blocks beyond them. Crystal stops every shell; iron stops everything but AP and costs
// an AP shell 8 life per row, so a 2-row band absorbs any single AP shell (it can still be breached).
export const BULWARK_BY_DIFF: readonly { crystal: number; iron: number; chancePct: number }[] = [
  { crystal: 2, iron: 2, chancePct: 100 }, // 0: Very Easy — x 12..27
  { crystal: 2, iron: 1, chancePct: 100 }, // 1: Easy      — x 14..25
  { crystal: 1, iron: 1, chancePct: 100 }, // 2: Normal    — x 16..23
  { crystal: 1, iron: 0, chancePct: 100 }, // 3: Hard      — x 18..21
  { crystal: 0, iron: 1, chancePct: 100 }, // 4: Evil      — iron x 18..21
  { crystal: 0, iron: 1, chancePct: 50 },  // 5: Hell      — sometimes iron x 18..21
];

/**
 * Does the template already screen Flag column x (rows 8..24, below the enemy staging rows) as strongly
 * as the bulwark would? If so the screening cells are write-locked so later passes can't downgrade them.
 */
function columnScreened(c: MapCanvas, x: number, needCrystal: boolean): boolean {
  let ironRun = 0;
  for (let y = 8; y <= 24; y++) {
    const m = c.get(x, y);
    if (m === M.Crystal) {
      c.lock[y * W + x] = 1;
      return true;
    }
    ironRun = m === M.Iron ? ironRun + 1 : 0;
    if (!needCrystal && ironRun >= 2) {
      c.lock[y * W + x] = 1;
      c.lock[(y - 1) * W + x] = 1;
      return true;
    }
  }
  return false;
}

/**
 * Screens the Flag columns (x 19..20) so shells fired straight down from the upper field can't pierce
 * into the Flag. Templates that already do it (crystal / double iron in both columns) are left alone;
 * otherwise a 2-row band is placed on a random row 8..21, preferring rows where it merges into existing
 * walls. A placement that cuts off an anchor is retried with bypass lanes, then rolled back.
 * Placed cells are write-locked. Returns the band's top row, -1 if the template screens, -2 if skipped.
 */
export function placeBulwark(
  c: MapCanvas,
  difficulty: number,
  rng: DelphiRng,
  anchors: readonly (readonly [number, number])[]
): number {
  const spec = BULWARK_BY_DIFF[Math.max(0, Math.min(5, difficulty))];
  if (rng.random(100) >= spec.chancePct) return -2;
  const needCrystal = spec.crystal > 0;
  const saved = c.lock.slice();
  if (columnScreened(c, 19, needCrystal) && columnScreened(c, 20, needCrystal)) return -1;
  c.lock.set(saved);

  const half = spec.crystal + spec.iron;
  const x0 = 20 - half * 2;
  const x1 = 19 + half * 2;
  const rows: { y: number; score: number }[] = [];
  for (let y = 8; y <= 21; y++) {
    let locked = false;
    let walls = 0;
    for (let x = x0; x <= x1; x++) {
      for (let dy = 0; dy <= 1; dy++) {
        if (c.isLocked(x, y + dy)) locked = true;
        if (isWallMat(c.get(x, y + dy))) walls++;
      }
    }
    if (!locked) rows.push({ y, score: (walls * 4 > (x1 - x0 + 1) * 2 ? 1000 : 0) + rng.random(1000) });
  }
  rows.sort((a, b) => b.score - a.score);

  for (const { y } of rows.slice(0, 8)) {
    const saved = c.cells.slice();
    for (let x = x0; x <= x1; x++) {
      const fromCenter = x < 20 ? (19 - x) >> 1 : (x - 20) >> 1;
      const m = fromCenter < spec.crystal ? M.Crystal : M.Iron;
      c.set(x, y, m);
      c.set(x, y + 1, m);
    }
    if (!isConnected(c, anchors)) {
      for (const lx of [x0 - 2, x1 + 1]) {
        for (let ly = y - 2; ly <= y + 3; ly++) {
          for (let dx = 0; dx <= 1; dx++) if (isHardBlock(c.get(lx + dx, ly))) c.set(lx + dx, ly, M.Empty);
        }
      }
    }
    if (isConnected(c, anchors)) {
      for (let x = x0; x <= x1; x++) {
        c.lock[y * W + x] = 1;
        c.lock[(y + 1) * W + x] = 1;
      }
      return y;
    }
    c.cells.set(saved);
  }
  return -2;
}

/** Caps iron + crystal at `maxPct` of the map by downgrading random unlocked iron (then crystal) to concrete */
export function capIndestructible(c: MapCanvas, rng: DelphiRng, maxPct: number): void {
  const max = Math.floor((W * H * maxPct) / 100);
  let count = c.count(isIndestructibleMat);
  if (count <= max) return;
  for (const target of [M.Iron, M.Crystal]) {
    const cand: number[] = [];
    for (let i = 0; i < W * H; i++) if (c.cells[i] === target && !c.lock[i]) cand.push(i);
    while (count > max && cand.length > 0) {
      const i = cand.splice(rng.random(cand.length), 1)[0];
      c.cells[i] = M.Concrete;
      count--;
    }
  }
}
