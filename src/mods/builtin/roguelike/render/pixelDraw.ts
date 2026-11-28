/**
 * Integer-pixel drawing primitives for Iron Protocol canvas overlays.
 * Everything snaps to whole game pixels (640x480) so effects read as pixel art
 * when the canvas is upscaled with `image-rendering: pixelated`, matching Tank.exe sprites.
 */

/** StageScore.png bevel palette (outer -> highlight -> inner) */
export const GOLD = {
  dark: '#382b0e',
  mid: '#9a7827',
  base: '#e3b039',
  hi: '#f2bc3e',
  pale: '#fef08a',
  inner: '#6c5e3b',
} as const;

export function rect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

/** 1px outlined box (outline drawn outside nothing — inside the given bounds) */
export function box(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string, t = 1): void {
  x = Math.round(x);
  y = Math.round(y);
  w = Math.round(w);
  h = Math.round(h);
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, t);
  ctx.fillRect(x, y + h - t, w, t);
  ctx.fillRect(x, y, t, h);
  ctx.fillRect(x + w - t, y, t, h);
}

/** 50% checkerboard dither fill (classic 16-color transparency) */
export function dither(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string, phase = 0): void {
  x = Math.round(x);
  y = Math.round(y);
  ctx.fillStyle = color;
  for (let j = 0; j < h; j++) {
    for (let i = (j + phase) & 1; i < w; i += 2) {
      ctx.fillRect(x + i, y + j, 1, 1);
    }
  }
}

/** Midpoint-circle points (8-way symmetric), ordered by angle so dashes can be applied */
const circleCache = new Map<number, [number, number][]>();
function circlePoints(r: number): [number, number][] {
  const key = Math.max(1, Math.round(r));
  const cached = circleCache.get(key);
  if (cached) return cached;
  const pts: [number, number][] = [];
  let x = key;
  let y = 0;
  let err = 1 - key;
  while (x >= y) {
    pts.push([x, y], [y, x], [-y, x], [-x, y], [-x, -y], [-y, -x], [y, -x], [x, -y]);
    y++;
    if (err < 0) {
      err += 2 * y + 1;
    } else {
      x--;
      err += 2 * (y - x) + 1;
    }
  }
  const uniq = Array.from(new Map(pts.map((p) => [`${p[0]},${p[1]}`, p])).values());
  uniq.sort((a, b) => Math.atan2(a[1], a[0]) - Math.atan2(b[1], b[0]));
  circleCache.set(key, uniq);
  return uniq;
}

/**
 * Pixel ring. `dash`/`gap` are measured in ring points; `phase` rotates the dash pattern
 * (pass tickCount-based values for marching-ants motion).
 */
export function ring(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  color: string,
  opts: { dash?: number; gap?: number; phase?: number; size?: number } = {}
): void {
  const pts = circlePoints(r);
  const dash = opts.dash ?? 0;
  const gap = opts.gap ?? 0;
  const period = dash + gap;
  const phase = Math.floor(opts.phase ?? 0);
  const s = opts.size ?? 1;
  const ox = Math.round(cx);
  const oy = Math.round(cy);
  ctx.fillStyle = color;
  for (let i = 0; i < pts.length; i++) {
    if (period > 0 && ((i + phase) % period + period) % period >= dash) continue;
    ctx.fillRect(ox + pts[i][0], oy + pts[i][1], s, s);
  }
}

/** Point on the pixel ring at fraction t (0..1), for orbiting markers */
export function ringPoint(cx: number, cy: number, r: number, t: number): [number, number] {
  const pts = circlePoints(r);
  const p = pts[((Math.floor(t * pts.length) % pts.length) + pts.length) % pts.length];
  return [Math.round(cx) + p[0], Math.round(cy) + p[1]];
}

/** Filled pixel disc rendered as a checker dither (for telegraphed danger zones); `sparse` keeps every other row (25%) */
export function ditherDisc(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string, phase = 0, sparse = false): void {
  const ox = Math.round(cx);
  const oy = Math.round(cy);
  const rr = Math.round(r);
  ctx.fillStyle = color;
  for (let dy = -rr; dy <= rr; dy++) {
    if (sparse && ((dy + phase) & 1) === 1) continue;
    const span = Math.floor(Math.sqrt(rr * rr - dy * dy));
    const shift = sparse ? ((dy + phase) >> 1) & 1 : ((dy + phase) & 1) ^ (span & 1);
    for (let dx = -span + shift; dx <= span; dx += 2) {
      ctx.fillRect(ox + dx, oy + dy, 1, 1);
    }
  }
}

/** Bresenham line with optional dash pattern (in pixels) and square brush size */
export function line(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: string,
  opts: { dash?: number; gap?: number; phase?: number; size?: number } = {}
): void {
  x0 = Math.round(x0);
  y0 = Math.round(y0);
  x1 = Math.round(x1);
  y1 = Math.round(y1);
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  const dash = opts.dash ?? 0;
  const period = dash + (opts.gap ?? 0);
  const s = opts.size ?? 1;
  const off = Math.floor(s / 2);
  let err = dx + dy;
  let i = Math.floor(opts.phase ?? 0);
  ctx.fillStyle = color;
  for (let guard = 0; guard < 2000; guard++) {
    if (period <= 0 || ((i % period) + period) % period < dash) ctx.fillRect(x0 - off, y0 - off, s, s);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y0 += sy;
    }
    i++;
  }
}

/** Band pixels between two radii with their angle as a 0..1 turn fraction (cached per radii) */
const bandCache = new Map<string, Float32Array>();
function bandPixels(lo: number, hi: number): Float32Array {
  const key = `${lo},${hi}`;
  const cached = bandCache.get(key);
  if (cached) return cached;
  const out: number[] = [];
  const R = Math.ceil(hi);
  for (let dy = -R; dy <= R; dy++) {
    for (let dx = -R; dx <= R; dx++) {
      const d2 = dx * dx + dy * dy;
      if (d2 < lo * lo || d2 > hi * hi) continue;
      out.push(dx, dy, Math.atan2(dy, dx) / (2 * Math.PI) + 1);
    }
  }
  const arr = Float32Array.from(out);
  bandCache.set(key, arr);
  return arr;
}

/**
 * Chunky segmented ring in the Cookie-border style: a `width`-px band with a 1px dark outline,
 * optionally cut into `segments` dashes (`duty` = lit fraction, `phase` rotates by whole segments).
 */
export function chunkyRing(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  color: string,
  opts: { width?: number; segments?: number; duty?: number; phase?: number; outline?: string | null } = {}
): void {
  const w = opts.width ?? 2;
  const seg = opts.segments ?? 0;
  const duty = opts.duty ?? 0.6;
  const phase = opts.phase ?? 0;
  const ox = Math.round(cx);
  const oy = Math.round(cy);
  const rIn = Math.max(0, Math.round(r) - w / 2);
  const rOut = Math.round(r) + w / 2;
  // Outline dashes run ~1px longer at each end
  const pad = seg > 0 ? seg / (2 * Math.PI * Math.max(1, r)) : 0;
  const pass = (color2: string, lo: number, hi: number, extra: number) => {
    const px = bandPixels(lo, hi);
    ctx.fillStyle = color2;
    for (let i = 0; i < px.length; i += 3) {
      if (seg > 0) {
        const a = px[i + 2] * seg + phase;
        const f = a - Math.floor(a);
        if (f >= duty + extra && f <= 1 - extra) continue;
      }
      ctx.fillRect(ox + px[i], oy + px[i + 1], 1, 1);
    }
  };
  if (opts.outline !== null) pass(opts.outline ?? '#000', Math.max(0, rIn - 1), rOut + 1, pad);
  pass(color, rIn, rOut, 0);
}

/** Diagonal two-color hazard stripes (yellow/black construction tape) inside a rect; `phase` scrolls them */
export function hazardStripes(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  a: string,
  b: string,
  phase = 0,
  period = 8
): void {
  x = Math.round(x);
  y = Math.round(y);
  w = Math.round(w);
  h = Math.round(h);
  rect(ctx, x, y, w, h, b);
  ctx.fillStyle = a;
  const half = period >> 1;
  for (let j = 0; j < h; j++) {
    // Start of the first lit run on this row
    let i = (((-(j + phase)) % period) + period) % period;
    if (i >= half) i -= period;
    for (; i < w; i += period) {
      const s = Math.max(0, i);
      const e = Math.min(w, i + half);
      if (e > s) ctx.fillRect(x + s, y + j, e - s, 1);
    }
  }
}

/**
 * Axis-aligned outlined band from (x, y) running `len` px toward `dir` (0 up, 1 right, 2 down, 3 left),
 * `w` px thick and centered on the axis. `dash`/`gap` cut it into blocks; `phase` marches them outward.
 */
export function axisBeam(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  dir: number,
  len: number,
  w: number,
  color: string,
  opts: { dash?: number; gap?: number; phase?: number; outline?: string | null } = {}
): void {
  const dx = dir === 1 ? 1 : dir === 3 ? -1 : 0;
  const dy = dir === 2 ? 1 : dir === 0 ? -1 : 0;
  const dash = opts.dash ?? 0;
  const period = dash + (opts.gap ?? 0);
  const segs: [number, number][] = [];
  if (dash <= 0 || period <= dash) {
    segs.push([0, len]);
  } else {
    const off = ((Math.floor(opts.phase ?? 0) % period) + period) % period;
    for (let s = off - period; s < len; s += period) {
      const a = Math.max(0, s);
      const b = Math.min(len, s + dash);
      if (b > a) segs.push([a, b]);
    }
  }
  const x0 = Math.round(x);
  const y0 = Math.round(y);
  const half = Math.floor(w / 2);
  const box = (a: number, b: number, grow: number): [number, number, number, number] => {
    const p0 = dx !== 0 ? x0 + dx * a : y0 + dy * a;
    const p1 = dx !== 0 ? x0 + dx * b : y0 + dy * b;
    const lo = Math.min(p0, p1) - grow;
    const span = Math.abs(p1 - p0) + grow * 2;
    return dx !== 0 ? [lo, y0 - half - grow, span, w + grow * 2] : [x0 - half - grow, lo, w + grow * 2, span];
  };
  if (opts.outline !== null) {
    ctx.fillStyle = opts.outline ?? '#000';
    for (const [a, b] of segs) ctx.fillRect(...box(a, b, 1));
  }
  ctx.fillStyle = color;
  for (const [a, b] of segs) ctx.fillRect(...box(a, b, 0));
}

/** Outlined `t`-px-thick corner brackets (lock-on frame) */
export function thickBrackets(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string, len = 7, t = 2): void {
  x = Math.round(x);
  y = Math.round(y);
  const arms = (grow: number): [number, number, number, number][] => [
    [x - grow, y - grow, len + grow * 2, t + grow * 2],
    [x - grow, y - grow, t + grow * 2, len + grow * 2],
    [x + w - len - grow, y - grow, len + grow * 2, t + grow * 2],
    [x + w - t - grow, y - grow, t + grow * 2, len + grow * 2],
    [x - grow, y + h - t - grow, len + grow * 2, t + grow * 2],
    [x - grow, y + h - len - grow, t + grow * 2, len + grow * 2],
    [x + w - len - grow, y + h - t - grow, len + grow * 2, t + grow * 2],
    [x + w - t - grow, y + h - len - grow, t + grow * 2, len + grow * 2],
  ];
  ctx.fillStyle = '#000';
  for (const a of arms(1)) ctx.fillRect(...a);
  ctx.fillStyle = color;
  for (const a of arms(0)) ctx.fillRect(...a);
}

/** Outlined 4-arm target reticle with an open center (arms from `gap` to `gap + 3` px out) */
export function reticle(ctx: CanvasRenderingContext2D, cx: number, cy: number, color: string, gap = 2): void {
  cx = Math.round(cx);
  cy = Math.round(cy);
  const arms = (g: number): [number, number, number, number][] => [
    [cx - gap - 4 - g, cy - 1 - g, 4 + g * 2, 2 + g * 2],
    [cx + gap + 1 - g, cy - 1 - g, 4 + g * 2, 2 + g * 2],
    [cx - 1 - g, cy - gap - 4 - g, 2 + g * 2, 4 + g * 2],
    [cx - 1 - g, cy + gap + 1 - g, 2 + g * 2, 4 + g * 2],
  ];
  ctx.fillStyle = '#000';
  for (const a of arms(1)) ctx.fillRect(...a);
  ctx.fillStyle = color;
  for (const a of arms(0)) ctx.fillRect(...a);
}

/** 8x9 outlined chevron pointing right (C = fill, X = outline) */
const CHEVRON_ROWS = [
  'XXX.....',
  'XCCX....',
  '.XCCX...',
  '..XCCX..',
  '...XCCX.',
  '..XCCX..',
  '.XCCX...',
  'XCCX....',
  'XXX.....',
] as const;

/** Outlined chevron centered on (cx, cy) pointing toward `dir` (0 up, 1 right, 2 down, 3 left) */
export function chevron(ctx: CanvasRenderingContext2D, cx: number, cy: number, dir: number, color: string, outline = '#000'): void {
  const W = CHEVRON_ROWS[0].length;
  const H = CHEVRON_ROWS.length;
  const horiz = dir === 1 || dir === 3;
  const x0 = Math.round(cx) - ((horiz ? W : H) >> 1);
  const y0 = Math.round(cy) - ((horiz ? H : W) >> 1);
  for (const pass of ['X', 'C'] as const) {
    ctx.fillStyle = pass === 'X' ? outline : color;
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        if (CHEVRON_ROWS[j][i] !== pass) continue;
        const [px, py] = dir === 1 ? [i, j] : dir === 3 ? [W - 1 - i, j] : dir === 2 ? [j, i] : [j, W - 1 - i];
        ctx.fillRect(x0 + px, y0 + py, 1, 1);
      }
    }
  }
}

/** 7x10 falling bomb (nose down), drawn over airstrike / mortar telegraphs */
export const BOMB_ROWS = [
  'XX.X.XX',
  'XCXCXCX',
  '.XXCXX.',
  '.XCWCX.',
  'XCWCCDX',
  'XCWCCDX',
  'XCCCCDX',
  '.XCCDX.',
  '..XDX..',
  '...X...',
] as const;
export const BOMB_PALETTE = { X: '#000', C: '#6b7280', W: '#d4d4d8', D: '#3f3f46' } as const;

/** Checker-dithered ellipse (drop shadows) */
export function ditherEllipse(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, color: string): void {
  const ox = Math.round(cx);
  const oy = Math.round(cy);
  rx = Math.max(1, Math.round(rx));
  ry = Math.max(1, Math.round(ry));
  ctx.fillStyle = color;
  for (let dy = -ry; dy <= ry; dy++) {
    const span = Math.floor(rx * Math.sqrt(1 - (dy * dy) / (ry * ry)));
    for (let dx = -span; dx <= span; dx++) {
      if (((dx + dy) & 1) === 0) ctx.fillRect(ox + dx, oy + dy, 1, 1);
    }
  }
}

/**
 * Draws a small pixel-art pattern. Each string row maps chars to palette colors
 * ('.' or ' ' = transparent).
 */
export function pattern(
  ctx: CanvasRenderingContext2D,
  rows: readonly string[],
  palette: Readonly<Record<string, string>>,
  x: number,
  y: number,
  scale = 1
): void {
  x = Math.round(x);
  y = Math.round(y);
  for (let j = 0; j < rows.length; j++) {
    const row = rows[j];
    for (let i = 0; i < row.length; i++) {
      const c = palette[row[i]];
      if (!c) continue;
      ctx.fillStyle = c;
      ctx.fillRect(x + i * scale, y + j * scale, scale, scale);
    }
  }
}

/**
 * Bevelled pixel gauge in the StageScore palette: dark outline, gold bevel, black well,
 * flat fill with a 1px highlight line and optional segment notches.
 */
export function gauge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  pct: number,
  fill: string,
  opts: { segments?: number; highlight?: string; frame?: boolean; back?: string } = {}
): void {
  x = Math.round(x);
  y = Math.round(y);
  const frame = opts.frame ?? true;
  if (frame) {
    rect(ctx, x - 2, y - 2, w + 4, h + 4, GOLD.dark);
    box(ctx, x - 1, y - 1, w + 2, h + 2, GOLD.base);
  }
  rect(ctx, x, y, w, h, opts.back ?? '#0b0a07');
  const fw = Math.round(w * Math.max(0, Math.min(1, pct)));
  if (fw > 0) {
    rect(ctx, x, y, fw, h, fill);
    if (opts.highlight) rect(ctx, x, y, fw, 1, opts.highlight);
    rect(ctx, x, y + h - 1, fw, 1, 'rgba(0,0,0,0.35)');
  }
  const seg = opts.segments ?? 0;
  if (seg > 1) {
    for (let k = 1; k < seg; k++) {
      rect(ctx, x + Math.round((w * k) / seg), y, 1, h, 'rgba(0,0,0,0.55)');
    }
  }
}

/** Crisp outlined label for CJK/ASCII text drawn with a system font (hard 1px black outline) */
export function label(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  opts: { size?: number; align?: CanvasTextAlign; weight?: number } = {}
): void {
  const size = opts.size ?? 10;
  ctx.save();
  ctx.font = `${opts.weight ?? 700} ${size}px "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "Noto Sans SC", sans-serif`;
  ctx.textAlign = opts.align ?? 'left';
  ctx.textBaseline = 'top';
  const rx = Math.round(x);
  const ry = Math.round(y);
  ctx.fillStyle = '#000';
  for (const [ox, oy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [1, 1]] as const) {
    ctx.fillText(text, rx + ox, ry + oy);
  }
  ctx.fillStyle = color;
  ctx.fillText(text, rx, ry);
  ctx.restore();
}

/** 8x8 scrap coin */
export const COIN_ROWS = [
  '..XXXX..',
  '.XYYYYX.',
  'XYWYYYOX',
  'XYYOOYOX',
  'XYYOOYOX',
  'XYYYYOOX',
  '.XOOOOX.',
  '..XXXX..',
] as const;
export const COIN_PALETTE = { X: '#784a0a', Y: '#facc15', W: '#fffac8', O: '#d6961e' } as const;

/** 5x9 shield cell (blue capsule), drawn next to native hull capsules */
export const SHIELD_PIP_ROWS = [
  '.XXX.',
  'XWBBX',
  'XBBBX',
  'XBBBX',
  'XBBBX',
  'XBBDX',
  'XBBDX',
  'XDDDX',
  '.XXX.',
] as const;
export const SHIELD_PIP_PALETTE = { X: '#0b2a4a', W: '#e0f7ff', B: '#38bdf8', D: '#0e7490' } as const;
export const SHIELD_PIP_EMPTY = { X: '#1f2a33', W: '#3b4752', B: '#26313b', D: '#1a232b' } as const;
