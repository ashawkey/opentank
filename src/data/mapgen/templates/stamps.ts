import { M, MatFn } from '../canvas';
import type { MapTemplate, TemplateCtx } from '../types';
import { E, scatter, stampScaled } from '../util';

interface Motif {
  rows: readonly string[];
  /** Each character covers s x s tiles */
  s: number;
}

/** Motif library: '#' = mid wall, 'h' = hard, 'a' = anchor, 's' = soft, 'g' = grass, '~' = liquid, '-' = ice */
const MOTIFS: Readonly<Record<string, Motif>> = {
  // #9 "Flower Zone" (10x10)
  flower: { rows: ['-.#.-', '.sgs.', '#ghg#', '.sgs.', '-.#.-'], s: 2 },
  // #41 "Snowflake" (8x6)
  snowflake: { rows: ['.##--##.', '.#h--h#.', '##-##-##', '##-##-##', '.#h--h#.', '.##--##.'], s: 1 },
  // #26 "Rings" (8x6)
  ring: { rows: ['s@@@@@@s', '@s....s@', '@..--..@', '@..--..@', '@s....s@', 's@@@@@@s'], s: 1 },
  // #19 "Dream of Heaven" (8x5)
  cloud: { rows: ['..###...', '.#####..', '##aaa##.', '.######.', '..####..'], s: 1 },
  bead: { rows: ['.@.', '@~@', '.@.'], s: 2 },
  tower: { rows: ['.##.', '#hh#', '#hh#', '.##.'], s: 1 },
  cross: { rows: ['.s.', 'shs', '.s.'], s: 2 },
};

const motifW = (m: Motif) => Math.max(...m.rows.map((r) => r.length)) * m.s;
const motifH = (m: Motif) => m.rows.length * m.s;

function legend(x: TemplateCtx): Record<string, MatFn> {
  const mid = x.mid();
  const soft = x.soft();
  const hard = x.hard();
  return {
    '#': mid,
    s: soft,
    h: hard,
    a: x.anchor(),
    '@': M.Crystal,
    g: M.Grass,
    '~': x.liquid(),
    '-': M.Ice,
  };
}

/** Tiles motifs on a lattice: translation symmetry with per-row offsets (#9, #41, #47) */
function lattice(x: TemplateCtx, names: readonly string[]): MapTemplate['build'] {
  return (c) => {
    const lg = legend(x);
    const motifs = names.map((n) => MOTIFS[n]);
    const mw = Math.max(...motifs.map(motifW));
    const mh = Math.max(...motifs.map(motifH));
    const px = mw + x.range(2, 5);
    const py = mh + x.range(1, 3);
    const ox = x.r(px);
    const rowShift = x.chance(60) ? px >> 1 : 0;
    const variety = x.chance(50);
    let row = 0;
    for (let y = 1 + x.r(2); y + mh <= 24; y += py, row++) {
      for (let bx = ox - px + (row % 2) * rowShift; bx < 40; bx += px) {
        const m = variety ? x.pick(motifs) : motifs[row % motifs.length];
        if (x.chance(12)) continue; // missing tile
        stampScaled(c, m.rows, bx, y, lg, m.s, x.chance(50), false);
      }
    }
  };
}

const flowerField: MapTemplate = {
  id: 'flower_field',
  family: 'stamps',
  name: 'Flower Zone',
  tags: ['open'],
  weight: 9,
  build(c, x) {
    lattice(x, ['flower', x.pick(['bead', 'cross', 'flower'])])(c, x);
    // Ponds drifting across the field (#9)
    for (let k = x.range(2, 4); k > 0; k--) {
      let px = x.r(38);
      let py = 2 + x.r(20);
      for (let s = 0; s < 4; s++) {
        c.rect(px, py, 2, 2, M.Water);
        px += x.chance(50) ? 1 : -1;
        py += 1;
      }
    }
  },
};

const snowflakeTile: MapTemplate = {
  id: 'snowflake_tile',
  family: 'stamps',
  name: 'Snowflake',
  tags: ['open', 'boss_ok'],
  weight: 8,
  build(c, x) {
    lattice(x, [x.pick(['snowflake', 'ring']), x.pick(['snowflake', 'tower', 'ring'])])(c, x);
  },
};

// #19 / #38 "Dream of Heaven": a few large clouds and small iron scraps drifting at random (asymmetric)
const cloudScatter: MapTemplate = {
  id: 'cloud_scatter',
  family: 'stamps',
  name: 'Dream of Heaven',
  tags: ['open'],
  weight: 8,
  build(c, x) {
    const lg = legend(x);
    scatter(c, x, x.range(4, 7), 8, 5, [0, 2, 40, 21], (px, py) => {
      stampScaled(c, MOTIFS.cloud.rows, px, py, lg, 1, x.chance(50), false);
    }, 2);
    const scraps: readonly (readonly string[])[] = [['h', 'hh', '.h'], ['hhh'], ['h.', 'hh']];
    scatter(c, x, x.range(4, 8), 3, 3, [0, 2, 40, 22], (px, py) => {
      if (c.get(px, py) === E) c.stamp(x.pick(scraps), px, py, lg, x.chance(50), false);
    }, 2);
    if (x.chance(50)) c.rect(0, 24, 12, 2, M.Grass);
    if (x.chance(50)) c.rect(28, 24, 12, 2, M.Grass);
  },
};

// #47 "Adornment": crystal beads on a diagonal lattice with water hearts — no destructible walls at all
const adornment: MapTemplate = {
  id: 'adornment',
  family: 'stamps',
  name: 'Adornment',
  tags: ['open', 'boss_ok'],
  weight: 6,
  minDifficulty: 1,
  build(c, x) {
    const p = x.pick([7, 8]);
    const q = x.pick([4, 5]);
    const heart = x.chance(70) ? M.Water : M.Ice;
    let row = 0;
    for (let y = 0; y <= 24; y += q, row++) {
      for (let bx = (row % 2) * (p >> 1) - p + x.r(2); bx < 40; bx += p) {
        if ((row + Math.floor(bx / p)) % 3 === 0) {
          c.rect(bx, y, 2, 2, M.Crystal);
          c.rect(bx + 2, y, 2, 2, heart);
          c.rect(bx + 4, y, 2, 2, M.Crystal);
        } else {
          c.rect(bx + 2, y, 2, 2, x.chance(30) ? heart : M.Crystal);
        }
      }
    }
  },
};

export const STAMP_TEMPLATES: readonly MapTemplate[] = [flowerField, snowflakeTile, cloudScatter, adornment];
