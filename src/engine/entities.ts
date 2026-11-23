import {
  AuxItem,
  CookieType,
  DIR_DX,
  DIR_DY,
  Direction,
  ENEMY_ARCHETYPES,
  EXPLOSE_SHAPE_TABLE,
  MAP_COLS,
  MAP_ROWS,
  TILE_SIZE,
  WEAPONS,
  WeaponType,
  getTankAccel,
  getTankMaxSpeed,
} from '../data/constants';
import { TileMap, isSolidWall, isWater, isIce, isBurnedGrass, isConcrete, isFullBrick, isHalfBrick, isQuarterBrick } from './tileMap';
import { DelphiRng } from './rng';

let nextEntityId = 1;
export function allocId(): number {
  return nextEntityId++;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export interface TankEntity {
  id: number;
  isPlayer: boolean;
  playerNum: 0 | 1 | 2; // 0=enemy, 1=P1, 2=P2
  team: number;         // 0=enemy, 1=P1, 2=P2
  archetypeId: number;  // 0..23 for enemies, -1 for players
  spriteCol: number;    // 0..3 players (0/1=P1, 2/3=P2), 4..27 enemies
  isRed: boolean;       // drops cookie on death

  x: number;            // world px (playable 16..624)
  y: number;            // world px (playable 16..464)
  dir: Direction;
  speed: number;        // internal units: px/ms = speed / 10000
  moving: boolean;
  onIce: boolean;
  trackPhase: number;   // accumulates distance for tread animation (0 or 1)

  speedLvl: number;     // player 0..3, enemy -4..+4
  powerLvl: number;     // 0..3
  baseSpeedLvl: number; // enemy baseline speedLvl for non-lethal hit drop (0x4927c5)
  basePowerLvl: number; // enemy baseline powerLvl for non-lethal hit drop (0x492791)
  armor: number;        // current HP
  maxArmor: number;     // 8 for player
  // Exact Tank.exe single special-weapon slot ([+0xdc] specialWeapon 1..5, [+0x11c] specialAmmo)
  specialWeapon: WeaponType;
  specialAmmo: number;
  shotCounter: number;  // [+0xcc] 0..7 staggered muzzle counter
  auxItem: AuxItem;

  activeSlots: number;  // currently used bullet slots
  fireCooldownMs: number; // cooldown units (decremented by 60 per 25Hz control tick down to -180, exact 0x494a10)
  invulnMs: number;
  fireDmgCooldownMs: number;
  exploseDmgCooldownMs: number; // [+0xc0] 250ms explosion-hit cooldown (0x49751c)
  slowed: boolean;      // permanent until Aux / MaxSpeedPower / MaxCaissonArmor cookie or death (0x491b79)
  spawnAnimMs: number;  // >0 while spawning (Tank_Out animation)
  hitFlashMs: number;

  // Enemy AI fields (exact TEnemyTank layout: +0x130, +0x134, +0x138, +0x13c)
  aiSeekFlag: boolean;         // [+0x13c] whether enemy navigates toward Flag via 2x2 distance field
  aiMoveDir: Direction | 4;    // [+0x134] desired move command: 0=Up, 1=Right, 2=Down, 3=Left, 4=Stop
  aiTickCounter: number;       // [+0x138] incremented every 25Hz control tick (0x494d76)
  aiSpecialFirePeriod: number; // [+0x130] special-attack probability denominator (starts 120, burst 4..9 -> 1, calm 3*period)

  dead: boolean;
}

export function createPlayerTank(
  playerNum: 1 | 2,
  x: number,
  y: number,
  stats: {
    speedLvl: number;
    powerLvl: number;
    armor: number;
    specialWeapon: WeaponType;
    specialAmmo: number;
    auxItem: AuxItem;
  }
): TankEntity {
  return {
    id: allocId(),
    isPlayer: true,
    playerNum,
    team: playerNum,
    archetypeId: -1,
    spriteCol: playerNum === 1 ? 0 : 2,
    isRed: false,
    x,
    y,
    dir: Direction.Up,
    speed: 0,
    moving: false,
    onIce: false,
    trackPhase: 0,
    speedLvl: stats.speedLvl,
    powerLvl: stats.powerLvl,
    baseSpeedLvl: 0,
    basePowerLvl: 0,
    armor: stats.armor,
    maxArmor: 8,
    specialWeapon: stats.specialWeapon,
    specialAmmo: stats.specialAmmo,
    shotCounter: 0,
    auxItem: stats.auxItem,
    activeSlots: 0,
    fireCooldownMs: 0,
    invulnMs: 5000, // Exact 0x4948e3: 5000ms player spawn invulnerability
    fireDmgCooldownMs: 0,
    exploseDmgCooldownMs: 0,
    slowed: false,
    spawnAnimMs: 900,
    hitFlashMs: 0,
    aiSeekFlag: false,
    aiMoveDir: Direction.Up,
    aiTickCounter: 0,
    aiSpecialFirePeriod: 120,
    dead: false,
  };
}

export function createEnemyTank(
  archetypeId: number,
  x: number,
  y: number,
  diff: { seekFlagPct: number; enemyAmmoPct: number; enemyPowerBonus: number; enemySpeedBonus: number; aiDecisionPeriod: number },
  rng: DelphiRng
): TankEntity {
  const arch = ENEMY_ARCHETYPES[archetypeId];
  const speedLvl = Math.max(-4, Math.min(4, arch.speedLvl + diff.enemySpeedBonus));
  const powerLvl = Math.max(0, Math.min(3, arch.powerLvl + diff.enemyPowerBonus));
  let specialAmmo = 0;
  if (arch.weapon !== WeaponType.Normal) {
    // Exact 0x499f74..0x499ffa: Round(ammoBase * enemyAmmoPct / 100), then * 2 for Red enemies
    const baseAmmo = WEAPONS[arch.weapon].ammoBase;
    const scaled = Math.round((baseAmmo * diff.enemyAmmoPct) / 100);
    specialAmmo = arch.isRed ? scaled * 2 : scaled;
  }

  // Exact 0x499fff..0x49a082: Mine enemies scale seekFlagPct by 1/3, Fire enemies by 2/3, uses <= (setle)
  let effectiveSeekPct = diff.seekFlagPct;
  if (arch.weapon === WeaponType.Mine) {
    effectiveSeekPct = Math.trunc(effectiveSeekPct / 3);
  } else if (arch.weapon === WeaponType.Fire) {
    effectiveSeekPct = Math.trunc((effectiveSeekPct * 2) / 3);
  }

  // Exact TEnemyTank.Create (0x494b4f..0x494b69): aiMoveDir = Random(4) + 1 (1..4: Right/Down/Left/Stop), aiSpecialFirePeriod = 120 (0x78)
  const initialMoveDir = (rng.random(4) + 1) as Direction | 4;

  return {
    id: allocId(),
    isPlayer: false,
    playerNum: 0,
    team: 0,
    archetypeId,
    spriteCol: arch.spriteCol,
    isRed: arch.isRed,
    x,
    y,
    dir: Direction.Down,
    speed: 0,
    moving: false,
    onIce: false,
    trackPhase: 0,
    speedLvl,
    powerLvl,
    baseSpeedLvl: speedLvl,
    basePowerLvl: powerLvl,
    armor: arch.armor,
    maxArmor: arch.armor,
    specialWeapon: arch.weapon,
    specialAmmo,
    shotCounter: 0,
    auxItem: arch.auxItem,
    activeSlots: 0,
    fireCooldownMs: 0,
    invulnMs: 750, // Exact 0x494b6a: 750ms enemy spawn invulnerability
    fireDmgCooldownMs: 0,
    exploseDmgCooldownMs: 0,
    slowed: false,
    spawnAnimMs: 1000,
    hitFlashMs: 0,
    aiSeekFlag: rng.random(100) <= effectiveSeekPct,
    aiMoveDir: initialMoveDir,
    aiTickCounter: 0,
    aiSpecialFirePeriod: 120,
    dead: false,
  };
}

export function getTankHitbox(t: TankEntity): Rect {
  if (t.invulnMs > 0) {
    return { x: t.x - 6, y: t.y - 6, w: 44, h: 44 };
  }
  return { x: t.x + 3, y: t.y + 3, w: 26, h: 26 };
}

export function getTankBodyRect(t: TankEntity): Rect {
  return { x: t.x + 2, y: t.y + 2, w: 28, h: 28 };
}

/** Exact Shield of Moon frontal 48x16 rect from sub_00493660 */
export function getShieldRect(t: TankEntity): Rect | null {
  if (t.auxItem !== AuxItem.ShieldOfMoon || t.spawnAnimMs > 0 || t.dead) return null;
  switch (t.dir) {
    case Direction.Up:
      return { x: t.x - 8, y: t.y - 8, w: 48, h: 16 };
    case Direction.Down:
      return { x: t.x - 8, y: t.y + 24, w: 48, h: 16 };
    case Direction.Left:
      return { x: t.x - 8, y: t.y - 8, w: 16, h: 48 };
    case Direction.Right:
      return { x: t.x + 24, y: t.y - 8, w: 16, h: 48 };
  }
}

export function getTankMaxSlots(t: TankEntity): number {
  return 24 + t.powerLvl * 8;
}

export function checkTankOnIce(t: TankEntity, map: TileMap): boolean {
  if (t.auxItem === AuxItem.AntiSkid) return false;
  const tx = Math.floor((t.x + 8) / TILE_SIZE);
  const ty = Math.floor((t.y + 8) / TILE_SIZE);
  let count = 0;
  for (let dy = 0; dy <= 1; dy++) {
    for (let dx = 0; dx <= 1; dx++) {
      if (isIce(map.get0(tx + dx, ty + dy))) count++;
    }
  }
  return count >= 2;
}

export function canTankOccupy(
  t: TankEntity,
  nx: number,
  ny: number,
  map: TileMap,
  otherTanks: TankEntity[],
  flagAlive: boolean,
  flagRect: Rect
): boolean {
  // Check map bounds & tile passability across covered 16x16 tiles
  const left = Math.floor((nx + 1) / TILE_SIZE);
  const right = Math.floor((nx + 30) / TILE_SIZE);
  const top = Math.floor((ny + 1) / TILE_SIZE);
  const bottom = Math.floor((ny + 30) / TILE_SIZE);

  for (let ty = top; ty <= bottom; ty++) {
    for (let tx = left; tx <= right; tx++) {
      const t1 = map.get1(tx, ty);
      if (isSolidWall(t1)) return false;
      const t0 = map.get0(tx, ty);
      if (isWater(t0) && t.auxItem !== AuxItem.AmphiTank) return false;
    }
  }

  const box: Rect = { x: nx + 2, y: ny + 2, w: 28, h: 28 };
  if (flagAlive && rectsOverlap(box, flagRect)) return false;

  for (const o of otherTanks) {
    if (o.id === t.id || o.dead || o.spawnAnimMs > 0) continue;
    if (rectsOverlap(box, getTankBodyRect(o))) {
      // Allow moving away if already overlapping
      const curOverlap = rectsOverlap(getTankBodyRect(t), getTankBodyRect(o));
      if (!curOverlap) return false;
      const curDist = Math.hypot(t.x - o.x, t.y - o.y);
      const newDist = Math.hypot(nx - o.x, ny - o.y);
      if (newDist <= curDist) return false;
    }
  }
  return true;
}

export interface BulletEntity {
  id: number;
  weapon: WeaponType;
  dir: Direction;
  team: number;      // 0=enemy, 1=P1, 2=P2
  ownerId: number;
  powerLvl: number;
  life: number;
  speed: number;     // px/ms = speed / 30000
  accel: number;     // per second
  maxSpeed: number;
  lifetimeMs: number;
  slotCost: number;
  x: number;         // top-left of 16x16 bullet sprite
  y: number;
  perpSpread: number; // Rapid LV2/LV3 angular spread factor (perpVel = speed * perpSpread / 35, exact 0x493462/0x493d90)
  animFrame: number;
  dead: boolean;
}

export interface ExplosionEntity {
  id: number;
  cx: number;         // center world px
  cy: number;
  team: number;
  ownerId: number;
  level: number;      // 0..3
  power: number;      // 250 + level * 25
  falloff: number;    // 60 - level * 5
  // 16x16 sub-cell intensity (0..power), 8x8 tile summed intensity, & 8x8 tile visual shapes (-1..8)
  grid: Int16Array;      // 16*16
  tileGrid: Int16Array;  // 8*8 (sum of 4 sub-cells)
  shapes: Int8Array;     // 8*8
  originTileX: number;
  originTileY: number;
  ageMs: number;
  durationMs: number;    // exact 300ms (0x12c in 0x496ea0)
  wallsDamaged: boolean; // applied once at ageMs >= 150ms (0x49702f)
  dead: boolean;
}

/** Populate the 4 half-tile wall bits for tile (tx, ty) in 16x16 sub-cell bitmap (0x4968c0) */
function fillSubCellWallBits(wallBits: Uint8Array, txOff: number, tyOff: number, tile: number): void {
  if (tile < 24) return;
  const sx = txOff * 2;
  const sy = tyOff * 2;
  const set = (dx: number, dy: number) => {
    wallBits[(sy + dy) * 16 + (sx + dx)] = 1;
  };
  if (isFullBrick(tile) || tile >= 40) {
    set(0, 0); set(1, 0); set(0, 1); set(1, 1);
  } else if (tile === 28 || tile === 29) {
    // Top half
    set(0, 0); set(1, 0);
  } else if (tile === 30 || tile === 31) {
    // Right half
    set(1, 0); set(1, 1);
  } else if (tile === 32 || tile === 33) {
    // Bottom half
    set(0, 1); set(1, 1);
  } else if (tile === 34 || tile === 35) {
    // Left half
    set(0, 0); set(0, 1);
  } else if (tile === 36) {
    set(0, 0); // TL quarter
  } else if (tile === 37) {
    set(1, 0); // TR quarter
  } else if (tile === 38) {
    set(1, 1); // BR quarter
  } else if (tile === 39) {
    set(0, 1); // BL quarter
  }
}

/** Exact 16x16 binary DDA raycasted wall-occluded explosion from 0x4967cc..0x496ea0 */
export function createExplosion(
  cx: number,
  cy: number,
  team: number,
  ownerId: number,
  level: number,
  map: TileMap
): ExplosionEntity {
  const lvl = Math.max(0, Math.min(3, level));
  const power = 250 + lvl * 25;
  const falloff = 60 - lvl * 5;
  const grid = new Int16Array(16 * 16);
  const tileGrid = new Int16Array(8 * 8);
  const shapes = new Int8Array(8 * 8).fill(-1);

  const centerTileX = Math.floor(cx / TILE_SIZE);
  const centerTileY = Math.floor(cy / TILE_SIZE);
  const originTileX = centerTileX - 4;
  const originTileY = centerTileY - 4;

  // Build 16x16 binary half-tile wall bitmap
  const wallBits = new Uint8Array(16 * 16);
  for (let tyOff = 0; tyOff < 8; tyOff++) {
    for (let txOff = 0; txOff < 8; txOff++) {
      const wall = map.get1(originTileX + txOff, originTileY + tyOff);
      fillSubCellWallBits(wallBits, txOff, tyOff, wall);
    }
  }

  // Exact center (7.5, 7.5) in 16x16 half-tile coordinates (0x496b50)
  const cSubX = 7.5;
  const cSubY = 7.5;

  for (let sy = 0; sy < 16; sy++) {
    for (let sx = 0; sx < 16; sx++) {
      const dx = sx + 0.5 - cSubX;
      const dy = sy + 0.5 - cSubY;
      const dist = Math.hypot(dx, dy);
      const raw = Math.trunc(power - falloff * dist);
      if (raw <= 0) continue;

      // Exact DDA line-of-sight occlusion: ANY solid wall strictly between center and (sx, sy) completely blocks blast
      let blocked = false;
      const steps = Math.max(Math.abs(dx), Math.abs(dy)) * 2;
      if (steps > 0) {
        const stepCount = Math.ceil(steps);
        for (let s = 1; s < stepCount; s++) {
          const ix = Math.floor(cSubX + (dx * s) / stepCount);
          const iy = Math.floor(cSubY + (dy * s) / stepCount);
          if (ix === sx && iy === sy) continue;
          if (ix < 0 || ix >= 16 || iy < 0 || iy >= 16) {
            blocked = true;
            break;
          }
          if (wallBits[iy * 16 + ix] === 1) {
            blocked = true;
            break;
          }
        }
      }

      if (!blocked) {
        grid[sy * 16 + sx] = raw;
      }
    }
  }

  // Compute 8x8 tile summed intensity & visual shapes (wall destruction runs at 150ms in 0x497000)
  for (let tyOff = 0; tyOff < 8; tyOff++) {
    for (let txOff = 0; txOff < 8; txOff++) {
      const s00 = grid[(tyOff * 2) * 16 + (txOff * 2)];
      const s10 = grid[(tyOff * 2) * 16 + (txOff * 2 + 1)];
      const s01 = grid[(tyOff * 2 + 1) * 16 + (txOff * 2)];
      const s11 = grid[(tyOff * 2 + 1) * 16 + (txOff * 2 + 1)];
      tileGrid[tyOff * 8 + txOff] = s00 + s10 + s01 + s11;

      const mask =
        (s00 > 0 ? 1 : 0) |
        (s10 > 0 ? 2 : 0) |
        (s01 > 0 ? 4 : 0) |
        (s11 > 0 ? 8 : 0);
      shapes[tyOff * 8 + txOff] = EXPLOSE_SHAPE_TABLE[mask];
    }
  }

  return {
    id: allocId(),
    cx,
    cy,
    team,
    ownerId,
    level: lvl,
    power,
    falloff,
    grid,
    tileGrid,
    shapes,
    originTileX,
    originTileY,
    ageMs: 0,
    durationMs: 300, // Exact 0x12c (300ms)
    wallsDamaged: false,
    dead: false,
  };
}

/** Exact explosion wall chipping from 0x497000..0x4971ff (triggered once at 150ms) */
export function applyExplosionWallDamage(exp: ExplosionEntity, map: TileMap, rng: DelphiRng): void {
  if (exp.wallsDamaged) return;
  exp.wallsDamaged = true;

  for (let tyOff = 0; tyOff < 8; tyOff++) {
    for (let txOff = 0; txOff < 8; txOff++) {
      const tx = exp.originTileX + txOff;
      const ty = exp.originTileY + tyOff;
      if (tx <= 0 || tx >= MAP_COLS - 1 || ty <= 0 || ty >= MAP_ROWS - 1) continue;

      const tileI = exp.tileGrid[tyOff * 8 + txOff];
      if (tileI * exp.power < 25000) continue; // 0x61a8 threshold

      const wall = map.get1(tx, ty);
      if (isBurnedGrass(wall)) {
        // Burned grass (12..15) cleared; live grass (8..11) untouched!
        map.set1(tx, ty, -1);
      } else if (isFullBrick(wall)) {
        // Full brick (24..27) chipped into directional half-brick away from blast center
        const dx = txOff - 3.5;
        const dy = tyOff - 3.5;
        let nextTile: number;
        if (Math.abs(dy) >= Math.abs(dx)) {
          nextTile = dy < 0 ? 28 + rng.random(2) : 32 + rng.random(2);
        } else {
          nextTile = dx > 0 ? 30 + rng.random(2) : 34 + rng.random(2);
        }
        map.set1(tx, ty, nextTile);
      } else if (isHalfBrick(wall) || isQuarterBrick(wall)) {
        // Half / Quarter brick (28..39) -> destroyed
        map.set1(tx, ty, -1);
      } else if (isConcrete(wall)) {
        // Concrete (40..51) takes 1 damage tier (+4); final tier (52..55) destroyed
        if (wall >= 52) {
          map.set1(tx, ty, -1);
        } else {
          map.set1(tx, ty, wall + 4);
        }
      }
      // Iron (56..59) and Crystal (60..63) are NEVER destroyed by explosions!
    }
  }
}

export function getExplosionIntensityAt(exp: ExplosionEntity, wx: number, wy: number): number {
  const sx = Math.floor((wx - exp.originTileX * TILE_SIZE) / 8);
  const sy = Math.floor((wy - exp.originTileY * TILE_SIZE) / 8);
  if (sx < 0 || sx >= 16 || sy < 0 || sy >= 16) return 0;
  return exp.grid[sy * 16 + sx];
}

export function getExplosionTileIntensity(exp: ExplosionEntity, tx: number, ty: number): number {
  const ox = tx - exp.originTileX;
  const oy = ty - exp.originTileY;
  if (ox < 0 || ox >= 8 || oy < 0 || oy >= 8) return 0;
  return exp.tileGrid[oy * 8 + ox];
}

export interface FireEntity {
  id: number;
  tileX: number;
  tileY: number;
  team: number;     // <0 = Red (hurts all), 0 = Orange (hurts players), >0 = Yellow (hurts enemies)
  ownerId: number;
  level: number;    // 0..3
  lifeMs: number;
  spreadCooldownMs: number;
  igniteTimerMs: number; // 500..1000ms before igniting orthogonal grass & melting own ice (0x497636)
  igniteDone: boolean;
  activeDelayMs: number; // 100ms warmup before damaging tanks (0x497660)
  animPhase: number;
  dead: boolean;
}

export interface MineEntity {
  id: number;
  tileX: number;
  tileY: number;
  x: number;
  y: number;
  team: number;
  ownerId: number;
  level: number;      // 0..3
  life: number;       // 3
  armMs: number;      // 300ms arming delay (AnimPos==3 at 0.01/ms)
  alpha: number;      // 0..1 (stealth visibility)
  animPhase: number;
  dead: boolean;
}

export interface FlyingTankEntity {
  id: number;
  tank: TankEntity;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  angleDeg: number;
  spinDegPerSec: number;
  mineLevel: number;
  attackerTeam: number;
  attackerId: number;
  dead: boolean;
}

export interface CookieEntity {
  id: number;
  cookieType: CookieType;
  startX: number;     // enemy death / wall position
  startY: number;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  ageMs: number;      // 0..250ms swift flight -> 250..1500ms blink -> >=1500ms collectible!
  flightMs: number;   // 250ms exact (0x495620)
  graceMs: number;    // 1500ms exact before Collisioned=true (0x495588)
  collectible: boolean;
  lifeMs: number;     // active lifetime after becoming collectible (30000ms normal, 60000ms treasure, 5000ms drop)
  alpha: number;
  dead: boolean;
}

export interface FxSpriteEntity {
  id: number;
  spriteName: '_B_16' | '_B_32A' | '_B_32B' | '_B_48';
  x: number;
  y: number;
  ageMs: number;
  durationMs: number;
  frames: number;
  dead: boolean;
}

export interface FloatingTextEntity {
  id: number;
  text: string;
  x: number;
  y: number;
  vy: number;
  font: 'Text' | 'Text2' | 'Text3';
  ageMs: number;
  durationMs: number;
  dead: boolean;
}

export interface FlagEntity {
  x: number;
  y: number;
  alive: boolean;
  invulnMs: number;      // starts at 20000ms per stage (0x49835f), +10000ms on FlagGuard (0x494427)
  guardTimerMs: number;  // max remaining ring guard timer (for renderer visual)
  savedRing: Int16Array; // 16 original tiles in 4x4 ring around (19..22, 28..31)
  ringTimers: Int32Array;// 16 per-cell guard timers (ms)
  animPhase: number;
}
