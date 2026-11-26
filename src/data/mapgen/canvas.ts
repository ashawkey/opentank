import { PLAY_COLS, PLAY_ROWS } from '../constants';

const W = PLAY_COLS; // 40
const H = PLAY_ROWS; // 30

/**
 * Abstract terrain materials of the 40x30 design canvas. Templates draw materials; `paint.ts` turns them
 * into Tank.exe tile ids (layer0 ground / layer1 cover) using the biome palette.
 */
export const enum M {
  Empty = 0,
  Brick = 1,
  Weathered = 2,  // half / quarter bricks
  Concrete = 3,
  Cracked = 4,    // damaged concrete tiers (44..51)
  Iron = 5,
  Crystal = 6,
  Water = 7,
  Ice = 8,
  Grass = 9,
  Scorch = 10,    // burned grass
  GrassWater = 11, // water hidden under grass ("Hidden in Grass")
}

export type MatFn = M | (() => M);

/** Blocks a tank outright (cannot be shot open by normal shells): water, iron, crystal */
export function isHardBlock(m: M): boolean {
  return m === M.Iron || m === M.Crystal || m === M.Water || m === M.GrassWater;
}

export function isWallMat(m: M): boolean {
  return m >= M.Brick && m <= M.Crystal;
}

export function isIndestructibleMat(m: M): boolean {
  return m === M.Iron || m === M.Crystal;
}

/** Drivable without shooting (grass and ice included) */
export function isOpenMat(m: M): boolean {
  return m === M.Empty || m === M.Ice || m === M.Grass || m === M.Scorch;
}

const resolve = (m: MatFn): M => (typeof m === 'function' ? m() : m);

/** 40x30 material grid with write-locked (reserved) cells and symmetry helpers. */
export class MapCanvas {
  readonly cells = new Uint8Array(W * H);
  /** Reserved cells: every write (template, overlay, symmetry copy) leaves them untouched */
  readonly lock = new Uint8Array(W * H);

  inBounds(x: number, y: number): boolean {
    return x >= 0 && x < W && y >= 0 && y < H;
  }

  get(x: number, y: number): M {
    if (!this.inBounds(x, y)) return M.Crystal;
    return this.cells[y * W + x] as M;
  }

  isLocked(x: number, y: number): boolean {
    return !this.inBounds(x, y) || this.lock[y * W + x] === 1;
  }

  set(x: number, y: number, m: MatFn): void {
    if (!this.inBounds(x, y)) return;
    const i = y * W + x;
    if (this.lock[i]) return;
    this.cells[i] = resolve(m);
  }

  /** Fills a rectangle; a function material is evaluated once for the whole rect */
  rect(x: number, y: number, w: number, h: number, m: MatFn): void {
    const v = resolve(m);
    for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) this.set(x + dx, y + dy, v);
  }

  /** Hollow rectangle with wall thickness t */
  frame(x: number, y: number, w: number, h: number, m: MatFn, t = 1): void {
    const v = resolve(m);
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        if (dx < t || dy < t || dx >= w - t || dy >= h - t) this.set(x + dx, y + dy, v);
      }
    }
  }

  hline(x0: number, x1: number, y: number, m: MatFn, t = 1): void {
    const a = Math.min(x0, x1);
    this.rect(a, y, Math.abs(x1 - x0) + 1, t, m);
  }

  vline(x: number, y0: number, y1: number, m: MatFn, t = 1): void {
    const a = Math.min(y0, y1);
    this.rect(x, a, t, Math.abs(y1 - y0) + 1, m);
  }

  /** Thick Bresenham line: a t x t brush stamped at every step */
  line(x0: number, y0: number, x1: number, y1: number, m: MatFn, t = 2): void {
    const v = resolve(m);
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    let x = x0;
    let y = y0;
    for (;;) {
      this.rect(x, y, t, t, v);
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y += sy;
      }
    }
  }

  /** Converts every matching cell (optionally restricted to rows y0..y1) */
  replace(pred: (m: M) => boolean, to: MatFn, y0 = 0, y1 = H - 1): void {
    for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) {
      for (let x = 0; x < W; x++) if (pred(this.get(x, y))) this.set(x, y, to);
    }
  }

  /**
   * ASCII stamp: each character is looked up in `legend` (missing characters are skipped).
   * flipX / flipY mirror the pattern before placing it at (x, y).
   */
  stamp(
    rows: readonly string[],
    x: number,
    y: number,
    legend: Readonly<Record<string, MatFn>>,
    flipX = false,
    flipY = false
  ): void {
    const h = rows.length;
    for (let r = 0; r < h; r++) {
      const row = rows[flipY ? h - 1 - r : r];
      const w = row.length;
      for (let col = 0; col < w; col++) {
        const m = legend[row[flipX ? w - 1 - col : col]];
        if (m !== undefined) this.set(x + col, y + r, m);
      }
    }
  }

  private copy(sx: number, sy: number, dx: number, dy: number): void {
    if (!this.inBounds(sx, sy) || !this.inBounds(dx, dy)) return;
    const si = sy * W + sx;
    const di = dy * W + dx;
    if (this.lock[si] || this.lock[di]) return;
    this.cells[di] = this.cells[si];
  }

  /** Left half -> right half (x -> 39 - x) */
  mirrorX(y0 = 0, y1 = H - 1): void {
    for (let y = y0; y <= y1; y++) for (let x = 0; x < W / 2; x++) this.copy(x, y, W - 1 - x, y);
  }

  /** Top half of rows y0..y1 -> bottom half */
  mirrorY(y0: number, y1: number): void {
    const n = y1 - y0 + 1;
    for (let r = 0; r < Math.floor(n / 2); r++) for (let x = 0; x < W; x++) this.copy(x, y0 + r, x, y1 - r);
  }

  /** 180-degree point symmetry of rows y0..y1: the first half (row-major) is copied onto the second */
  rotate180(y0: number, y1: number): void {
    const n = (y1 - y0 + 1) * W;
    for (let k = 0; k < Math.floor(n / 2); k++) {
      const x = k % W;
      const y = y0 + Math.floor(k / W);
      this.copy(x, y, W - 1 - x, y0 + y1 - y);
    }
  }

  /** Flips the whole map left-right (reserved cells are symmetric, so they stay put) */
  flipX(): void {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W / 2; x++) {
        const a = y * W + x;
        const b = y * W + (W - 1 - x);
        if (this.lock[a] || this.lock[b]) continue;
        const t = this.cells[a];
        this.cells[a] = this.cells[b];
        this.cells[b] = t;
      }
    }
  }

  count(pred: (m: M) => boolean): number {
    let n = 0;
    for (let i = 0; i < this.cells.length; i++) if (pred(this.cells[i] as M)) n++;
    return n;
  }
}
