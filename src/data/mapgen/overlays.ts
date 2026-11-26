import { M, MapCanvas } from './canvas';
import type { Overlay, TemplateCtx } from './types';

/** Runs `fn` on cells of a few random blobs (rect patches) of the play field rows 2..23 */
function blobs(c: MapCanvas, x: TemplateCtx, n: number, fn: (px: number, py: number) => void): void {
  for (let k = 0; k < n; k++) {
    const w = x.range(4, 10);
    const h = x.range(3, 6);
    const bx = x.r(40 - w + 1);
    const by = 2 + x.r(22 - h + 1);
    for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) fn(bx + dx, by + dy);
  }
}

// "Hidden in Grass": grass patches over open ground; some hide water or brick underneath
const camouflage: Overlay = {
  id: 'camouflage',
  apply(c, x) {
    const trap = x.chance(50);
    blobs(c, x, x.range(3, 6), (px, py) => {
      const m = c.get(px, py);
      if (m === M.Empty) c.set(px, py, M.Grass);
      else if (m === M.Water && trap) c.set(px, py, M.GrassWater);
    });
    if (trap) {
      for (let k = x.range(2, 4); k > 0; k--) {
        const px = x.r(38);
        const py = 3 + x.r(19);
        if (c.get(px, py) === M.Grass && c.get(px + 1, py + 1) === M.Grass) c.rect(px, py, 2, 2, M.GrassWater);
      }
    }
  },
};

// Battle damage: bricks weathered, concrete cracked, a few holes blown through walls
const ruins: Overlay = {
  id: 'ruins',
  apply(c, x) {
    const pct = x.range(15, 35);
    for (let y = 2; y < 24; y++) {
      for (let px = 0; px < 40; px++) {
        const m = c.get(px, y);
        if (m === M.Brick && x.chance(pct)) c.set(px, y, M.Weathered);
        else if (m === M.Concrete && x.chance(pct)) c.set(px, y, M.Cracked);
      }
    }
    for (let k = x.range(2, 5); k > 0; k--) {
      const px = x.r(38);
      const y = 3 + x.r(20);
      const m = c.get(px, y);
      if (m === M.Brick || m === M.Concrete || m === M.Weathered) c.rect(px, y, 2, 2, M.Empty);
    }
  },
};

// Frozen lanes: open ground in a few rows / columns turns to ice
const frost: Overlay = {
  id: 'frost',
  apply(c, x) {
    for (let k = x.range(2, 4); k > 0; k--) {
      if (x.chance(50)) {
        const y = 2 + x.r(21);
        for (let px = 0; px < 40; px++) for (let dy = 0; dy < 2; dy++) if (c.get(px, y + dy) === M.Empty) c.set(px, y + dy, M.Ice);
      } else {
        const col = x.r(39);
        for (let y = 2; y < 24; y++) for (let dx = 0; dx < 2; dx++) if (c.get(col + dx, y) === M.Empty) c.set(col + dx, y, M.Ice);
      }
    }
  },
};

// Flash flood: a few open pockets fill with water (edges get liquid more often)
const flood: Overlay = {
  id: 'flood',
  excludeFamilies: ['maze', 'rivers'],
  apply(c, x) {
    blobs(c, x, x.range(2, 4), (px, y) => {
      if (c.get(px, y) === M.Empty && (px < 8 || px > 31 || x.chance(40))) c.set(px, y, M.Water);
    });
  },
};

const scorch: Overlay = {
  id: 'scorch',
  apply(c, x) {
    c.replace((m) => m === M.Grass && x.chance(70), M.Scorch, 0, 23);
    blobs(c, x, x.range(2, 4), (px, y) => {
      if (c.get(px, y) === M.Empty && x.chance(45)) c.set(px, y, M.Scorch);
    });
  },
};

// Crystal / iron studs dropped on open ground (Hell Gate's iron dots)
const spikes: Overlay = {
  id: 'spikes',
  apply(c, x) {
    const m = x.chance(50) ? M.Crystal : M.Iron;
    for (let k = x.range(5, 12); k > 0; k--) {
      const px = x.r(40);
      const y = 3 + x.r(20);
      if (c.get(px, y) === M.Empty) c.set(px, y, m);
    }
  },
};

// Rubble: loose 1-tile bricks in open space, cover for duels
const rubble: Overlay = {
  id: 'rubble',
  excludeFamilies: ['rampart'],
  apply(c, x) {
    for (let k = x.range(8, 16); k > 0; k--) {
      const px = x.r(40);
      const y = 2 + x.r(22);
      if (c.get(px, y) === M.Empty) c.set(px, y, x.chance(30) ? M.Weathered : M.Brick);
    }
  },
};

export const OVERLAYS: readonly Overlay[] = [camouflage, ruins, frost, flood, scorch, spikes, rubble];
