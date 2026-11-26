import { M } from './canvas';
import type { BaseModule } from './types';
import { E, mx } from './util';

// Bottom band (rows 24..29). x 16..23 / rows 25..29 is locked (spawns, Flag, apron), so modules
// shape the flanks: x 0..15 and 24..39. Most are mirrored, a few are deliberately lopsided.

const openYard: BaseModule = {
  id: 'open_yard',
  build(c, x) {
    for (let k = x.range(1, 3); k > 0; k--) {
      const bx = x.r(14);
      c.rect(bx, 25 + x.r(4), 2, 1, x.soft());
      c.rect(mx(bx, 2), 25 + x.r(4), 2, 1, x.soft());
    }
  },
};

const moat: BaseModule = {
  id: 'moat',
  build(c, x) {
    const m = x.chance(70) ? M.Water : M.Ice;
    const y = x.range(25, 26);
    c.rect(2, y, 12, 2, m);
    c.rect(26, y, 12, 2, m);
    c.rect(x.range(4, 10), y, 2, 2, E);
    c.rect(x.range(28, 34), y, 2, 2, E);
  },
};

const grassBelt: BaseModule = {
  id: 'grass_belt',
  build(c, x) {
    c.rect(0, 26, 12, 4, x.cover());
    c.rect(28, 26, 12, 4, x.cover());
    if (x.chance(50)) {
      c.rect(10, 27, 2, 3, x.mid());
      c.rect(28, 27, 2, 3, x.mid());
    }
  },
};

const pillarRow: BaseModule = {
  id: 'pillar_row',
  build(c, x) {
    const m = x.chance(50) ? x.mid() : x.soft();
    for (let bx = x.r(2); bx < 15; bx += 4) {
      c.rect(bx, 26, 2, 2, m);
      c.rect(mx(bx, 2), 26, 2, 2, m);
    }
  },
};

const bunkers: BaseModule = {
  id: 'bunkers',
  build(c, x) {
    // #3 / #6: concrete bunkers flanking the base with brick caps
    const w = x.pick([4, 5, 6]);
    for (const bx of [x.range(6, 9), 0]) {
      c.rect(bx, 24, w, 3, x.mid());
      c.rect(mx(bx, w), 24, w, 3, x.mid());
      if (bx === 0) break;
    }
  },
};

const lopsided: BaseModule = {
  id: 'lopsided',
  build(c, x) {
    // One heavy flank, one open flank
    const left = x.chance(50);
    const x0 = left ? 0 : 24;
    c.rect(x0 + 2, 24, 12, 2, x.soft());
    c.rect(x0 + (left ? 12 : 2), 26, 2, 3, x.mid());
    c.rect(left ? 28 : 4, 27, 6, 2, x.cover());
  },
};

export const BASE_MODULES: readonly BaseModule[] = [openYard, moat, grassBelt, pillarRow, bunkers, lopsided];
