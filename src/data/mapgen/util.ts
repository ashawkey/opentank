import { M, MapCanvas, MatFn } from './canvas';
import type { TemplateCtx } from './types';

export interface MazeOptions {
  x0: number;
  y0: number;
  cols: number;
  rows: number;
  /** Wall thickness (1 or 2); corridors are always 2 wide */
  t: number;
  /** Material of the solid fill and the posts between cells */
  post: MatFn;
  /** Material of each closed wall segment (rolled per segment) */
  seg: MatFn;
  corridor: MatFn;
  /** Chance (%) to open an extra wall segment, creating loops */
  loopPct: number;
  /** Number of 2-wide exits carved from the bottom cell row down to `exitTo` */
  exits: number;
  exitTo: number;
}

/** Randomized-DFS perfect maze of 2x2 cells (period 2 + t), plus loops and bottom exits. */
export function carveMaze(c: MapCanvas, x: TemplateCtx, o: MazeOptions): void {
  const P = 2 + o.t;
  const areaW = o.cols * P - o.t;
  const areaH = o.rows * P - o.t;
  c.rect(o.x0, o.y0, areaW, Math.max(areaH, o.exitTo - o.y0 + 1), o.post);
  const cx = (i: number) => o.x0 + i * P;
  const cy = (j: number) => o.y0 + j * P;
  for (let j = 0; j < o.rows; j++) for (let i = 0; i < o.cols; i++) c.rect(cx(i), cy(j), 2, 2, o.corridor);

  // open[(j * cols + i) * 2 + 0] = east wall open, +1 = south wall open
  const open = new Uint8Array(o.cols * o.rows * 2);
  const seen = new Uint8Array(o.cols * o.rows);
  const stack: number[] = [x.r(o.cols * o.rows)];
  seen[stack[0]] = 1;
  while (stack.length > 0) {
    const cur = stack[stack.length - 1];
    const i = cur % o.cols;
    const j = (cur - i) / o.cols;
    const nb: number[] = [];
    if (i > 0 && !seen[cur - 1]) nb.push(cur - 1);
    if (i < o.cols - 1 && !seen[cur + 1]) nb.push(cur + 1);
    if (j > 0 && !seen[cur - o.cols]) nb.push(cur - o.cols);
    if (j < o.rows - 1 && !seen[cur + o.cols]) nb.push(cur + o.cols);
    if (nb.length === 0) {
      stack.pop();
      continue;
    }
    const nxt = nb[x.r(nb.length)];
    const a = Math.min(cur, nxt);
    open[a * 2 + (Math.abs(nxt - cur) === 1 ? 0 : 1)] = 1;
    seen[nxt] = 1;
    stack.push(nxt);
  }

  for (let j = 0; j < o.rows; j++) {
    for (let i = 0; i < o.cols; i++) {
      const k = j * o.cols + i;
      if (i < o.cols - 1) {
        const isOpen = open[k * 2] === 1 || x.chance(o.loopPct);
        c.rect(cx(i) + 2, cy(j), o.t, 2, isOpen ? o.corridor : o.seg);
      }
      if (j < o.rows - 1) {
        const isOpen = open[k * 2 + 1] === 1 || x.chance(o.loopPct);
        c.rect(cx(i), cy(j) + 2, 2, o.t, isOpen ? o.corridor : o.seg);
      }
    }
  }

  const bottom = cy(o.rows - 1) + 2;
  // Left border wall (when the maze starts inside the map) so the edge isn't a bare lane
  if (o.x0 >= o.t) {
    for (let j = 0; j < o.rows; j++) {
      c.rect(o.x0 - o.t, cy(j), o.t, 2, x.chance(o.loopPct) ? o.corridor : o.seg);
      if (j < o.rows - 1) c.rect(o.x0 - o.t, cy(j) + 2, o.t, o.t, o.post);
    }
  }
  const used = new Set<number>();
  for (let e = 0; e < o.exits; e++) {
    const i = x.r(o.cols);
    if (used.has(i)) continue;
    used.add(i);
    c.rect(cx(i), bottom, 2, Math.max(0, o.exitTo - bottom + 1), o.corridor);
  }
}

/**
 * Meandering horizontal river of thickness `t` from x 0 to 39 starting near row y; returns the
 * river's top row per column so callers can place bridges.
 */
export function meanderH(
  c: MapCanvas,
  x: TemplateCtx,
  y: number,
  t: number,
  m: MatFn,
  yMin: number,
  yMax: number
): number[] {
  const tops: number[] = [];
  let cur = y;
  for (let col = 0; col < 40; col++) {
    if (col % 3 === 0 && x.chance(45)) cur = Math.max(yMin, Math.min(yMax - t + 1, cur + (x.chance(50) ? 1 : -1)));
    tops.push(cur);
    c.rect(col, cur, 1, t, m);
    // keep the band 2x2-thick where it steps, so it reads as one continuous river
    if (col > 0 && tops[col - 1] !== cur) c.rect(col, Math.min(cur, tops[col - 1]), 1, t + 1, m);
  }
  return tops;
}

/** Vertical counterpart of meanderH (x 0..39 -> rows y0..y1) */
export function meanderV(
  c: MapCanvas,
  x: TemplateCtx,
  col: number,
  t: number,
  m: MatFn,
  y0: number,
  y1: number
): number[] {
  const lefts: number[] = [];
  let cur = col;
  for (let y = y0; y <= y1; y++) {
    if (y % 3 === 0 && x.chance(45)) cur = Math.max(1, Math.min(38 - t, cur + (x.chance(50) ? 1 : -1)));
    lefts.push(cur);
    c.rect(cur, y, t, 1, m);
    if (y > y0 && lefts[y - y0 - 1] !== cur) c.rect(Math.min(cur, lefts[y - y0 - 1]), y, t + 1, 1, m);
  }
  return lefts;
}

/** Places up to `n` w x h blocks (via draw) at random non-overlapping spots inside the area */
export function scatter(
  c: MapCanvas,
  x: TemplateCtx,
  n: number,
  w: number,
  h: number,
  area: readonly [number, number, number, number],
  draw: (px: number, py: number) => void,
  spacing = 1
): void {
  const [ax, ay, aw, ah] = area;
  const taken: [number, number][] = [];
  for (let tries = 0; tries < n * 12 && taken.length < n; tries++) {
    const px = ax + x.r(Math.max(1, aw - w + 1));
    const py = ay + x.r(Math.max(1, ah - h + 1));
    if (taken.some(([tx, ty]) => Math.abs(tx - px) < w + spacing && Math.abs(ty - py) < h + spacing)) continue;
    taken.push([px, py]);
    draw(px, py);
  }
}

/** Shuffled copy (Fisher-Yates on the shared rng) */
export function shuffled<T>(x: TemplateCtx, arr: readonly T[]): T[] {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = x.r(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Fills a rect with 2x2 blocks, evaluating `m` once per block (e.g. brick vs weathered per block) */
export function fillBlocks(c: MapCanvas, x0: number, y0: number, w: number, h: number, m: () => M): void {
  for (let y = y0; y < y0 + h; y += 2) {
    for (let x = x0; x < x0 + w; x += 2) c.rect(x, y, Math.min(2, x0 + w - x), Math.min(2, y0 + h - y), m());
  }
}

/** ASCII stamp where every character becomes an s x s block; missing legend characters are skipped */
export function stampScaled(
  c: MapCanvas,
  rows: readonly string[],
  x0: number,
  y0: number,
  legend: Readonly<Record<string, MatFn>>,
  s: number,
  flipX = false,
  flipY = false
): void {
  const h = rows.length;
  for (let r = 0; r < h; r++) {
    const row = rows[flipY ? h - 1 - r : r];
    for (let col = 0; col < row.length; col++) {
      const m = legend[row[flipX ? row.length - 1 - col : col]];
      if (m !== undefined) c.rect(x0 + col * s, y0 + r * s, s, s, m);
    }
  }
}

/** x of the mirror image of a w-wide span starting at x */
export const mx = (x: number, w = 1): number => 40 - x - w;

/** Draws a rect and its left-right mirror image */
export function rectSym(c: MapCanvas, x: number, y: number, w: number, h: number, m: MatFn): void {
  const v = typeof m === 'function' ? m() : m;
  c.rect(x, y, w, h, v);
  c.rect(mx(x, w), y, w, h, v);
}

export const E = M.Empty;
