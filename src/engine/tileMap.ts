import {
  MAP_COLS,
  MAP_ROWS,
  PLAY_COLS,
  PLAY_ROWS,
  TILE_BORDER,
  HALF_BRICK_DESTROY,
  FLAG_TILE_X,
  FLAG_TILE_Y,
  HIDDEN_TREASURE_COOKIES,
} from '../data/constants';
import { StageData } from '../data/stageLoader';
import { DelphiRng } from './rng';

export interface HiddenTreasure {
  active: boolean;
  tileX: number;
  tileY: number;
  cookieId: number;
}

// Tile classification helpers matching Tank.exe tile IDs in Back.png (64 tiles)
export function isIce(t: number): boolean {
  return t >= 0 && t <= 3;
}
export function isWater(t: number): boolean {
  return t >= 4 && t <= 7;
}
export function isGrass(t: number): boolean {
  return t >= 8 && t <= 11;
}
export function isBurnedGrass(t: number): boolean {
  return t >= 12 && t <= 15;
}
export function isFullBrick(t: number): boolean {
  return t >= 24 && t <= 27;
}
export function isHalfBrick(t: number): boolean {
  return t >= 28 && t <= 35;
}
export function isQuarterBrick(t: number): boolean {
  return t >= 36 && t <= 39;
}
export function isBrick(t: number): boolean {
  return t >= 24 && t <= 39;
}
export function isConcrete(t: number): boolean {
  return t >= 40 && t <= 55;
}
export function isIron(t: number): boolean {
  return t >= 56 && t <= 59;
}
export function isCrystal(t: number): boolean {
  return t >= 60 && t <= 63;
}
export function isSolidWall(t: number): boolean {
  return t >= 24; // includes brick, concrete, iron, crystal, and border (64)
}
export function isDestructibleWall(t: number): boolean {
  return t >= 24 && t <= 59;
}

// Shadow jump table offset from 0x490c7b (indexed by t - 24 for t in 24..39)
const SHADOW_SELF_ADD = [
  0x00, 0x00, 0x00, 0x00, // 24..27 (never reached, returns -1 early)
  0xa0, 0xa0,             // 28..29 top-half brick
  0x80, 0x80,             // 30..31 bottom-half brick
  0x40, 0x40,             // 32..33 left-half brick
  0x60, 0x60,             // 34..35 right-half brick
  0x20,                   // 36 TL quarter brick
  0x80,                   // 37 BL quarter brick
  0x00,                   // 38 TR quarter brick
  0x40,                   // 39 BR quarter brick
] as const;

export class TileMap {
  // 42x32 grids stored row-major: index = y * MAP_COLS + x
  readonly layer0 = new Int16Array(MAP_COLS * MAP_ROWS);
  readonly layer1 = new Int16Array(MAP_COLS * MAP_ROWS);
  readonly shadow = new Int16Array(MAP_COLS * MAP_ROWS);

  // 3 BFS distance heatmaps to the Flag (matching 0x4dc904, 0x4dde04, 0x4df304)
  // 0 = Normal, 1 = AmphiTank (cross water), 2 = AntiSkid (ice cheap)
  readonly distFields: [Int32Array, Int32Array, Int32Array] = [
    new Int32Array(MAP_COLS * MAP_ROWS),
    new Int32Array(MAP_COLS * MAP_ROWS),
    new Int32Array(MAP_COLS * MAP_ROWS),
  ];

  treasures: HiddenTreasure[] = [];
  onTreasureRevealed?: (tileX: number, tileY: number, cookieId: number) => void;

  private animTick = 0;

  constructor() {
    this.clear();
  }

  clear(): void {
    this.layer0.fill(-1);
    this.layer1.fill(-1);
    this.shadow.fill(-1);
    for (let x = 0; x < MAP_COLS; x++) {
      this.layer0[0 * MAP_COLS + x] = TILE_BORDER;
      this.layer0[(MAP_ROWS - 1) * MAP_COLS + x] = TILE_BORDER;
      this.layer1[0 * MAP_COLS + x] = TILE_BORDER;
      this.layer1[(MAP_ROWS - 1) * MAP_COLS + x] = TILE_BORDER;
    }
    for (let y = 0; y < MAP_ROWS; y++) {
      this.layer0[y * MAP_COLS + 0] = TILE_BORDER;
      this.layer0[y * MAP_COLS + (MAP_COLS - 1)] = TILE_BORDER;
      this.layer1[y * MAP_COLS + 0] = TILE_BORDER;
      this.layer1[y * MAP_COLS + (MAP_COLS - 1)] = TILE_BORDER;
    }
    this.treasures = [];
  }

  get0(x: number, y: number): number {
    if (x < 0 || x >= MAP_COLS || y < 0 || y >= MAP_ROWS) return TILE_BORDER;
    return this.layer0[y * MAP_COLS + x];
  }

  get1(x: number, y: number): number {
    if (x < 0 || x >= MAP_COLS || y < 0 || y >= MAP_ROWS) return TILE_BORDER;
    return this.layer1[y * MAP_COLS + x];
  }

  set0(x: number, y: number, val: number): void {
    if (x <= 0 || x >= MAP_COLS - 1 || y <= 0 || y >= MAP_ROWS - 1) return;
    this.layer0[y * MAP_COLS + x] = val;
  }

  set1(x: number, y: number, val: number, triggerTreasure = true): void {
    if (x <= 0 || x >= MAP_COLS - 1 || y <= 0 || y >= MAP_ROWS - 1) return;
    this.layer1[y * MAP_COLS + x] = val;
    this.updateShadowAround(x, y);

    if (triggerTreasure && val < 24) {
      for (const tr of this.treasures) {
        if (tr.active && tr.tileX === x && tr.tileY === y) {
          tr.active = false;
          this.onTreasureRevealed?.(x, y, tr.cookieId);
        }
      }
    }
  }

  fillRect0(x: number, y: number, w: number, h: number, val: number): void {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        this.set0(x + dx, y + dy, val);
      }
    }
  }

  fillRect1(x: number, y: number, w: number, h: number, val: number, triggerTreasure = false): void {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        this.set1(x + dx, y + dy, val, triggerTreasure);
      }
    }
  }

  loadStage(stage: StageData, rng: DelphiRng): void {
    this.clear();

    // Copy 40x30 playable grid into 1..40, 1..30
    for (let y = 0; y < PLAY_ROWS; y++) {
      for (let x = 0; x < PLAY_COLS; x++) {
        this.layer0[(y + 1) * MAP_COLS + (x + 1)] = stage.layer0[y * PLAY_COLS + x];
        this.layer1[(y + 1) * MAP_COLS + (x + 1)] = stage.layer1[y * PLAY_COLS + x];
      }
    }

    // Exact spawn-zone clearing from 0x4c9a75..0x4c9b50:
    // Top-left enemy spawn (1,1) 2x2 both layers
    this.fillRect0(1, 1, 2, 2, -1);
    this.fillRect1(1, 1, 2, 2, -1);
    // Top-right enemy spawn (39,1) 2x2 both layers
    this.fillRect0(39, 1, 2, 2, -1);
    this.fillRect1(39, 1, 2, 2, -1);
    // Bottom spawn area layer0 (17, 28) 8x3
    this.fillRect0(17, 28, 8, 3, -1);
    // P1 spawn layer1 (17, 28) 2x3
    this.fillRect1(17, 28, 2, 3, -1);
    // P2 spawn layer1 (23, 28) 2x3
    this.fillRect1(23, 28, 2, 3, -1);
    // Flag area layer1 (20, 29) 2x2
    this.fillRect1(20, 29, 2, 2, -1);

    // Place hidden treasures (0x4c9b55..0x4c9c36)
    this.treasures = [];
    const flags = [stage.includeMaxSpeedPower, stage.includeMaxCaissonArmor];
    for (let i = 0; i < 2; i++) {
      if (!flags[i]) continue;
      let placed = false;
      for (let tries = 0; tries < 12000; tries++) {
        const tx = rng.random(38) + 2; // 2..39
        const ty = rng.random(28) + 2; // 2..29
        if (this.treasures.some((t) => t.tileX === tx && t.tileY === ty)) continue;
        const tile = this.get1(tx, ty);
        if (!isDestructibleWall(tile)) continue; // 24..59
        // Exclude Flag protection box: x in 18..23 and y in 27..30
        if (tx >= 18 && tx <= 23 && ty >= 27 && ty <= 30) continue;
        this.treasures.push({
          active: true,
          tileX: tx,
          tileY: ty,
          cookieId: HIDDEN_TREASURE_COOKIES[i],
        });
        placed = true;
        break;
      }
      if (!placed) {
        // Not placed if map has no valid wall
      }
    }

    this.recomputeAllShadows();
    this.rebuildDistanceField(0);
    this.rebuildDistanceField(1);
    this.rebuildDistanceField(2);
  }

  // Exact shadow tile computation from 0x490b44
  computeShadowTile(x: number, y: number): number {
    if (x <= 0 || x >= MAP_COLS - 1 || y <= 0 || y >= MAP_ROWS - 1) return -1;
    const cur = this.get1(x, y);
    // Full solid tiles (24..27 or 40..63) do not receive shadow overlay
    if ((cur >= 24 && cur <= 27) || (cur >= 40 && cur <= 63)) {
      return -1;
    }

    let bx = 0;

    // Top-left neighbor (x-1, y-1) — exact 0x490b7c..0x490bb0
    const tl = this.get1(x - 1, y - 1);
    if (
      (tl >= 24 && tl <= 27) ||
      (tl >= 30 && tl <= 33) ||
      tl === 38 ||
      (tl >= 40 && tl <= 63)
    ) {
      bx = 1;
    }

    // Left neighbor (x-1, y) — exact 0x490bb2..0x490c0b
    const lt = this.get1(x - 1, y);
    if ((lt >= 24 && lt <= 27) || (lt >= 30 && lt <= 31) || (lt >= 40 && lt <= 63)) {
      bx += 10;
    } else if (lt === 28 || lt === 29 || lt === 37) {
      bx += 2;
    } else if (lt === 32 || lt === 33 || lt === 38) {
      bx += 8;
    }

    // Top neighbor (x, y-1)
    const tp = this.get1(x, y - 1);
    if ((tp >= 24 && tp <= 27) || (tp >= 32 && tp <= 33) || (tp >= 40 && tp <= 63)) {
      bx += 20;
    } else if (tp === 30 || tp === 31 || tp === 38) {
      bx += 16;
    } else if (tp === 34 || tp === 35 || tp === 39) {
      bx += 4;
    }

    // Self half/quarter brick offset (0x490c62)
    if (cur >= 24 && cur <= 39) {
      bx += SHADOW_SELF_ADD[cur - 24];
    }

    return bx === 0 ? -1 : bx;
  }

  updateShadowAround(x: number, y: number): void {
    const coords = [
      [x, y],
      [x + 1, y],
      [x, y + 1],
      [x + 1, y + 1],
    ];
    for (const [cx, cy] of coords) {
      if (cx > 0 && cx < MAP_COLS - 1 && cy > 0 && cy < MAP_ROWS - 1) {
        this.shadow[cy * MAP_COLS + cx] = this.computeShadowTile(cx, cy);
      }
    }
  }

  recomputeAllShadows(): void {
    this.shadow.fill(-1);
    for (let y = 1; y < MAP_ROWS - 1; y++) {
      for (let x = 1; x < MAP_COLS - 1; x++) {
        this.shadow[y * MAP_COLS + x] = this.computeShadowTile(x, y);
      }
    }
  }

  // Exact tile animation from 0x490660 (called once per 20ms tick)
  animateTiles(): void {
    this.animTick++;
    // Water (4..7) animates every 8 ticks, Ice (0..3) shimmer every 12 ticks, Crystal (60..63) every 10 ticks
    const stepWater = (this.animTick % 8) === 0;
    const stepIce = (this.animTick % 12) === 0;
    const stepCrystal = (this.animTick % 10) === 0;
    if (!stepWater && !stepIce && !stepCrystal) return;

    for (let y = 1; y < MAP_ROWS - 1; y++) {
      const rowOff = y * MAP_COLS;
      for (let x = 1; x < MAP_COLS - 1; x++) {
        const idx = rowOff + x;
        const t0 = this.layer0[idx];
        if (stepWater && t0 >= 4 && t0 <= 7) {
          this.layer0[idx] = 4 + ((t0 - 4 + 1) & 3);
        } else if (stepIce && t0 >= 0 && t0 <= 3) {
          this.layer0[idx] = (t0 + 1) & 3;
        }
        if (stepCrystal) {
          const t1 = this.layer1[idx];
          if (t1 >= 60 && t1 <= 63) {
            this.layer1[idx] = 60 + ((t1 - 60 + 1) & 3);
          }
        }
      }
    }
  }

  /**
   * Exact bullet-vs-wall destruction logic from TArmsSprite.HitMap (0x4940e4..0x49429d).
   * Returns bullet life consumed (>0 means hit wall, 0 means passed through).
   */
  damageWallByBullet(
    tx: number,
    ty: number,
    bulletDir: number,
    bulletLife: number,
    rng: DelphiRng
  ): { hit: boolean; lifeCost: number; destroyed: boolean } {
    const t = this.get1(tx, ty);
    if (t < 24) {
      return { hit: false, lifeCost: 0, destroyed: false };
    }
    if (t === TILE_BORDER || isCrystal(t)) {
      return { hit: true, lifeCost: 100, destroyed: false };
    }

    // 0x494146: Full brick (24..27)
    // Only destroyed in 1 shot if bulletLife > 1 (AP or Explose LV2+); otherwise chips to half-brick!
    if (isFullBrick(t)) {
      if (bulletLife > 1) {
        this.set1(tx, ty, -1);
        return { hit: true, lifeCost: 2, destroyed: true };
      }
      const nextTile = 28 + bulletDir * 2 + rng.random(2);
      this.set1(tx, ty, nextTile);
      return { hit: true, lifeCost: 1, destroyed: false };
    }

    // 0x49419c: Half brick (28..35) -> lookup HALF_BRICK_DESTROY[dir][(t-28)>>1]
    if (isHalfBrick(t)) {
      const halfKind = (t - 28) >> 1;
      const nextTile = HALF_BRICK_DESTROY[bulletDir][halfKind];
      this.set1(tx, ty, nextTile);
      return { hit: true, lifeCost: 1, destroyed: nextTile < 0 };
    }

    // 0x4941e6: Quarter brick (36..39) -> always destroyed, costs 1 life
    if (isQuarterBrick(t)) {
      this.set1(tx, ty, -1);
      return { hit: true, lifeCost: 1, destroyed: true };
    }

    // 0x494200: Concrete / Stone (40..55, 4 tiers x 4 variants)
    // ebp = (59 - t) >> 2: 40..43 -> 4, 44..47 -> 3, 48..51 -> 2, 52..55 -> 1
    if (isConcrete(t)) {
      const remainingHits = (59 - t) >> 2;
      if (remainingHits <= bulletLife) {
        this.set1(tx, ty, -1);
        return { hit: true, lifeCost: remainingHits, destroyed: true };
      } else {
        const nextTile = t + bulletLife * 4;
        this.set1(tx, ty, nextTile);
        return { hit: true, lifeCost: bulletLife, destroyed: false };
      }
    }

    // 0x494269: Iron / Steel (56..59) -> ONLY broken if bulletLife >= 6 (AP bullet), costs 8 life
    if (isIron(t)) {
      if (bulletLife >= 6) {
        this.set1(tx, ty, -1);
        return { hit: true, lifeCost: 8, destroyed: true };
      }
      return { hit: true, lifeCost: 100, destroyed: false };
    }

    return { hit: true, lifeCost: 100, destroyed: false };
  }

  // Flag Guard fortification (Cookie 20): surrounds flag with iron (56) or removes walls
  applyFlagGuard(fortify: boolean, isCrystalWall = false): void {
    const wallTile = fortify ? (isCrystalWall ? 60 : 56) : -1;
    // Flag is at x=20..21, y=29..30. Ring is x=19..22, y=28 and (19,29),(19,30),(22,29),(22,30)
    for (let x = 19; x <= 22; x++) {
      this.set1(x, 28, wallTile, false);
    }
    this.set1(19, 29, wallTile, false);
    this.set1(19, 30, wallTile, false);
    this.set1(22, 29, wallTile, false);
    this.set1(22, 30, wallTile, false);
  }

  // Rebuilds one of the 3 BFS/Dijkstra distance fields toward the Flag (exact costs from 0x490db0..0x490eec)
  // mode: 0 = Normal, 1 = AmphiTank, 2 = AntiSkid
  rebuildDistanceField(mode: 0 | 1 | 2): void {
    const field = this.distFields[mode];
    const INF = 100000;
    field.fill(INF);

    const queueX: number[] = [];
    const queueY: number[] = [];

    const seed = (x: number, y: number) => {
      const idx = y * MAP_COLS + x;
      field[idx] = 0;
      queueX.push(x);
      queueY.push(y);
    };

    seed(FLAG_TILE_X, FLAG_TILE_Y);
    seed(FLAG_TILE_X + 1, FLAG_TILE_Y);
    seed(FLAG_TILE_X, FLAG_TILE_Y + 1);
    seed(FLAG_TILE_X + 1, FLAG_TILE_Y + 1);

    // Exact tile step costs from 0x490db0..0x490e99
    const tileCost = (x: number, y: number): number => {
      if (x <= 0 || x >= MAP_COLS - 1 || y <= 0 || y >= MAP_ROWS - 1) return INF;
      const t0 = this.layer0[y * MAP_COLS + x];
      const t1 = this.layer1[y * MAP_COLS + x];

      let cost: number;
      if (t1 >= 60) {
        return INF; // Crystal (60..63) & Border (64) = 100000
      } else if (t1 >= 56) {
        cost = 4096; // Iron (56..59)
      } else if (t1 >= 40 && t1 <= 43) {
        cost = 16; // Undamaged Concrete (40..43)
      } else if (t1 >= 28 && t1 <= 39) {
        cost = 6; // Half / Quarter Brick (28..39)
      } else if (t1 >= 24 && t1 <= 27) {
        cost = 8; // Full Brick (24..27)
      } else {
        cost = 3; // Empty, Grass, or damaged Concrete (44..55)
      }

      if (mode !== 1 && isWater(t0)) {
        cost += 4096; // Water impassable unless AmphiTank
      } else if (mode !== 2 && isIce(t0)) {
        cost += 8; // Ice penalty unless AntiSkid
      }

      return cost;
    };

    // SPFA / Bellman-Ford queue (fast on 42x32 grid: ~1300 cells)
    const inQueue = new Uint8Array(MAP_COLS * MAP_ROWS);
    let head = 0;
    while (head < queueX.length) {
      const cx = queueX[head];
      const cy = queueY[head];
      head++;
      const cIdx = cy * MAP_COLS + cx;
      inQueue[cIdx] = 0;
      const curD = field[cIdx];

      const neighbors = [
        [cx, cy - 1],
        [cx + 1, cy],
        [cx, cy + 1],
        [cx - 1, cy],
      ];
      for (const [nx, ny] of neighbors) {
        if (nx <= 0 || nx >= MAP_COLS - 1 || ny <= 0 || ny >= MAP_ROWS - 1) continue;
        const step = tileCost(nx, ny);
        if (step >= INF) continue;
        const nIdx = ny * MAP_COLS + nx;
        const nd = curD + step;
        if (nd < field[nIdx]) {
          field[nIdx] = nd;
          if (!inQueue[nIdx]) {
            inQueue[nIdx] = 1;
            queueX.push(nx);
            queueY.push(ny);
          }
        }
      }
    }
  }

  /** Sum of 2x2 tile distances matching sub_00494be0 for AI navigation */
  get2x2Distance(mode: 0 | 1 | 2, tx: number, ty: number): number {
    const field = this.distFields[mode];
    const getD = (x: number, y: number) => {
      if (x <= 0 || x >= MAP_COLS - 1 || y <= 0 || y >= MAP_ROWS - 1) return 100000;
      return field[y * MAP_COLS + x];
    };
    return getD(tx, ty) + getD(tx + 1, ty) + getD(tx, ty + 1) + getD(tx + 1, ty + 1);
  }
}
