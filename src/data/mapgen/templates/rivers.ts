import { M } from '../canvas';
import type { MapTemplate } from '../types';
import { E, meanderH, meanderV, scatter } from '../util';

// #10 / #16 / #22 "River Valley" / "River City": 1-2 meandering rivers across the map with bridges,
// grassy banks and brick bunkers
const meanderRiver: MapTemplate = {
  id: 'meander_river',
  family: 'rivers',
  name: 'River Valley',
  tags: ['open'],
  weight: 10,
  maxRepair: 40,
  build(c, x) {
    const rivers = x.chance(55) ? 2 : 1;
    const ys = rivers === 2 ? [x.range(5, 8), x.range(15, 18)] : [x.range(9, 14)];
    for (const ry of ys) {
      const t = x.pick([2, 2, 3]);
      const tops = meanderH(c, x, ry, t, M.Water, 3, 21);
      const bridges = x.range(2, 4);
      for (let b = 0; b < bridges; b++) {
        const bx = 2 + Math.floor(((b + 0.5) * 36) / bridges) + x.r(3) - 1;
        const top = Math.min(tops[bx], tops[bx + 1]) - 1;
        c.rect(bx, top, 2, t + 3, x.chance(25) ? M.Ice : E);
        if (x.chance(50)) {
          c.rect(bx - 1, top - 1, 1, 2, x.mid());
          c.rect(bx + 2, top - 1, 1, 2, x.mid());
        }
      }
    }
    // Brick bunkers and grassy banks
    scatter(c, x, x.range(4, 7), 8, 2, [1, 2, 38, 21], (px, py) => {
      if (c.get(px, py) !== M.Water && c.get(px + 7, py + 1) !== M.Water) c.rect(px, py, 8, 2, x.soft());
    }, 2);
    // Grassy banks: grass over dry ground, grass-hidden water over the river
    for (let k = x.range(3, 5); k > 0; k--) {
      const gx = x.r(34);
      const gy = 2 + x.r(19);
      for (let dy = 0; dy < 4; dy++) {
        for (let dx = 0; dx < 6; dx++) {
          const m = c.get(gx + dx, gy + dy);
          if (m === M.Water) c.set(gx + dx, gy + dy, M.GrassWater);
          else if (m === E) c.set(gx + dx, gy + dy, M.Grass);
        }
      }
    }
    // Twin concrete pillboxes near the base (#10)
    if (x.chance(50)) {
      c.frame(14, 20, 4, 3, M.Concrete, 1);
      c.rect(15, 21, 2, 1, M.Iron);
      c.frame(22, 20, 4, 3, M.Concrete, 1);
      c.rect(23, 21, 2, 1, M.Iron);
    }
  },
};

// #46 "Lose in Interfluve": vertical channels split the map into strips joined by fords and grass bridges
const interfluve: MapTemplate = {
  id: 'interfluve',
  family: 'rivers',
  name: 'Interfluve',
  tags: [],
  weight: 8,
  maxRepair: 40,
  build(c, x) {
    const n = x.range(2, 4);
    const lefts: number[][] = [];
    for (let k = 0; k < n; k++) {
      const col = Math.floor(((k + 1) * 40) / (n + 1)) - 1 + x.r(3) - 1;
      lefts.push(meanderV(c, x, col === 19 || col === 20 ? col - 3 : col, 2, M.Water, 2, 23));
    }
    for (const ls of lefts) {
      for (let k = x.range(2, 3); k > 0; k--) {
        const y = 3 + x.r(18);
        const lx = ls[y - 2];
        c.rect(lx - 1, y, 4, 2, x.pick([E, M.Ice, M.Grass]));
      }
    }
    // Iron / concrete stubs on the strips (Iron Hollow flavour)
    for (let k = x.range(6, 10); k > 0; k--) {
      const px = 1 + x.r(37);
      const py = 3 + x.r(19);
      if (c.get(px, py) === E && c.get(px + 1, py) === E) c.rect(px, py, 2, x.pick([1, 2]), x.pick([M.Iron, M.Concrete, x.soft()]));
    }
  },
};

// #50 "Waterfall": an ice terrace with a vertical waterfall at the centre, iron weirs and brick dams
const waterfall: MapTemplate = {
  id: 'waterfall',
  family: 'rivers',
  name: 'Waterfall',
  tags: [],
  weight: 7,
  minDifficulty: 1,
  build(c, x) {
    c.rect(2, 8, 36, 16, M.Ice);
    c.rect(19, 2, 2, 22, M.Water);
    c.rect(19, 2, 2, 2, x.mid());
    for (let y = 10; y < 24; y += x.range(4, 5)) {
      c.rect(19, y, 2, 1, M.Iron);
      c.rect(19, y + 1, 2, 1, x.soft());
    }
    for (const side of [0, 1]) {
      const sx = side === 0 ? 4 : 24;
      c.rect(sx, 10, 12, 2, x.soft());
      c.rect(side === 0 ? 14 : 24, 6, 2, 6, M.Water);
      c.rect(sx, 14, 12, 2, x.chance(50) ? M.Iron : M.Concrete);
      c.rect(sx, 18, 12, 2, M.Grass);
      c.rect(side === 0 ? 9 : 29, 12, 2, 10, x.pick([M.Iron, x.soft()]));
      c.rect(side === 0 ? 0 : 38, 20, 2, 10, x.liquid());
    }
    c.rect(0, 2, 11, 2, x.soft());
    c.rect(29, 2, 11, 2, x.soft());
    c.rect(0, 4, 11, 2, M.Grass);
    c.rect(29, 4, 11, 2, M.Grass);
    // Ice slides make gaps unpredictable
    for (let k = x.range(2, 4); k > 0; k--) c.rect(2 + x.r(34), 10 + x.r(12), 2, 2, E);
  },
};

// #33 "Diamond": a lake ring around a fortified heart, brick-filled corners sloping in
const lakeDiamond: MapTemplate = {
  id: 'lake_diamond',
  family: 'rivers',
  name: 'Diamond Lake',
  tags: ['boss_ok'],
  weight: 8,
  maxRepair: 30,
  build(c, x) {
    const cx = 20;
    const cy = x.range(12, 14);
    const r = x.range(9, 11);
    for (let y = 0; y < 26; y++) {
      for (let xx = 0; xx < 40; xx++) {
        const d = Math.abs(xx + 0.5 - cx) / 1.7 + Math.abs(y + 0.5 - cy);
        if (d >= r && d < r + 1.6) c.set(xx, y, M.Water);
        // corner slopes (#33: brick fills the corners outside the ring)
        if (d > r + 7 && y < 26) c.set(xx, y, x.soft());
      }
    }
    // Heart: concrete box with an iron cross
    c.frame(cx - 5, cy - 4, 10, 8, M.Concrete, 2);
    c.rect(cx - 1, cy - 2, 2, 4, M.Iron);
    c.rect(cx - 3, cy - 1, 6, 2, M.Iron);
    c.rect(cx - 1, cy - 4, 2, 2, E);
    c.rect(cx - 1, cy + 2, 2, 2, E);
    c.frame(cx - 7, cy - 6, 14, 12, M.Grass, 1);
    // Fords across the ring
    for (const [fx, fy] of [[cx - 1, cy - r - 2], [cx - 1, cy + r - 1], [Math.round(cx - r * 1.7) - 1, cy - 1], [Math.round(cx + r * 1.7) - 1, cy - 1]] as const) {
      if (x.chance(75)) c.rect(fx, fy, 3, 4, x.chance(40) ? M.Ice : E);
    }
  },
};

export const RIVER_TEMPLATES: readonly MapTemplate[] = [meanderRiver, interfluve, waterfall, lakeDiamond];
