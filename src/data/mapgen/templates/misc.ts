import { M } from '../canvas';
import type { MapTemplate } from '../types';
import { E, mx, stampScaled } from '../util';

// #28 "Gradational Pattern": staggered 2x2 studs whose material hardens toward the base, ice ticks between rows
const gradientBands: MapTemplate = {
  id: 'gradient_bands',
  family: 'gradient',
  name: 'Gradation',
  tags: ['open'],
  weight: 8,
  build(c, x) {
    const ladder = [M.Ice, M.Scorch, M.Grass, M.Brick, M.Weathered, M.Concrete, M.Iron];
    const reverse = x.chance(30);
    const px = x.pick([5, 5, 6]);
    const diagonal = x.chance(60);
    let row = 0;
    for (let y = 0; y <= 23; y += 2, row++) {
      const band = Math.min(ladder.length - 1, Math.floor((row * ladder.length) / 12));
      const m = ladder[reverse ? ladder.length - 1 - band : band];
      const shift = diagonal ? (row * 2) % px : (row % 2) * (px >> 1);
      for (let bx = shift - px; bx < 40; bx += px) c.rect(bx, y, 2, 2, m);
      if (row % 3 === 2) for (let bx = 2 + x.r(3); bx < 40; bx += 5) c.set(bx, y + 1, M.Water);
    }
  },
};

// #34 "Iron Wall": a near-empty field crossed by 1-2 thin iron lines with crystal teeth — pure sniping
const ironWall: MapTemplate = {
  id: 'iron_wall',
  family: 'sparse',
  name: 'Iron Wall',
  tags: ['open', 'boss_ok'],
  weight: 8,
  maxRepair: 24,
  build(c, x) {
    const lines = x.range(1, 2);
    for (let k = 0; k < lines; k++) {
      const y = lines === 1 ? x.range(10, 16) : k === 0 ? x.range(6, 9) : x.range(15, 19);
      const gap = x.pick([4, 6, 8]);
      // Outer iron arms flush with the edges, a toothed centre section
      c.rect(0, y, 7, 1, M.Iron);
      c.rect(33, y, 7, 1, M.Iron);
      for (let tx = 13; tx < 27; tx++) c.set(tx, y, tx % 2 === 0 ? M.Crystal : M.Iron);
      c.rect(7 + gap / 2, y + 1, 2, 1, M.Iron);
      c.rect(mx(7 + gap / 2, 2), y + 1, 2, 1, M.Iron);
      c.rect(9, y - 1, 2, 1, M.Crystal);
      c.rect(29, y - 1, 2, 1, M.Crystal);
    }
    // Top ornament (#34): iron bar in front of the centre gate, crystal jewels by the side gates
    c.rect(16, 0, 8, 1, x.chance(50) ? M.Iron : E);
    c.stamp(['@#..#@'], 7, 0, { '@': M.Crystal, '#': M.Iron });
    c.stamp(['@#..#@'], 27, 0, { '@': M.Crystal, '#': M.Iron });
    for (let k = x.range(0, 3); k > 0; k--) c.rect(2 + x.r(36), 3 + x.r(20), 2, 1, x.soft());
  },
};

// #25 "Mario classical": thin ice ledges and crystal-capped concrete shelves on a mostly open field
const iceLedges: MapTemplate = {
  id: 'ice_ledges',
  family: 'sparse',
  name: 'Ice Ledges',
  tags: ['open', 'boss_ok'],
  weight: 7,
  build(c, x) {
    const shelf = (y: number, x0: number, x1: number) => {
      c.rect(x0, y, x1 - x0, 1, M.Crystal);
      c.rect(x0, y + 1, x1 - x0, 1, x.mid());
    };
    const ice = (y: number, x0: number, x1: number) => c.rect(x0, y, x1 - x0, 3, M.Ice);
    let y = x.range(1, 2);
    let wide = x.chance(50);
    while (y <= 21) {
      if (wide) {
        ice(y, 6, 34);
        shelf(y + 5, 4, 36);
      } else {
        ice(y, 0, 12);
        ice(y, 28, 40);
        shelf(y + 5, 0, 14);
        shelf(y + 5, 26, 40);
        c.rect(18, y + 3, 4, 4, x.soft());
      }
      y += 9;
      wide = !wide;
    }
  },
};

const GLYPHS: readonly (readonly string[])[] = [
  // heart (#18 "Love Deeply")
  ['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...'],
  // star
  ['...#...', '..###..', '#######', '.#####.', '.##.##.', '#.....#'],
  // arrow
  ['...#...', '..###..', '.#####.', '...#...', '...#...', '...#...'],
  // skull
  ['.#####.', '#.###.#', '#######', '.##.##.', '.#.#.#.'],
  // crown
  ['#..#..#', '##.#.##', '#######', '#######'],
  // tank
  ['...#...', '...#...', '##.#.##', '#######', '#######', '##...##'],
];

const LETTERS: Readonly<Record<string, readonly string[]>> = {
  W: ['#...#', '#...#', '#.#.#', '##.##', '#...#'],
  I: ['###', '.#.', '.#.', '.#.', '###'],
  N: ['#..#', '##.#', '#.##', '#..#', '#..#'],
  G: ['.###', '#...', '#.##', '#..#', '.###'],
  O: ['.##.', '#..#', '#..#', '#..#', '.##.'],
  T: ['###', '.#.', '.#.', '.#.', '.#.'],
  K: ['#..#', '#.#.', '##..', '#.#.', '#..#'],
  X: ['#..#', '.##.', '.##.', '.##.', '#..#'],
  P: ['###.', '#..#', '###.', '#...', '#...'],
  A: ['.##.', '#..#', '####', '#..#', '#..#'],
};
const WORDS = ['WIN', 'GO', 'TANK', 'TXP'];

// #18 / #40 / #44: a big picture or word dominating the field
const glyph: MapTemplate = {
  id: 'glyph',
  family: 'glyph',
  name: 'Picture',
  tags: [],
  weight: 7,
  build(c, x) {
    if (x.chance(55)) {
      const g = x.pick(GLYPHS);
      const s = x.pick([3, 3, 4]);
      const w = g[0].length * s;
      const gx = x.range(0, 40 - w);
      const fill = x.soft;
      stampScaled(c, g, gx, 2, { '#': fill }, s);
      // weathered rim like the official heart
      for (let y = 2; y < 2 + g.length * s; y++) {
        for (let xx = gx; xx < gx + w; xx++) if (c.get(xx, y) === M.Brick && x.chance(10)) c.set(xx, y, M.Weathered);
      }
      // smaller crystal glyphs around (#18)
      for (let k = x.range(1, 2); k > 0; k--) stampScaled(c, x.pick(GLYPHS), x.r(33), 15 + x.r(4), { '#': M.Crystal }, 1, x.chance(50));
    } else {
      const word = x.pick(WORDS);
      const letters = word.split('').map((ch) => LETTERS[ch]);
      const total = letters.reduce((a, l) => a + l[0].length + 1, -1);
      const s = Math.max(1, Math.min(3, Math.floor(38 / total)));
      let lx = Math.floor((40 - total * s) / 2);
      const ly = x.range(2, 6);
      const mat = x.chance(50) ? M.Iron : x.mid();
      for (const l of letters) {
        stampScaled(c, l, lx, ly, { '#': mat }, s);
        lx += (l[0].length + 1) * s;
      }
      // brick underline (#40)
      const uy = ly + 5 * s + 1;
      c.rect(2, uy, 36, 2, x.soft());
      for (let k = x.range(2, 4); k > 0; k--) c.rect(2 + x.r(34), uy, 2, 2, E);
      // lower field: a row of bunkers
      for (let bx = x.range(1, 4); bx < 36; bx += x.range(6, 9)) {
        const by = uy + 4 + x.r(Math.max(1, 21 - uy - 4));
        c.rect(bx, by, x.pick([2, 4]), 2, x.chance(50) ? x.mid() : x.soft());
      }
    }
  },
};

export const MISC_TEMPLATES: readonly MapTemplate[] = [gradientBands, ironWall, iceLedges, glyph];
