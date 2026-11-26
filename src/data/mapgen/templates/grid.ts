import { M } from '../canvas';
import type { MapTemplate } from '../types';
import { E, mx } from '../util';

// #2 "Tourist" / #11 "Garden Pot": a periodic pillar field over the whole map, with offset rows and bars
const pillarGrid: MapTemplate = {
  id: 'pillar_grid',
  family: 'grid',
  name: 'Pillar Field',
  tags: ['open', 'boss_ok'],
  weight: 10,
  build(c, x) {
    const px = x.pick([4, 5, 6]);
    const py = x.pick([4, 5, 6]);
    const ox = x.r(px);
    const stagger = x.chance(50);
    const capped = x.chance(50); // Garden Pot style: cover on top of a solid pot
    const barEvery = x.chance(60) ? x.range(2, 3) : 0;
    let row = 0;
    for (let y = 2; y <= 22; y += py, row++) {
      const shift = stagger && row % 2 === 1 ? px >> 1 : 0;
      const rowMat = x.chance(25) ? x.mid() : x.soft();
      if (barEvery && row % barEvery === 1) {
        // Concrete bars spanning 3 pillar slots (#2)
        for (let bx = (ox + shift + x.r(px)) % (px * 3) - px * 3; bx < 40; bx += px * 5) c.rect(bx, y, px * 2 + 2, 2, x.mid());
        continue;
      }
      for (let bx = ox + shift - px; bx < 40; bx += px) {
        if (capped) {
          c.rect(bx, y, 2, 1, x.cover());
          c.rect(bx, y + 1, 2, 1, rowMat);
        } else {
          c.rect(bx, y, 2, 2, rowMat);
        }
      }
    }
    // Liquid / ice puddles between some pillars
    for (let k = x.range(0, 4); k > 0; k--) c.rect(x.r(38), 3 + x.r(20), 2, 2, x.chance(50) ? M.Ice : M.Water);
  },
};

// #17 "Boxes": thin-walled box lattice with crystal / iron joints and random missing walls
const boxLattice: MapTemplate = {
  id: 'box_lattice',
  family: 'grid',
  name: 'Boxes',
  tags: [],
  weight: 9,
  build(c, x) {
    const cw = x.pick([8, 10]);
    const ch = x.pick([5, 6]);
    const ox = x.r(cw);
    const joint = x.chance(60) ? M.Crystal : M.Iron;
    for (let y = 2; y <= 24; y += ch) {
      for (let bx = ox - cw; bx < 40; bx += cw) {
        c.rect(bx, y, 2, 2, joint);
        // Horizontal wall to the next joint
        if (y <= 22 && x.chance(60)) c.rect(bx + 2, y, cw - 2, 2, x.chance(50) ? x.mid() : x.soft());
        else if (x.chance(40)) c.rect(bx + 2 + ((cw - 2) >> 1) - 1, y, 2, 2, x.hard());
        // Vertical wall down to the next joint row (1 tile thick)
        if (y + ch <= 24 && x.chance(55)) c.rect(bx + (x.chance(50) ? 0 : 1), y + 2, 1, ch - 2, x.chance(50) ? x.mid() : x.soft());
      }
    }
  },
};

// #42 "Room of Grid": rooms with thick iron corners, brick walls, a centrepiece and doors on random sides
const roomGrid: MapTemplate = {
  id: 'room_grid',
  family: 'grid',
  name: 'Room Grid',
  tags: [],
  weight: 9,
  build(c, x) {
    const rw = x.pick([10, 12]);
    const rh = x.pick([7, 8]);
    const ox = x.r(rw) - rw;
    let j = 0;
    for (let y = 1; y + 4 <= 25; y += rh + 1, j++) {
      const shift = j % 2 === 1 ? rw >> 1 : 0;
      for (let rx = ox + shift; rx < 40; rx += rw + 2) {
        const h = Math.min(rh, 25 - y);
        if (h < 5) continue;
        c.frame(rx, y, rw, h, x.soft(), 1);
        c.rect(rx, y, 2, 2, M.Iron);
        c.rect(rx + rw - 2, y, 2, 2, M.Iron);
        c.rect(rx, y + h - 2, 2, 2, M.Iron);
        c.rect(rx + rw - 2, y + h - 2, 2, 2, M.Iron);
        // Doors: top/bottom/left/right, at least two
        const doors = [0, 1, 2, 3].filter(() => x.chance(60));
        if (doors.length < 2) doors.push(x.r(2), 2 + x.r(2));
        const mxd = rx + (rw >> 1) - 1;
        const myd = y + (h >> 1) - 1;
        for (const d of doors) {
          if (d === 0) c.rect(mxd, y, 2, 1, E);
          else if (d === 1) c.rect(mxd, y + h - 1, 2, 1, E);
          else if (d === 2) c.rect(rx, myd, 1, 2, E);
          else c.rect(rx + rw - 1, myd, 1, 2, E);
        }
        const piece = x.r(4);
        if (piece === 0) c.rect(mxd, myd, 2, 2, M.Crystal);
        else if (piece === 1) c.rect(mxd - 1, myd, 4, 2, M.Water);
        else if (piece === 2) c.rect(mxd - 1, myd - 1, 4, 4, M.Grass);
      }
    }
  },
};

// #39 "the Silk Road": a coarse grid of iron nodes joined by concrete walls with crystal inlays; long avenues
const silkRoad: MapTemplate = {
  id: 'silk_road',
  family: 'grid',
  name: 'Silk Road',
  tags: [],
  weight: 7,
  minDifficulty: 1,
  build(c, x) {
    const gx = [0, 5, 10, 15, 24, 29, 34].map((v) => v + x.r(2));
    const gy = [3, 8, 13, 18, 23];
    for (const y of gy) for (const v of gx) c.rect(v, y, 2, 2, M.Iron);
    for (let k = x.range(10, 16); k > 0; k--) {
      const i = x.r(gx.length - 1);
      const jj = x.r(gy.length);
      if (x.chance(50)) {
        // horizontal wall between two nodes, 2 thick: inlay row + concrete row
        const y = gy[jj];
        c.rect(gx[i] + 2, y, gx[i + 1] - gx[i] - 2, 1, x.chance(60) ? M.Crystal : M.Concrete);
        c.rect(gx[i] + 2, y + 1, gx[i + 1] - gx[i] - 2, 1, M.Concrete);
      } else if (jj < gy.length - 1) {
        const v = gx[i];
        c.rect(v, gy[jj] + 2, 1, gy[jj + 1] - gy[jj] - 2, M.Concrete);
        c.rect(v + 1, gy[jj] + 2, 1, gy[jj + 1] - gy[jj] - 2, x.chance(60) ? M.Crystal : M.Concrete);
      }
    }
    // Long crystal "road" spine on one side
    const sx = x.chance(50) ? 9 : mx(9, 1);
    c.rect(sx, 2, 1, x.range(6, 12), M.Crystal);
  },
};

export const GRID_TEMPLATES: readonly MapTemplate[] = [pillarGrid, boxLattice, roomGrid, silkRoad];
