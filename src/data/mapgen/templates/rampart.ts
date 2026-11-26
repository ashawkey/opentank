import { M, MapCanvas } from '../canvas';
import type { MapTemplate, TemplateCtx } from '../types';
import { E, fillBlocks } from '../util';

/** Brick band with 2-wide crenels every `period` tiles */
function crenelBand(c: MapCanvas, x: TemplateCtx, y: number, period: number, phase: number): void {
  fillBlocks(c, 0, y, 40, 2, () => x.soft());
  for (let gx = phase - period; gx < 40; gx += period) if (gx + 1 >= 0) c.rect(gx, y, 2, 2, E);
}

// #5 "Great Wall": stacked full-width ramparts (crenels, solid courses, a concrete core with cracks)
const greatWall: MapTemplate = {
  id: 'great_wall',
  family: 'rampart',
  name: 'Great Wall',
  tags: ['dig'],
  weight: 10,
  build(c, x) {
    const period = x.pick([6, 8, 10]);
    const phase = x.r(period);
    const coreH = x.range(5, 8);
    // Middle courses in random order between the outer crenel bands
    const middle = x.chance(50) ? ['solid', 'core', 'checker'] : ['checker', 'core', 'solid'];
    if (x.chance(40)) middle.splice(1 + x.r(2), 0, x.chance(50) ? 'grass' : 'solid');
    let y = 2;
    crenelBand(c, x, y, period, phase);
    crenelBand(c, x, y + 2, period, phase + (period >> 1));
    y += 4;
    for (const band of middle) {
      if (band === 'solid') {
        fillBlocks(c, 0, y, 40, 2, () => x.soft());
        y += 2;
      } else if (band === 'grass') {
        c.rect(0, y, 40, 2, x.cover());
        for (let gx = x.r(6); gx < 40; gx += x.range(6, 10)) c.rect(gx, y, 2, 2, x.soft());
        y += 2;
      } else if (band === 'checker') {
        fillBlocks(c, 0, y, 40, 4, () => x.soft());
        const p = x.pick([6, 8]);
        const ph = x.r(p);
        for (let gx = ph; gx < 40; gx += p) {
          c.rect(gx, y, 2, 2, x.mid());
          c.rect((gx + (p >> 1)) % 40, y + 2, 2, 2, x.mid());
        }
        y += 4;
      } else {
        fillBlocks(c, 0, y, 40, coreH, () => x.mid());
        // Shell-worn cracks: 2-wide diagonal pockets players blast into breaches
        const cracks = x.range(2, 4);
        for (let k = 0; k < cracks; k++) {
          let cx = 2 + x.r(36);
          const dir = x.chance(50) ? 1 : -1;
          for (let cy = y; cy < y + coreH - 1; cy++) {
            c.rect(cx, cy, 2, 1, E);
            if ((cy - y) % 2 === 1) cx = Math.max(0, Math.min(38, cx + dir));
          }
        }
        y += coreH;
      }
      if (y > 21) break;
    }
    if (y <= 21) crenelBand(c, x, y, period, phase + 2);
  },
};

// #15 "Hiding Snow": one brick mass with a few grass-hidden roads that jog sideways
const hidingSnow: MapTemplate = {
  id: 'hiding_snow',
  family: 'rampart',
  name: 'Hiding Snow',
  tags: ['dig'],
  weight: 10,
  build(c, x) {
    const y0 = x.range(3, 6);
    const y1 = x.range(22, 23);
    fillBlocks(c, 0, y0, 40, y1 - y0 + 1, () => x.soft());
    const n = x.range(2, 3);
    const mirror = x.chance(55);
    const span = mirror ? 20 : 40;
    const road = x.chance(75) ? M.Grass : E;
    for (let k = 0; k < n; k++) {
      const zone = Math.floor(span / n);
      let cx = k * zone + 2 + x.r(Math.max(1, zone - 4));
      let y = y0;
      while (y <= y1) {
        const run = x.range(3, 7);
        c.rect(cx, y, 2, Math.min(run, y1 - y + 1), road);
        y += run;
        if (y > y1) break;
        const nx = Math.max(0, Math.min((mirror ? 18 : 38), cx + (x.chance(50) ? 2 : -2) * x.range(1, 2)));
        c.rect(Math.min(cx, nx), y, Math.abs(nx - cx) + 2, 2, road);
        cx = nx;
      }
      // Dead-end decoy branch
      if (x.chance(50)) {
        const by = x.range(y0 + 3, y1 - 3);
        const bx = Math.max(0, cx - 6);
        c.rect(bx, by, 6, 2, road);
      }
    }
    if (mirror) c.mirrorX(y0, y1);
  },
};

// #51 "X": the whole map is brick with a carved shape (X / V / Λ / Z / diamond) of 3-wide trenches
const breachX: MapTemplate = {
  id: 'breach_x',
  family: 'rampart',
  name: 'Breach X',
  tags: ['dig'],
  weight: 8,
  fullCanvas: true,
  build(c, x) {
    fillBlocks(c, 0, 0, 40, 30, () => x.soft());
    const t = x.pick([2, 3, 3]);
    const trench = x.chance(30) ? M.Grass : E;
    const shape = x.pick(['x', 'v', 'lambda', 'z', 'diamond', 'w'] as const);
    const L = (a: number, b: number, cc: number, d: number) => c.line(a, b, cc, d, trench, t);
    switch (shape) {
      case 'x':
        L(3, 3, 36 - t, 23);
        L(36 - t, 3, 3, 23);
        break;
      case 'v':
        L(2, 2, 18, 23);
        L(37 - t, 2, 21 - t + 1, 23);
        break;
      case 'lambda':
        L(19, 2, 2, 24);
        L(20 - t + 1, 2, 37 - t, 24);
        break;
      case 'z':
        L(2, 3, 37 - t, 3);
        L(37 - t, 3, 2, 22);
        L(2, 22, 37 - t, 22);
        break;
      case 'diamond':
        L(19, 2, 4, 12);
        L(4, 12, 19, 23);
        L(20 - t + 1, 2, 35 - t, 12);
        L(35 - t, 12, 20 - t + 1, 23);
        break;
      case 'w':
        L(2, 2, 10, 23);
        L(10, 23, 19, 8);
        L(20 - t + 1, 8, 29 - t, 23);
        L(29 - t, 23, 37 - t, 2);
        break;
    }
    // Side pockets and the bottom-corner yards (#51)
    c.rect(4, 4, 6, 2, trench);
    c.rect(30, 4, 6, 2, trench);
    c.rect(0, 27, 2, 3, E);
    c.rect(38, 27, 2, 3, E);
    c.rect(0, 0, 40, 1, E);
  },
};

// #36 "Move Mark": a thick brick stratum with staggered water lenses and iron studs on the Flag column
const strata: MapTemplate = {
  id: 'strata',
  family: 'rampart',
  name: 'Strata',
  tags: ['dig'],
  weight: 7,
  build(c, x) {
    const top = x.range(5, 7);
    const bottom = x.range(18, 20);
    fillBlocks(c, 0, top, 40, bottom - top + 1, () => x.soft());
    const lensLen = x.pick([4, 6, 6, 8]);
    for (let y = top + 3; y <= bottom - 3; y += x.range(3, 4)) {
      const phase = x.r(lensLen * 2);
      for (let lx = phase - lensLen * 2; lx < 40; lx += lensLen * 2 + x.range(0, 4)) c.rect(lx, y, lensLen, 2, x.liquid());
    }
    for (let y = top + 2; y < bottom; y += x.range(3, 5)) c.rect(19, y, 2, 1, x.hard());
    // Upper and lower fields: winding creeks and corner bunkers
    for (const [y0, y1] of [[2, top - 1], [bottom + 2, 23]] as const) {
      for (let k = 0; k < 2; k++) {
        let cx = x.range(4, 34);
        for (let y = y0; y <= y1; y++) {
          c.rect(cx, y, 2, 1, M.Water);
          if (x.chance(50)) cx = Math.max(2, Math.min(36, cx + (x.chance(50) ? 1 : -1)));
        }
      }
    }
    fillBlocks(c, 4, 0, 4, 4, () => x.soft());
    fillBlocks(c, 36, 0, 4, 4, () => x.soft());
  },
};

/** Recursive partition into blocks separated by lanes (#24 "Simple Routeway") */
function partition(c: MapCanvas, x: TemplateCtx, px: number, py: number, w: number, h: number, depth: number): void {
  const lane = x.pick([2, 4, 4]);
  const canV = w >= 12;
  const canH = h >= 10;
  if (depth >= 4 || (!canV && !canH) || (depth >= 2 && x.chance(25))) {
    if (w < 4 || h < 4) return;
    fillBlocks(c, px, py, w, h, () => x.soft());
    // Concrete rim on the top edge and one side
    c.rect(px, py, w, 1, x.mid());
    const side = x.chance(50) ? px + w - 1 : px;
    c.rect(side, py, 1, h, x.mid());
    return;
  }
  const vertical = canV && (!canH || w > h * 1.3 || x.chance(50));
  if (vertical) {
    const s = x.range(4, w - 4 - lane);
    partition(c, x, px, py, s, h, depth + 1);
    if (x.chance(35)) c.rect(px + s, py + x.r(Math.max(1, h - 4)), lane, 4, x.cover());
    partition(c, x, px + s + lane, py, w - s - lane, h, depth + 1);
  } else {
    const s = x.range(4, h - 4 - lane);
    partition(c, x, px, py, w, s, depth + 1);
    if (x.chance(35)) c.rect(px + x.r(Math.max(1, w - 4)), py + s, 4, lane, x.cover());
    partition(c, x, px, py + s + lane, w, h - s - lane, depth + 1);
  }
}

const routeway: MapTemplate = {
  id: 'routeway',
  family: 'rampart',
  name: 'Routeway',
  tags: ['dig'],
  weight: 8,
  build(c, x) {
    partition(c, x, 0, 2, 40, 22, 0);
  },
};

export const RAMPART_TEMPLATES: readonly MapTemplate[] = [greatWall, hidingSnow, breachX, strata, routeway];
