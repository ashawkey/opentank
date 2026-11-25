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

/** Filled pixel disc rendered as a checker dither (for telegraphed danger zones) */
export function ditherDisc(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string, phase = 0): void {
  const ox = Math.round(cx);
  const oy = Math.round(cy);
  const rr = Math.round(r);
  ctx.fillStyle = color;
  for (let dy = -rr; dy <= rr; dy++) {
    const span = Math.floor(Math.sqrt(rr * rr - dy * dy));
    for (let dx = -span + (((dy + phase) & 1) ^ (span & 1)); dx <= span; dx += 2) {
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
