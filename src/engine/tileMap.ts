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
  0xa0, 0xa0,             // 28..29 top-half brick (TL + TR shadow composite, covered by top-half brick)
  0x80, 0x80,             // 30..31 right-half brick (TR shadow composite, covered by right-half brick)
  0x40, 0x40,             // 32..33 bottom-half brick (BL shadow composite, covered by bottom-half brick)
  0x60, 0x60,             // 34..35 left-half brick (TL + BL shadow composite, covered by left-half brick)
  0x20,                   // 36 TL quarter brick
  0x80,                   // 37 TR quarter brick
  0x00,                   // 38 BR quarter brick
  0x40,                   // 39 BL quarter brick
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
    this.animTick = 0;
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

  // Exact tile animation from 0x490660..0x4907d6 (called once per 20ms tick)
  animateTiles(): void {
    this.animTick++;
    const tick = this.animTick;
    // 0x490674: Water (4..7) steps when (tick & 7) === 3 on diagonal wave band ((x + y) & 0x78) === (tick & 0x78)
    // 0x4906f0: Ice (0..3) steps when (tick & 0xac) === 0
    // 0x490760: Crystal (60..63) steps when (tick & 0x5f) === 0x0f
    const stepWater = (tick & 7) === 3;
    const waterBand = tick & 0x78;
    const stepIce = (tick & 0xac) === 0;
    const stepCrystal = (tick & 0x5f) === 0x0f;
    if (!stepWater && !stepIce && !stepCrystal) return;

    for (let y = 1; y < MAP_ROWS - 1; y++) {
      const rowOff = y * MAP_COLS;
      for (let x = 1; x < MAP_COLS - 1; x++) {
        const idx = rowOff + x;
        const t0 = this.layer0[idx];
        if (stepWater && t0 >= 4 && t0 <= 7 && ((x + y) & 0x78) === waterBand) {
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

  // Rebuilds one of the 3 BFS distance fields toward the Flag (exact 4-queue propagation from 0x490db0..0x49163e)
  // mode: 0 = Normal, 1 = AmphiTank, 2 = AntiSkid
  rebuildDistanceField(
    mode: 0 | 1 | 2,
    slowTankTiles: readonly { tx: number; ty: number }[] = []
  ): void {
    const field = this.distFields[mode];
    const INF = 100000;
    const blocked = new Uint8Array(MAP_COLS * MAP_ROWS);

    const q0X: number[] = [];
    const q0Y: number[] = [];
    const q0D: number[] = [];
    const q1X: number[] = [];
    const q1Y: number[] = [];
    const q1D: number[] = [];
    const q2X: number[] = [];
    const q2Y: number[] = [];
    const q3X: number[] = [];
    const q3Y: number[] = [];

    const pushQ0 = (x: number, y: number, d: number) => {
      field[y * MAP_COLS + x] = d;
      q0X.push(x);
      q0Y.push(y);
      q0D.push(d);
    };
    const pushQ1 = (x: number, y: number, d: number) => {
      field[y * MAP_COLS + x] = d;
      q1X.push(x);
      q1Y.push(y);
      q1D.push(d);
    };

    // 1. Initialize blocked bitmap & initial field sentinels (-4 border, 0 flag, -1 flag ring, -2 interior)
    for (let y = 0; y < MAP_ROWS; y++) {
      for (let x = 0; x < MAP_COLS; x++) {
        const idx = y * MAP_COLS + x;
        const t1 = this.layer1[idx];
        const t0 = this.layer0[idx];
        blocked[idx] = (t1 >= 56 && t1 <= 64) || (mode !== 1 && isWater(t0)) ? 1 : 0;

        if (x === 0 || x === MAP_COLS - 1 || y === 0 || y === MAP_ROWS - 1) {
          field[idx] = -4;
        } else if (x >= FLAG_TILE_X && x <= FLAG_TILE_X + 1 && y >= FLAG_TILE_Y && y <= FLAG_TILE_Y + 1) {
          pushQ0(x, y, 0);
        } else if (x >= FLAG_TILE_X - 1 && x <= FLAG_TILE_X + 2 && y >= FLAG_TILE_Y - 1 && y <= FLAG_TILE_Y + 1) {
          field[idx] = -1;
        } else {
          field[idx] = -2;
        }
      }
    }

    // 2. Mark straight-line Flag shooting corridors (-1) upward (cols 19..22), left & right (rows 28..30) (0x491029..0x4910da)
    for (let x = FLAG_TILE_X - 1; x <= FLAG_TILE_X + 2; x++) {
      for (let y = FLAG_TILE_Y - 2; y >= 1; y--) {
        if (blocked[y * MAP_COLS + x]) break;
        field[y * MAP_COLS + x] = -1;
      }
    }
    for (let y = FLAG_TILE_Y - 1; y <= FLAG_TILE_Y + 1; y++) {
      for (let x = FLAG_TILE_X - 2; x >= 1; x--) {
        if (blocked[y * MAP_COLS + x]) break;
        field[y * MAP_COLS + x] = -1;
      }
      for (let x = FLAG_TILE_X + 3; x <= MAP_COLS - 2; x++) {
        if (blocked[y * MAP_COLS + x]) break;
        field[y * MAP_COLS + x] = -1;
      }
    }

    // 3. Detect 1-tile-wide impassable slits (-6, queued in q3) so 2x2 tanks don't jam (0x4910dc..0x4911d2)
    // Exact 0x4d2998..0x4d29c8 direction ring: prev=table[i], cur=table[i+1], next=table[i+2]
    const slitRing: readonly [number, number][] = [
      [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0],
    ];
    const isBlockedAt = (x: number, y: number): boolean => {
      if (x < 0 || x >= MAP_COLS || y < 0 || y >= MAP_ROWS) return true;
      return blocked[y * MAP_COLS + x] !== 0;
    };
    for (let y = 0; y < MAP_ROWS - 2; y++) {
      for (let x = 2; x < MAP_COLS - 2; x++) {
        if (x >= FLAG_TILE_X - 1 && x <= FLAG_TILE_X + 2 && y >= FLAG_TILE_Y - 1 && y <= FLAG_TILE_Y + 1) continue;
        if (!blocked[y * MAP_COLS + x]) continue;
        for (let i = 0; i < 4; i++) {
          const [pdx, pdy] = slitRing[i];
          const [dx, dy] = slitRing[i + 1];
          const [ndx, ndy] = slitRing[i + 2];
          const nx = x + dx;
          const ny = y + dy;
          if (nx <= 0 || nx >= MAP_COLS - 1 || ny <= 0 || ny >= MAP_ROWS - 1) continue;
          if (isBlockedAt(nx, ny)) continue;
          if (
            isBlockedAt(x + dx * 2, y + dy * 2) ||
            isBlockedAt(nx + pdx, ny + pdy) ||
            isBlockedAt(nx + ndx, ny + ndy)
          ) {
            field[ny * MAP_COLS + nx] = -6;
            q3X.push(nx);
            q3Y.push(ny);
          }
        }
      }
    }

    // 4. Mark slow/stationary tanks (speed <= 100) as -5 obstacles queued in q2 (0x4911d8..0x491284)
    for (const st of slowTankTiles) {
      for (let dy = 0; dy <= 1; dy++) {
        for (let dx = 0; dx <= 1; dx++) {
          const tx = st.tx + dx;
          const ty = st.ty + dy;
          if (tx > 0 && tx < MAP_COLS - 1 && ty > 0 && ty < MAP_ROWS - 1) {
            field[ty * MAP_COLS + tx] = -5;
            q2X.push(tx);
            q2Y.push(ty);
          }
        }
      }
    }

    // Exact tile step cost from 0x490db0..0x490e99
    // isNormalPass = 0 for corridor queue (q0), 1 for normal queue (q1)
    const tileCost = (x: number, y: number, isNormalPass: 0 | 1): number => {
      const idx = y * MAP_COLS + x;
      const t0 = this.layer0[idx];
      const t1 = this.layer1[idx];

      let cost: number;
      if (t1 >= 60) {
        return INF; // Crystal (60..63) & Border (64)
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

      if (isNormalPass === 0) {
        cost = Math.trunc((cost * 2) / 3); // 2/3 shooting-corridor discount (0x490e30)
      }

      if (mode !== 1 && isWater(t0)) {
        cost += 4096 + (isNormalPass << 11); // 4096 corridor, 6144 normal (0x490e63)
      } else if (mode !== 2 && isIce(t0)) {
        cost += 8 + (isNormalPass << 2); // 8 corridor, 12 normal (0x490e91)
      }
      return cost;
    };

    const dirs: readonly [number, number][] = [
      [0, -1], [1, 0], [0, 1], [-1, 0],
    ];

    // 5. Queue 0: Priority propagation along Flag shooting corridors (0x491289..0x491374)
    let h0 = 0;
    while (h0 < q0X.length) {
      const cx = q0X[h0];
      const cy = q0Y[h0];
      const cd = q0D[h0];
      h0++;
      if (field[cy * MAP_COLS + cx] !== cd) continue;
      for (const [dx, dy] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        const nIdx = ny * MAP_COLS + nx;
        const nv = field[nIdx];
        if (nv < -2) continue;
        const step = tileCost(nx, ny, 0);
        const nd = cd + step;
        if (nv < 0 || nv > nd) {
          if (nv >= -1) {
            pushQ0(nx, ny, nd);
          } else {
            pushQ1(nx, ny, nd);
          }
        }
      }
    }

    // 6. Queue 1: Normal propagation across remaining cells (0x49137f..0x491443)
    let h1 = 0;
    while (h1 < q1X.length) {
      const cx = q1X[h1];
      const cy = q1Y[h1];
      const cd = q1D[h1];
      h1++;
      if (cd !== -1 && field[cy * MAP_COLS + cx] !== cd) continue;
      for (const [dx, dy] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        const nIdx = ny * MAP_COLS + nx;
        const nv = field[nIdx];
        if (nv < -2) continue;
        const step = tileCost(nx, ny, 1);
        const nd = cd + step;
        if (nv < 0 || nv > nd) {
          pushQ1(nx, ny, nd);
        }
      }
    }

    // 7. Fill outer border with INF (0x491449..0x49148c)
    for (let x = 0; x < MAP_COLS; x++) {
      field[0 * MAP_COLS + x] = INF;
      field[(MAP_ROWS - 1) * MAP_COLS + x] = INF;
    }
    for (let y = 0; y < MAP_ROWS; y++) {
      field[y * MAP_COLS + 0] = INF;
      field[y * MAP_COLS + (MAP_COLS - 1)] = INF;
    }

    // 8. Queue 2: Stationary tank cells (-5) take max finite cardinal ray neighbor (0x491491..0x491558)
    for (let i = 0; i < q2X.length; i++) {
      const cx = q2X[i];
      const cy = q2Y[i];
      let best = 0;
      for (const [dx, dy] of dirs) {
        let rx = cx + dx;
        let ry = cy + dy;
        while (rx >= 0 && rx < MAP_COLS && ry >= 0 && ry < MAP_ROWS && field[ry * MAP_COLS + rx] < 0) {
          rx += dx;
          ry += dy;
        }
        if (rx >= 0 && rx < MAP_COLS && ry >= 0 && ry < MAP_ROWS) {
          const v = field[ry * MAP_COLS + rx];
          if (v > best && v < INF) best = v;
        }
      }
      field[cy * MAP_COLS + cx] = best > 0 ? best : INF;
    }

    // 9. Queue 3: 1-tile slit cells (-6) take average of 4 cardinal ray neighbors (0x49155a..0x4915e6)
    for (let i = 0; i < q3X.length; i++) {
      const cx = q3X[i];
      const cy = q3Y[i];
      let sum = 0;
      for (const [dx, dy] of dirs) {
        let rx = cx + dx;
        let ry = cy + dy;
        while (rx >= 0 && rx < MAP_COLS && ry >= 0 && ry < MAP_ROWS && field[ry * MAP_COLS + rx] < 0) {
          rx += dx;
          ry += dy;
        }
        if (rx >= 0 && rx < MAP_COLS && ry >= 0 && ry < MAP_ROWS) {
          sum += field[ry * MAP_COLS + rx];
        } else {
          sum += INF;
        }
      }
      field[cy * MAP_COLS + cx] = Math.trunc(sum / 4);
    }

    // 10. Unreachable interior cells -> INF (0x4915e6..0x491618)
    for (let y = 1; y < MAP_ROWS - 1; y++) {
      for (let x = 1; x < MAP_COLS - 1; x++) {
        const idx = y * MAP_COLS + x;
        if (field[idx] < 0) field[idx] = INF;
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
