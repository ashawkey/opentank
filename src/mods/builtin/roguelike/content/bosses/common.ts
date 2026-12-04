import { DIFFICULTIES, DIR_DX, DIR_DY, Direction, MAP_COLS, MAP_ROWS, TILE_SIZE, WEAPONS, WeaponType } from '../../../../../data/constants';
import { createEnemyTank, TankEntity } from '../../../../../engine/entities';
import type { GameEngine } from '../../../../../engine/gameEngine';
import { isBrick, isWater } from '../../../../../engine/tileMap';
import { BOSS_SUMMON_INTERVAL_MS, dirToward } from '../../systems/aiUtil';
import type { BossRuntimeMeta, RunState } from '../../types';
import type { BossCtx } from './types';

/** Creates a boss tank at playable-ish pixel coords (engine coords) and pushes it into the engine */
export function spawnBossTank(
  engine: GameEngine,
  archId: number,
  tx: number,
  ty: number,
  hp: number,
  special: WeaponType
): TankEntity {
  const tank = createEnemyTank(archId, tx * TILE_SIZE, ty * TILE_SIZE, DIFFICULTIES[engine.difficulty], engine.rng);
  tank.maxArmor = hp;
  tank.armor = hp;
  tank.specialWeapon = special;
  tank.specialAmmo = 999;
  tank.powerLvl = 3;
  tank.isRed = true;
  engine.tanks.push(tank);
  return tank;
}

export function createBossMeta(
  run: RunState,
  tank: TankEntity,
  bossId: string,
  overrides: Partial<BossRuntimeMeta> = {}
): BossRuntimeMeta {
  const meta: BossRuntimeMeta = {
    tankId: tank.id,
    bossId,
    role: 'main',
    maxHp: tank.maxArmor,
    phase: 1,
    skillCdMs: 3200,
    skillIndex: 0,
    moveCdMs: 1000,
    desiredDir: Direction.Down,
    enraged: false,
    summonCdMs: BOSS_SUMMON_INTERVAL_MS,
    ...overrides,
  };
  run.bosses.push(meta);
  return meta;
}

/** Skill cooldown multiplier: enraged x0.65, Protocol 9+ x0.8 */
export function bossCdFactor(run: RunState, bm: BossRuntimeMeta): number {
  return (bm.enraged ? 0.65 : 1) * (run.protocol >= 9 ? 0.8 : 1);
}

/** HP ratio at which single bosses enrage (Protocol 10 enrages earlier) */
export function enrageThreshold(run: RunState): number {
  return run.protocol >= 10 ? 0.65 : 0.5;
}

/** Custom numeric state of a boss meta (created on first use) */
export function bossVars(bm: BossRuntimeMeta): Record<string, number> {
  return (bm.vars ??= {});
}

/**
 * The 2 leading-edge tiles (internal coords) the engine's movement test checks when a hull at its
 * current position steps `4 + depth * 16` px toward `dir` (mirrors canTankOccupy), so depth 0 is the
 * tile line that would stop it next.
 */
export function tilesAhead(tank: TankEntity, dir: Direction, depth: number): [number, number][] {
  const step = 4 + depth * TILE_SIZE;
  const nx = tank.x + DIR_DX[dir] * step;
  const ny = tank.y + DIR_DY[dir] * step;
  const lx = Math.round((nx + DIR_DX[dir] * 8) / TILE_SIZE);
  const ly = Math.round((ny + DIR_DY[dir] * 8) / TILE_SIZE);
  switch (dir) {
    case Direction.Up:
      return [[lx, ly], [lx + 1, ly]];
    case Direction.Right:
      return [[lx + 1, ly], [lx + 1, ly + 1]];
    case Direction.Down:
      return [[lx, ly + 1], [lx + 1, ly + 1]];
    default:
      return [[lx, ly], [lx, ly + 1]];
  }
}

/** Clears brick (full / half / quarter) in the `depth` tile lines ahead of a hull; returns tiles smashed */
export function smashBricksAhead(engine: GameEngine, tank: TankEntity, dir: Direction, depth: number): number {
  let n = 0;
  for (let d = 0; d < depth; d++) {
    for (const [tx, ty] of tilesAhead(tank, dir, d)) {
      if (!isBrick(engine.map.get1(tx, ty))) continue;
      engine.map.set1(tx, ty, -1);
      n++;
    }
  }
  return n;
}

/** Top-left internal tile of the 2x2 (tank-sized) block centered on pixel (x, y), snapped to the nearest tile corner */
export function blockAt(x: number, y: number): [number, number] {
  return [Math.round(x / TILE_SIZE) - 1, Math.round(y / TILE_SIZE) - 1];
}

/** Top-left internal tile of the 2x2 block right behind a hull (opposite its facing) */
export function blockBehind(tank: TankEntity): [number, number] {
  const [bx, by] = blockAt(tank.x + 16, tank.y + 16);
  return [bx - DIR_DX[tank.dir] * 2, by - DIR_DY[tank.dir] * 2];
}

/** Fire on the 2x2 block with top-left internal tile (tx, ty), so trails match the 2-tile-wide hulls */
export function spawnFireBlock(
  engine: GameEngine,
  tx: number,
  ty: number,
  team: number,
  ownerId: number,
  level: number,
  lifeMs?: number
): void {
  for (let dy = 0; dy <= 1; dy++) for (let dx = 0; dx <= 1; dx++) engine.spawnFire(tx + dx, ty + dy, team, ownerId, level, lifeMs);
}

/**
 * Fire on a 2-tile-wide cross: the 2x2 block at (tx, ty) plus one 2x2 block on each side.
 * `withCenter = false` leaves only the 4 arms (a ring around a hull-sized block).
 */
export function spawnFireCross(
  engine: GameEngine,
  tx: number,
  ty: number,
  team: number,
  ownerId: number,
  level: number,
  lifeMs?: number,
  withCenter = true
): void {
  if (withCenter) spawnFireBlock(engine, tx, ty, team, ownerId, level, lifeMs);
  for (let d = 0; d < 4; d++) spawnFireBlock(engine, tx + DIR_DX[d] * 2, ty + DIR_DY[d] * 2, team, ownerId, level, lifeMs);
}

/** Fire on the 4x4 square centered on a hull-sized block (top-left internal tile (tx, ty)) */
export function spawnFireSquare(engine: GameEngine, tx: number, ty: number, team: number, ownerId: number, level: number): void {
  for (let dy = -1; dy <= 2; dy++) for (let dx = -1; dx <= 2; dx++) engine.spawnFire(tx + dx, ty + dy, team, ownerId, level);
}

/** Marks a boss's mines that stealth-faded out (alpha 0) with a small red cross so the field stays readable */
export function markBossMines(ctx: CanvasRenderingContext2D, engine: GameEngine, ownerId: number, ox: number, oy: number, hidden = (_m: GameEngine['mines'][number]) => false): void {
  for (const m of engine.mines) {
    if (m.dead || m.team !== 0 || m.ownerId !== ownerId || m.alpha > 0 || hidden(m)) continue;
    const sx = Math.round(m.x + 8 + ox);
    const sy = Math.round(m.y + 8 + oy);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(sx - 2, sy, 5, 1);
    ctx.fillRect(sx, sy - 2, 1, 5);
  }
}

/** Turns open ground (no wall, no water / ice) at internal tile coords into ice */
export function freezeGround(engine: GameEngine, tx: number, ty: number): boolean {
  if (tx < 1 || ty < 1 || tx > MAP_COLS - 2 || ty > MAP_ROWS - 2) return false;
  if (engine.map.get0(tx, ty) !== -1 || engine.map.get1(tx, ty) >= 24) return false;
  engine.map.set0(tx, ty, engine.rng.random(4));
  return true;
}

/** A mine at internal tile (tx, ty) covers tiles tx..tx+1 / ty..ty+1 (same footprint rule as engine mine laying) */
export function canPlaceMineAt(engine: GameEngine, tx: number, ty: number): boolean {
  if (tx < 2 || ty < 2 || tx > MAP_COLS - 3 || ty > MAP_ROWS - 3) return false;
  for (let dy = 0; dy <= 1; dy++) {
    for (let dx = 0; dx <= 1; dx++) {
      if (engine.map.get1(tx + dx, ty + dy) >= 24 || isWater(engine.map.get0(tx + dx, ty + dy))) return false;
    }
  }
  return !engine.mines.some((m) => !m.dead && m.tileX === tx && m.tileY === ty);
}

/** Pushes a mine at internal tile (tx, ty) (caller checks canPlaceMineAt) */
export function placeMine(engine: GameEngine, run: RunState, tx: number, ty: number, team: number, ownerId: number, level: number): void {
  engine.mines.push({
    id: run.nextLocalId++ + 800000,
    tileX: tx,
    tileY: ty,
    x: tx * TILE_SIZE + 8,
    y: ty * TILE_SIZE + 8,
    team,
    ownerId,
    level,
    life: 3,
    armMs: 400,
    alpha: team === 0 ? 0.9 : 1,
    animPhase: 0,
    dead: false,
  });
}

export function bossFloat(engine: GameEngine, tank: TankEntity, en: string, zh: string, big = true): void {
  engine.spawnFloatingText(en, tank.x - 24, tank.y - 16, big ? 'Text' : 'Text2', { kind: 'localized', en, zh });
}

/**
 * Standard boss steering: re-pick a heading every 0.8-1.5s (or when stuck), 65% toward the target.
 * `hold` keeps the tank still (e.g. while telegraphing).
 */
export function steerBoss(engine: GameEngine, bm: BossRuntimeMeta, tank: TankEntity, target: TankEntity | null, hold = false, chasePct = 65): void {
  bm.moveCdMs -= 40;
  if (bm.moveCdMs <= 0 || tank.speed === 0) {
    bm.moveCdMs = 800 + engine.rng.random(700);
    if (target && engine.rng.random(100) < chasePct) {
      bm.desiredDir = dirToward(tank.x, tank.y, target.x, target.y);
    } else {
      bm.desiredDir = engine.rng.random(4);
    }
  }
  engine.commandTank(tank, hold ? 4 : (bm.desiredDir as Direction));
}

/** Minimum cooldown (ms) between boss regular-cannon shots so bosses don't spam a continuous bullet stream */
export const BOSS_CANNON_COOLDOWN_MS = 900;

/** Fires the boss's regular cannon on a measured cadence when reloaded */
export function bossCannon(engine: GameEngine, tank: TankEntity, pct = 15, cooldownMs = BOSS_CANNON_COOLDOWN_MS): void {
  if (tank.fireCooldownMs <= 0 && engine.rng.random(100) < pct) {
    if (engine.tryFireWeapon(tank, WeaponType.Normal)) {
      tank.fireCooldownMs = Math.max(tank.fireCooldownMs, cooldownMs);
    }
  }
}

/** Speed multiplier for boss skill projectiles so players have room to weave and line up straight shots */
export const BOSS_SHELL_SPEED_SCALE = 0.72;

/** Shell spawned from the boss hull center toward `dir` */
export function bossShell(
  engine: GameEngine,
  tank: TankEntity,
  weapon: WeaponType,
  dir: Direction,
  extra: { powerLvl?: number; life?: number; speed?: number; maxSpeed?: number; lifetimeMs?: number; perpSpread?: number } = {}
): void {
  const spec = WEAPONS[weapon];
  const speed = Math.round((extra.speed ?? spec.initSpeed) * BOSS_SHELL_SPEED_SCALE);
  const maxSpeed = Math.round((extra.maxSpeed ?? Math.max(spec.maxSpeed, extra.speed ?? 0)) * BOSS_SHELL_SPEED_SCALE);
  engine.spawnBullet({
    weapon,
    dir,
    team: 0,
    ownerId: tank.id,
    x: tank.x + 8,
    y: tank.y + 8,
    ...extra,
    speed,
    maxSpeed,
  });
}

/**
 * Default boss airstrike warning: a Lv1 hull from rest covers ~58 px (out of a 42 px zone) in the
 * ~1150 ms left after a 250 ms reaction
 */
export const BOSS_AIRSTRIKE_WARN_MS = 1400;

/**
 * Telegraphed strike at pixel coords (clamped to the playfield). It lands as a direct-hit mortar
 * (players whose hull center is within radius + 10 px), so it hits exactly what the red zone shows;
 * an engine explosion reaches ~30 px past the drawn rim, and also chips walls and hurts the base.
 * `level` >= 2 hits for 2.
 */
export function bossAirstrike(run: RunState, tank: TankEntity, x: number, y: number, radiusPx = 42, timerMs = BOSS_AIRSTRIKE_WARN_MS, level = 2): void {
  run.blasts.push({
    id: run.nextLocalId++,
    x: Math.max(48, Math.min(608, x)),
    y: Math.max(48, Math.min(448, y)),
    radiusPx,
    timerMs,
    maxTimerMs: timerMs,
    level,
    team: 0,
    ownerId: tank.id,
    kind: 'mortar',
    damage: level >= 2 ? 2 : 1,
  });
}

/**
 * Boss strike volley around a target: the first zone sits on the target and the others line up
 * along one random axis, `spacing` px apart, so a perpendicular escape of radius + 10 px always
 * clears every zone (random scatter could box a hull in from several sides).
 */
export function bossStrikeLine(
  engine: GameEngine,
  run: RunState,
  tank: TankEntity,
  target: TankEntity,
  count: number,
  radiusPx = 42,
  timerMs = BOSS_AIRSTRIKE_WARN_MS,
  level = 2
): void {
  const horiz = engine.rng.random(2) === 0;
  const spacing = radiusPx * 2 - 16;
  const cx = target.x + 16;
  const cy = target.y + 16;
  for (let k = 0; k < count; k++) {
    // 0, +1, -1, +2, ... steps along the axis
    const step = k === 0 ? 0 : (k & 1 ? 1 : -1) * ((k + 1) >> 1);
    const off = step * spacing;
    bossAirstrike(run, tank, horiz ? cx + off : cx, horiz ? cy : cy + off, radiusPx, timerMs, level);
  }
}

/**
 * Shield pylons (Omega Core style): concrete tiles at internal coords that player shells damage.
 * While any pylon stands the boss is invulnerable; when all fall, `onAllDown` runs once (phase 1 -> 2).
 */
export function placePylons(engine: GameEngine, coords: readonly (readonly [number, number])[], hp: number): NonNullable<BossRuntimeMeta['generators']> {
  const gens = coords.map(([tx, ty]) => ({ tx, ty, hp, maxHp: hp, alive: true }));
  for (const g of gens) {
    // Clear around the pylon so players can clearly see and shoot it
    engine.map.fillRect1(g.tx - 1, g.ty - 1, 3, 3, -1, false);
    engine.map.set1(g.tx, g.ty, 40, false);
  }
  return gens;
}

/** Player shells that reach a pylon damage it (and are consumed); returns how many pylons still stand */
export function damagePylons(engine: GameEngine, bm: BossRuntimeMeta, label = { en: 'PYLON DOWN!', zh: '能量塔摧毁!' }): number {
  if (!bm.generators) return 0;
  let aliveCount = 0;
  for (const g of bm.generators) {
    if (!g.alive) continue;
    const gx = g.tx * TILE_SIZE + 8;
    const gy = g.ty * TILE_SIZE + 8;
    for (const b of engine.bullets) {
      if (b.dead || b.team <= 0) continue;
      if (Math.hypot(b.x + 8 - gx, b.y + 8 - gy) <= 18) {
        g.hp -= Math.max(1, b.life);
        b.dead = true;
        engine.spawnFx('_B_32A', gx, gy);
        engine.playSfx('HitTank');
        if (g.hp <= 0) {
          g.alive = false;
          engine.map.set1(g.tx, g.ty, -1, false);
          engine.spawnExplosion(gx, gy, 1, 0, 1);
          engine.spawnFloatingText(label.en, gx - 24, gy - 12, 'Text2', { kind: 'localized', ...label });
        }
      }
    }
    if (g.alive) aliveCount++;
  }
  return aliveCount;
}

export function updatePylons(ctx: BossCtx, bm: BossRuntimeMeta, onAllDown: (tank: TankEntity) => void, label = { en: 'PYLON DOWN!', zh: '能量塔摧毁!' }): void {
  const { engine } = ctx;
  if (!bm.generators) return;
  const aliveCount = damagePylons(engine, bm, label);
  const bossTank = engine.tanks.find((t) => t.id === bm.tankId && !t.dead);
  if (!bossTank) return;
  if (aliveCount > 0) {
    bossTank.invulnMs = Math.max(bossTank.invulnMs, 250);
  } else if (bm.phase === 1) {
    bm.phase = 2;
    bossTank.invulnMs = 0;
    onAllDown(bossTank);
  }
}
