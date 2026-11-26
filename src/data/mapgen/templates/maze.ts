import { M } from '../canvas';
import type { MapTemplate } from '../types';
import { carveMaze } from '../util';

// #20 / #32 "Maze of Desert": full-width 2-wide corridor maze, concrete walls, a few loops
const corridorMaze: MapTemplate = {
  id: 'corridor_maze',
  family: 'maze',
  name: 'Desert Maze',
  tags: [],
  weight: 10,
  build(c, x) {
    const t = x.pick([1, 2, 2, 2]);
    const wall = x.chance(70) ? M.Concrete : M.Brick;
    c.rect(0, 2, 40, 22, wall);
    carveMaze(c, x, {
      x0: t === 2 ? x.pick([0, 1, 2]) : 1,
      y0: 2,
      cols: t === 2 ? 10 : 13,
      rows: t === 2 ? 6 : 7,
      t,
      post: wall,
      seg: () => (x.chance(18) ? x.mid() : wall),
      corridor: M.Empty,
      loopPct: x.range(8, 20),
      exits: 4,
      exitTo: 23,
    });
    // A grass "oasis" belt across one corridor row (#32)
    if (x.chance(45)) {
      const y = 2 + (2 + t) * x.range(1, t === 2 ? 4 : 5);
      c.replace((m) => m === M.Empty, M.Grass, y, y + 1);
    }
    // Crystal keystones on a few posts
    for (let k = x.range(1, 4); k > 0; k--) c.rect(1 + x.r(36), 4 + x.r(18), 2, 2, x.anchor());
  },
};

// #37 "Behind You": the corridors themselves are grass — you can't see where the walls end
const grassMaze: MapTemplate = {
  id: 'grass_maze',
  family: 'maze',
  name: 'Behind You',
  tags: [],
  weight: 9,
  build(c, x) {
    c.rect(0, 0, 40, 24, M.Grass);
    c.rect(0, 2, 40, 22, M.Brick);
    carveMaze(c, x, {
      x0: x.pick([0, 1, 2]),
      y0: 2,
      cols: 10,
      rows: 6,
      t: 2,
      post: () => x.soft(),
      seg: () => x.soft(),
      corridor: M.Grass,
      loopPct: x.range(18, 30),
      exits: 4,
      exitTo: 23,
    });
    // Open clearings punched into the grass so it's not all hidden
    for (let k = x.range(1, 3); k > 0; k--) c.rect(x.r(34), 3 + x.r(16), 6, 4, M.Empty);
    for (let k = x.range(2, 5); k > 0; k--) c.rect(2 + x.r(36), 4 + x.r(18), 2, 2, M.Scorch);
  },
};

// #21 "Lose in Iron Hollow": iron posts on a lattice; segments are iron, concrete, grass or grass-hidden water
const ironLattice: MapTemplate = {
  id: 'iron_lattice',
  family: 'maze',
  name: 'Iron Hollow',
  tags: [],
  weight: 7,
  minDifficulty: 1,
  maxRepair: 40,
  build(c, x) {
    carveMaze(c, x, {
      x0: 2,
      y0: 2,
      cols: 10,
      rows: 6,
      t: 2,
      post: M.Iron,
      seg: () => x.pick([M.Iron, M.Iron, M.Concrete, M.GrassWater, M.Grass, x.soft()]),
      corridor: () => (x.chance(10) ? M.Grass : M.Empty),
      loopPct: x.range(30, 45),
      exits: 5,
      exitTo: 23,
    });
  },
};

// #30 "River Zone": the maze walls are water — a hovering-tank paradise, a crawl for everyone else
const waterMaze: MapTemplate = {
  id: 'water_maze',
  family: 'maze',
  name: 'River Zone',
  tags: [],
  weight: 7,
  maxRepair: 40,
  build(c, x) {
    carveMaze(c, x, {
      x0: x.pick([0, 1, 2]),
      y0: 2,
      cols: 10,
      rows: 6,
      t: 2,
      post: M.Water,
      seg: () => (x.chance(12) ? x.mid() : M.Water),
      corridor: () => (x.chance(8) ? M.Ice : M.Empty),
      loopPct: x.range(20, 35),
      exits: 5,
      exitTo: 23,
    });
    // Little fortlets on random dry cells
    for (let k = x.range(1, 3); k > 0; k--) {
      const px = 1 + x.r(36);
      const py = 4 + x.r(17);
      if (c.get(px, py) === M.Empty) c.rect(px, py, 2, 1, x.mid());
    }
  },
};

export const MAZE_TEMPLATES: readonly MapTemplate[] = [corridorMaze, grassMaze, ironLattice, waterMaze];
