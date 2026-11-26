import { M, MapCanvas } from '../canvas';
import type { MapTemplate, TemplateCtx } from '../types';
import { E, fillBlocks, mx } from '../util';

/** Brick shell around a concrete (or iron) core — the Tank.exe stronghold idiom */
function keep(c: MapCanvas, x: TemplateCtx, kx: number, ky: number, w: number, h: number, core = x.mid()): void {
  fillBlocks(c, kx, ky, w, h, () => x.soft());
  if (w >= 6 && h >= 4) c.rect(kx + 2, ky + 2, w - 4, Math.max(1, h - 4), core);
}

// #3 "Yesterday Once More" / #4 "Be Careful of ICE": 3 tiers of strongholds, outer ones flush with the edges,
// moats / grass / ice fields between them
const tieredKeeps: MapTemplate = {
  id: 'tiered_keeps',
  family: 'keeps',
  name: 'Strongholds',
  tags: ['boss_ok'],
  weight: 10,
  build(c, x) {
    const field = x.pick([M.Water, M.Water, M.Ice, M.Grass]);
    const tiers = [
      { y: x.range(2, 4), h: 6 },
      { y: x.range(11, 12), h: 6 },
      { y: x.range(18, 19), h: 6 },
    ];
    for (let t = 0; t < tiers.length; t++) {
      const { y, h } = tiers[t];
      const layout = x.r(3);
      if (layout === 0) {
        // two edge keeps + a liquid field between them
        const w = x.pick([8, 10, 12]);
        keep(c, x, 0, y, w, h);
        keep(c, x, 40 - w, y, w, h);
        c.rect(w + 2, y, 40 - 2 * w - 4, h, field);
        if (x.chance(60)) c.rect(19, y, 2, h, x.chance(50) ? M.Ice : E); // causeway
      } else if (layout === 1) {
        // two inner keeps, open flanks
        const w = x.pick([10, 12, 14]);
        keep(c, x, 2, y, w, h);
        keep(c, x, 38 - w, y, w, h);
        if (t === 2) c.rect(0, y, 2, h, field);
      } else {
        // one long central keep, liquid wings flush with the edges
        const w = x.pick([14, 18, 20]);
        keep(c, x, 20 - (w >> 1), y, w, h, t === 2 ? M.Iron : x.mid());
        const wing = 20 - (w >> 1) - 2;
        c.rect(0, y, wing, h, field);
        c.rect(40 - wing, y, wing, h, field);
        if (x.chance(50)) {
          c.rect(2 + x.r(Math.max(1, wing - 3)), y, 2, h, E);
          c.rect(36 - x.r(Math.max(1, wing - 3)), y, 2, h, E);
        }
      }
    }
    if (field !== M.Grass && x.chance(50)) c.rect(16, 0, 8, 4, M.Grass);
  },
};

// #6 "Evil Gate" / #7 "Hell Gate": a top-centre gatehouse with an iron (or grass) heart, edge-hugging
// compartments, outer bastions and iron studs scattered on the approach
const gatehouse: MapTemplate = {
  id: 'gatehouse',
  family: 'keeps',
  name: 'Evil Gate',
  tags: [],
  weight: 9,
  build(c, x) {
    const hellish = x.chance(40);
    // Gatehouse
    const gw = x.pick([12, 14]);
    const gx = 20 - (gw >> 1);
    c.frame(gx, 4, gw, 5, x.soft(), 2);
    c.rect(gx + 2, 5, gw - 4, 3, hellish ? M.Scorch : M.Iron);
    if (hellish) for (let k = gx + 3; k < gx + gw - 3; k += 3) c.rect(k, 6, 1, 1, M.Iron);
    c.rect(gx + 2, 1, 3, 3, x.soft());
    c.rect(gx + gw - 5, 1, 3, 3, x.soft());
    // Curtain walls to the side bastions
    c.rect(7, 8, 26, 1, x.soft());
    for (const side of [0, 1]) {
      const sx = side === 0 ? 1 : mx(1, 15);
      // Compartment block: brick walls around 3 water / grass cells
      c.frame(sx, 12, 15, 5, x.soft(), 1);
      c.rect(side === 0 ? sx + 1 : sx + 1, 13, 13, 3, hellish ? M.Scorch : x.chance(50) ? M.Iron : M.Water);
      c.rect(side === 0 ? sx + 8 : sx + 5, 13, 1, 3, x.soft());
      c.rect(side === 0 ? sx + 9 : sx + 1, 13, 5, 3, E);
      // Edge column with rooms (x 1..3)
      const ex = side === 0 ? 1 : 36;
      c.rect(ex, 9, 3, 15, x.soft());
      for (let ry = 10; ry < 23; ry += 4) c.rect(ex, ry, 3, 2, E);
      c.rect(ex, 23, 3, 1, E);
      // Water pocket under the curtain
      c.rect(side === 0 ? 9 : mx(9, 5), 9, 5, 3, hellish ? M.Scorch : M.Water);
      c.rect(side === 0 ? 7 : mx(7, 2), 9, 2, 3, x.soft());
      c.rect(side === 0 ? 14 : mx(14, 2), 9, 2, 3, x.soft());
      // Outer watchtowers
      c.rect(side === 0 ? 7 : mx(7, 3), 5, 3, 3, x.soft());
    }
    // Concrete plinth in front of the base and side bunkers
    c.rect(15, 20, 10, 4, x.mid());
    c.rect(8, 23, 5, 1, x.mid());
    c.rect(27, 23, 5, 1, x.mid());
    // Iron studs (Hell Gate style)
    for (let k = x.range(4, 10); k > 0; k--) c.set(5 + x.r(30), 17 + x.r(6), M.Iron);
    for (const [sx, sy] of [[6, 2], [3, 4], [33, 2], [36, 4], [0, 6], [39, 6]] as const) c.set(sx, sy, M.Iron);
  },
};

// #27 "Palace": nested boxes stepping diagonally down the map, a moat row and brick terraces
const palaceSteps: MapTemplate = {
  id: 'palace_steps',
  family: 'keeps',
  name: 'Palace',
  tags: [],
  weight: 8,
  build(c, x) {
    const dir = x.chance(50) ? 1 : -1;
    const columns = x.range(2, 3);
    const colGap = Math.floor(40 / columns);
    for (let col = 0; col < columns; col++) {
      let bx = col * colGap + (dir > 0 ? 1 : colGap - 4);
      let by = 3;
      let size = 2;
      const shell = col % 2 === 1 && x.chance(60) ? M.Iron : M.Concrete;
      for (let step = 0; step < 5 && by + size + 2 <= 19; step++) {
        c.rect(bx, by, size + 2, size + 2, shell);
        c.rect(bx + 1, by + 1, size, size, x.soft());
        bx += dir * (size + 2);
        by += size + 1;
        if (step % 2 === 1 && size < 4) size++;
        if (bx < 0 || bx > 36) break;
      }
    }
    const moatY = x.range(20, 21);
    for (let mx0 = 3; mx0 < 37; mx0 += 12) c.rect(mx0, moatY, 10, 2, M.Water);
    for (let tx = 3; tx < 37; tx += 12) fillBlocks(c, tx, 24, 9, 6, () => x.soft());
  },
};

// #49 "Frame": the whole map framed in brick, iron/crystal girders and L-shaped water inside
const frame: MapTemplate = {
  id: 'frame',
  family: 'keeps',
  name: 'Frame',
  tags: ['boss_ok'],
  weight: 8,
  fullCanvas: true,
  maxRepair: 30,
  build(c, x) {
    const edge = x.soft();
    c.rect(0, 0, 40, 1, edge);
    c.rect(0, 0, 1, 30, edge);
    c.rect(39, 0, 1, 30, edge);
    c.rect(0, 29, 16, 1, edge);
    c.rect(24, 29, 16, 1, edge);
    c.rect(15, 0, 2, 1, E);
    c.rect(23, 0, 2, 1, E);
    // Girder corners
    for (const [gx, gy] of [[4, 4], [30, 4], [4, 22], [30, 22]] as const) {
      c.rect(gx, gy, 6, 2, M.Iron);
      c.rect(gx, gy, 2, 2, M.Crystal);
      c.rect(gx + 4, gy, 2, 2, M.Crystal);
      c.rect(gy < 10 ? gx : gx, gy < 10 ? gy + 2 : gy - 4, 2, 4, M.Iron);
    }
    // Iron beams
    c.rect(10, 4, 9, 2, M.Iron);
    c.rect(21, 22, 9, 2, M.Iron);
    c.rect(24, 4, 2, 13, M.Iron);
    c.rect(14, 13, 2, 11, M.Iron);
    c.rect(16, 15, 8, 2, M.Crystal);
    // Water L-shapes
    c.rect(9, 9, 12, 2, M.Water);
    c.rect(9, 9, 2, 12, M.Water);
    c.rect(19, 19, 12, 2, M.Water);
    c.rect(29, 9, 2, 12, M.Water);
    // Random breaches so it's not a perfect cage
    for (let k = x.range(2, 4); k > 0; k--) {
      const bx = 2 + x.r(36);
      const by = 3 + x.r(20);
      c.rect(bx, by, 2, 2, E);
    }
    if (x.chance(50)) {
      // mirror variant
      c.mirrorX(1, 23);
    }
  },
};

// #52 "Final Battle": a crowned top fortress with a liquid heart, crystal-studded side walls, grass lanes
const finalFort: MapTemplate = {
  id: 'final_fort',
  family: 'keeps',
  name: 'Final Fortress',
  tags: ['boss_ok'],
  weight: 7,
  minDifficulty: 1,
  build(c, x) {
    const top = x.range(3, 4);
    c.rect(9, 0, 2, top + 4, x.soft());
    c.rect(29, 0, 2, top + 4, x.soft());
    c.rect(13, top, 14, 2, x.soft());
    c.rect(13, top + 1, 2, 1, M.Iron);
    c.rect(25, top + 1, 2, 1, M.Iron);
    c.rect(9, top + 2, 22, 2, M.Concrete);
    c.rect(9, top + 2, 2, 2, M.Crystal);
    c.rect(29, top + 2, 2, 2, M.Crystal);
    const wallY = top + 4;
    for (const side of [0, 1]) {
      const sx = side === 0 ? 0 : 33;
      c.rect(sx, wallY, 7, 2, x.soft());
      c.rect(side === 0 ? 7 : 31, wallY, 2, 2, M.Crystal);
      c.rect(side === 0 ? 9 : 24, wallY, 7, 2, M.Concrete);
      c.rect(side === 0 ? 7 : 31, wallY + 2, 2, 12, x.liquid());
      c.rect(side === 0 ? 5 : 33, wallY + 2, 2, 12, M.Grass);
      c.rect(side === 0 ? 14 : 24, wallY + 2, 2, 8, x.chance(50) ? M.Water : M.Crystal);
      c.rect(side === 0 ? 0 : 33, wallY + 10, 7, 2, x.soft());
      c.rect(side === 0 ? 7 : 31, wallY + 10, 2, 2, M.Crystal);
    }
    c.rect(16, wallY, 8, 2, M.Water);
    c.rect(16, wallY + 10, 8, 2, x.chance(50) ? M.Water : M.Grass);
    c.rect(9, wallY + 10, 7, 2, M.Grass);
    c.rect(24, wallY + 10, 7, 2, M.Grass);
    c.rect(7, wallY + 14, 2, 6, M.Water);
    c.rect(31, wallY + 14, 2, 6, M.Water);
    c.rect(5, wallY + 14, 2, 6, M.Grass);
    c.rect(33, wallY + 14, 2, 6, M.Grass);
  },
};

// Concentric citadel: two nested rings with offset gates around a (vault-friendly) open heart
const citadel: MapTemplate = {
  id: 'citadel',
  family: 'keeps',
  name: 'Citadel',
  tags: ['boss_ok'],
  weight: 7,
  build(c, x) {
    const outer = x.chance(50) ? M.Concrete : M.Brick;
    const inner = x.chance(50) ? M.Iron : M.Concrete;
    const ox = x.range(1, 3);
    c.frame(ox, 3, 40 - ox * 2, 21, outer, 2);
    c.frame(10, 8, 20, 12, inner, x.pick([1, 2]));
    c.rect(ox, 3, 2, 2, M.Crystal);
    c.rect(38 - ox, 3, 2, 2, M.Crystal);
    // Gates: outer ring on random sides, inner ring offset from the outer gates
    const outerGates = [
      [19, 3, 2, 2],
      [ox, 12, 2, 4],
      [38 - ox, 12, 2, 4],
      [x.range(6, 14), 22, 2, 2],
      [x.range(24, 32), 22, 2, 2],
      [x.range(6, 12), 3, 2, 2],
      [x.range(26, 32), 3, 2, 2],
    ] as const;
    for (const [gx, gy, gw, gh] of outerGates) if (x.chance(70)) c.rect(gx, gy, gw, gh, E);
    c.rect(10, x.range(10, 15), 2, 2, E);
    c.rect(28, x.range(10, 15), 2, 2, E);
    c.rect(x.range(13, 25), 8, 2, 2, x.soft());
    c.rect(x.range(13, 25), 18, 2, 2, E);
    // Courtyard dressing between the rings
    for (let k = x.range(2, 5); k > 0; k--) c.rect(4 + x.r(32), 5 + x.r(2), 2, 2, x.cover());
    for (let k = x.range(1, 3); k > 0; k--) c.rect(4 + x.r(4), 6 + x.r(14), 2, 2, x.liquid());
  },
};

export const KEEP_TEMPLATES: readonly MapTemplate[] = [tieredKeeps, gatehouse, palaceSteps, frame, finalFort, citadel];
