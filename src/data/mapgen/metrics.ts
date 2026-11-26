import { PLAY_COLS, PLAY_ROWS } from '../constants';

const W = PLAY_COLS;
const H = PLAY_ROWS;

/** Coarse tile class used for layout comparisons: 0 open, 1 brick, 2 concrete, 3 iron/crystal, 4 grass, 5 water, 6 ice */
export function tileClass(t0: number, t1: number): number {
  if (t1 >= 56) return 3;
  if (t1 >= 40) return 2;
  if (t1 >= 24) return 1;
  if (t1 >= 8) return 4;
  if (t0 >= 4 && t0 <= 7) return 5;
  if (t0 >= 0 && t0 <= 3) return 6;
  return 0;
}

export interface LayoutMetrics {
  /** Brick / concrete / iron / crystal share of the whole map */
  solidRatio: number;
  indestructibleRatio: number;
  /** Non-open share of the outer 2 columns on each side (rows 0..25) */
  edge2: number;
  /** Non-open share of the outer 4 columns on each side (rows 0..25) */
  edge4: number;
  /** Share of cells (rows 0..25) equal to their left-right mirror cell */
  mirrorLR: number;
}

export function layoutMetrics(layer0: Int16Array, layer1: Int16Array): LayoutMetrics {
  let solid = 0;
  let indest = 0;
  for (let i = 0; i < W * H; i++) {
    if (layer1[i] >= 24) solid++;
    if (layer1[i] >= 56) indest++;
  }
  let e2 = 0;
  let e4 = 0;
  let mirror = 0;
  const rows = 26;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const c = tileClass(layer0[i], layer1[i]);
      if (c !== 0 && (x < 2 || x >= W - 2)) e2++;
      if (c !== 0 && (x < 4 || x >= W - 4)) e4++;
      const j = y * W + (W - 1 - x);
      if (c === tileClass(layer0[j], layer1[j])) mirror++;
    }
  }
  return {
    solidRatio: solid / (W * H),
    indestructibleRatio: indest / (W * H),
    edge2: e2 / (4 * rows),
    edge4: e4 / (8 * rows),
    mirrorLR: mirror / (W * rows),
  };
}

/** Share of differing tile classes between two layouts (rows 0..25) */
export function layoutDistance(a0: Int16Array, a1: Int16Array, b0: Int16Array, b1: Int16Array): number {
  let diff = 0;
  const n = 26 * W;
  for (let i = 0; i < n; i++) if (tileClass(a0[i], a1[i]) !== tileClass(b0[i], b1[i])) diff++;
  return diff / n;
}
