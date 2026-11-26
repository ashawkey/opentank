import { M } from '../canvas';
import type { MapTemplate } from '../types';
import { E, mx, scatter } from '../util';

// #29 "Golden Towner": staircases of alternating iron / concrete steps forming a V (or Λ / chevrons)
const goldenV: MapTemplate = {
  id: 'golden_v',
  family: 'funnel',
  name: 'Golden Stairs',
  tags: ['open', 'boss_ok'],
  weight: 10,
  build(c, x) {
    const shape = x.pick(['v', 'v', 'lambda', 'chevrons'] as const);
    const step = x.pick([2, 4]);
    const sw = x.pick([4, 4, 6]);
    const a = x.hard();
    const b = x.mid();
    const draw = (y0: number, up: boolean, count: number) => {
      for (let i = 0; i < count; i++) {
        const y = up ? y0 - i * step : y0 + i * step;
        const xx = 18 - i * (sw - 2) - sw;
        if (xx < -sw) break;
        const m = i % 2 === 0 ? a : b;
        c.rect(xx, y, sw, 2, m);
        c.rect(mx(xx, sw), y, sw, 2, m);
      }
    };
    if (shape === 'v') draw(23, true, 10);
    else if (shape === 'lambda') draw(3, false, 10);
    else {
      draw(10, true, 5);
      draw(21, true, 6);
    }
    // Apex block (Golden Towner's brick tower)
    if (x.chance(60)) c.rect(16, shape === 'lambda' ? 22 : 4, 8, 2, x.soft());
    if (x.chance(50)) c.rect(18, shape === 'lambda' ? 20 : 2, 4, 2, x.soft());
  },
};

// #45 "Chunnel": stacked 2-row layers of gapped iron with a concrete V opening toward the base
const chunnel: MapTemplate = {
  id: 'chunnel',
  family: 'funnel',
  name: 'Chunnel',
  tags: [],
  weight: 9,
  minDifficulty: 1,
  build(c, x) {
    if (x.chance(60)) for (let bx = x.r(2); bx < 20; bx += 6) c.rect(bx, 0, 4, 2, x.soft());
    const y0 = x.range(2, 5);
    const layers = x.range(5, 7);
    const spread = x.pick([3, 4]);
    const seg = x.pick([4, 4, 6]);
    for (let i = 0; i < layers; i++) {
      const y = y0 + i * 2;
      // Concrete lip of the V on this layer (left half), iron segments outward of it
      const lipEnd = i === 0 ? 18 : 20 - spread * i;
      const lipStart = Math.max(0, lipEnd - (i === 0 ? 0 : x.pick([4, 6])));
      if (i === 0) c.rect(18, y, 2, 2, M.Crystal);
      else c.rect(lipStart, y, lipEnd - lipStart, 2, M.Concrete);
      const phase = (i % 2) * 2 + x.r(2);
      for (let sx = lipStart - 2 - phase; sx > -seg; sx -= seg + 2) c.rect(Math.max(0, sx - seg + 2), y, Math.min(seg, sx + 2), 2, M.Iron);
    }
    c.mirrorX(0, y0 + layers * 2);
    // Concrete stubs flanking the base approach
    const sy = y0 + layers * 2 + x.range(2, 4);
    c.rect(4, sy, 3, 2, M.Concrete);
    c.rect(33, sy, 3, 2, M.Concrete);
    c.rect(0, sy, 2, 2, M.Iron);
    c.rect(38, sy, 2, 2, M.Iron);
  },
};

// #48 "Iron Zone": random iron shards (L / Z / diagonal fragments) strewn over an open field — asymmetric
const ironZone: MapTemplate = {
  id: 'iron_zone',
  family: 'funnel',
  name: 'Iron Zone',
  tags: ['open'],
  weight: 8,
  minDifficulty: 1,
  build(c, x) {
    const shards: readonly (readonly string[])[] = [
      ['####', '###.'],
      ['.##', '##.', '#..'],
      ['###', '..#', '..#'],
      ['##.', '.##', '..##'],
      ['#####'],
      ['@###', '.##'],
      ['##', '##', '.#'],
    ];
    scatter(c, x, x.range(10, 15), 5, 4, [0, 2, 40, 22], (px, py) => {
      const s = x.pick(shards);
      c.stamp(s, px, py, { '#': M.Iron, '@': M.Crystal }, x.chance(50), x.chance(50));
    }, 1);
    // A crystal-rimmed iron arc somewhere at the top (#48)
    const ax = x.range(4, 30);
    c.line(ax, 5, ax + 4, 1, M.Crystal, 1);
    c.rect(ax + 1, 2, 5, 1, M.Iron);
  },
};

export const FUNNEL_TEMPLATES: readonly MapTemplate[] = [goldenV, chunnel, ironZone];
