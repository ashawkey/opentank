import { DIR_DX, DIR_DY, Direction, MAP_COLS, MAP_ROWS, TILE_SIZE } from '../../../../data/constants';
import type { TankEntity } from '../../../../engine/entities';
import type { GameEngine } from '../../../../engine/gameEngine';
import { blockAt, spawnFireBlock } from '../content/bosses/common';
import type { RunState, TelegraphLaser } from '../types';
import { isFoeStunned } from './specialWeapons';

/**
 * Unified Laser System for Iron Protocol (shared by veteran snipers, Prism elites, bosses,
 * and extensible to future player laser weapons).
 *
 * Design principles:
 * - True hitscan beams: fire instantaneously along an axis-aligned corridor from origin to endpoint.
 * - Wall-piercing by default (`pierceWalls: true`): passes cleanly through brick, concrete, iron, and
 *   water without destroying map cover; setting `pierceWalls: false` stops the beam at the first solid wall.
 * - Deterministic & team-agnostic: `team === 0` hits players, `team > 0` hits enemies; hits resolve in
 *   deterministic distance order (tie-broken by tank id) so lockstep sync hashes always match.
 * - Fair telegraphs: enemy lasers charge with `queueLaser` (holding their origin & pausing during EMP
 *   freeze, cancelling if the shooter dies or is stunned) before calling `fireLaserBeam`.
 */

/** Duration (ms) of the fired laser beam afterimage FX */
export const LASER_BEAM_FX_MS = 240;
/** Default beam corridor half-width in px (combined with 16px tank half-width = 20px lane tolerance) */
export const DEFAULT_LASER_HALF_WIDTH_PX = 4;
/** Default beam damage when unspecified */
export const DEFAULT_LASER_DAMAGE = 2;
/** Default beam colors by side */
export const ENEMY_LASER_COLOR = '#ff4040';
export const PLAYER_LASER_COLOR = '#38bdf8';

export interface LaserRaySegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  lengthPx: number;
}

export interface LaserFireSpec {
  ownerId: number;
  team: number;
  x: number;
  y: number;
  dir: Direction;
  damage: number;
  pierceWalls?: boolean;
  halfWidthPx?: number;
  maxLengthPx?: number;
  color?: string;
  igniteHits?: boolean;
  /** Extra enemy shield layers stripped on hit before damage is applied */
  extraShieldStrip?: number;
}

/**
 * Computes the world-px ray segment from (startX, startY) along `dir`.
 * Playable world bounds span [TILE_SIZE, (MAP_COLS - 1) * TILE_SIZE] x [TILE_SIZE, (MAP_ROWS - 1) * TILE_SIZE].
 * When `pierceWalls` is false, the ray terminates at the first solid wall tile (`layer1 >= 24`).
 */
export function computeLaserRay(
  engine: GameEngine,
  startX: number,
  startY: number,
  dir: Direction,
  pierceWalls = true,
  maxLengthPx?: number
): LaserRaySegment {
  const dx = DIR_DX[dir];
  const dy = DIR_DY[dir];
  const minX = TILE_SIZE;
  const maxX = (MAP_COLS - 1) * TILE_SIZE;
  const minY = TILE_SIZE;
  const maxY = (MAP_ROWS - 1) * TILE_SIZE;

  let boundDist = 0;
  if (dx > 0) boundDist = Math.max(0, maxX - startX);
  else if (dx < 0) boundDist = Math.max(0, startX - minX);
  else if (dy > 0) boundDist = Math.max(0, maxY - startY);
  else if (dy < 0) boundDist = Math.max(0, startY - minY);

  let lengthPx = maxLengthPx !== undefined ? Math.min(boundDist, Math.max(0, maxLengthPx)) : boundDist;

  if (!pierceWalls && lengthPx > 0) {
    // Step along the ray every half-tile to find the first solid wall face
    const step = 8;
    for (let d = 16; d < lengthPx; d += step) {
      const px = startX + dx * d;
      const py = startY + dy * d;
      const tx = Math.floor(px / TILE_SIZE);
      const ty = Math.floor(py / TILE_SIZE);
      if (tx < 1 || ty < 1 || tx >= MAP_COLS - 1 || ty >= MAP_ROWS - 1) {
        lengthPx = d;
        break;
      }
      if (engine.map.get1(tx, ty) >= 24) {
        lengthPx = d;
        break;
      }
    }
  }

  return {
    x1: startX,
    y1: startY,
    x2: startX + dx * lengthPx,
    y2: startY + dy * lengthPx,
    lengthPx,
  };
}

/**
 * Returns true if any solid wall tile (`layer1 >= 24`) lies strictly between two world-px points
 * along their dominant axis. Useful for AI/bosses deciding to use a wall-piercing laser.
 */
export function hasWallBetween(engine: GameEngine, x1: number, y1: number, x2: number, y2: number): boolean {
  const dist = Math.hypot(x2 - x1, y2 - y1);
  if (dist < TILE_SIZE * 1.5) return false;
  const steps = Math.ceil(dist / 8);
  for (let i = 2; i < steps - 1; i++) {
    const t = i / steps;
    const tx = Math.floor((x1 + (x2 - x1) * t) / TILE_SIZE);
    const ty = Math.floor((y1 + (y2 - y1) * t) / TILE_SIZE);
    if (tx >= 1 && ty >= 1 && tx < MAP_COLS - 1 && ty < MAP_ROWS - 1 && engine.map.get1(tx, ty) >= 24) {
      return true;
    }
  }
  return false;
}

/** Queues a telegraphed laser lock into `run.lasers`. */
export function queueLaser(
  run: RunState,
  spec: Omit<TelegraphLaser, 'maxTimerMs'> & { maxTimerMs?: number }
): void {
  run.lasers.push({
    ...spec,
    team: spec.team ?? 0,
    damage: spec.damage ?? DEFAULT_LASER_DAMAGE,
    pierceWalls: spec.pierceWalls ?? true,
    maxTimerMs: spec.maxTimerMs ?? spec.timerMs,
  });
}

/**
 * Fires an instant hitscan laser beam, damaging every opposing tank intersecting the corridor
 * in deterministic distance order, spawning the beam afterimage FX, and playing SFX.
 * Returns the number of tanks damaged.
 */
export function fireLaserBeam(engine: GameEngine, run: RunState, spec: LaserFireSpec): number {
  const pierceWalls = spec.pierceWalls ?? true;
  const halfWidthPx = spec.halfWidthPx ?? DEFAULT_LASER_HALF_WIDTH_PX;
  const dx = DIR_DX[spec.dir];
  const dy = DIR_DY[spec.dir];
  const ray = computeLaserRay(engine, spec.x, spec.y, spec.dir, pierceWalls, spec.maxLengthPx);
  const hitRadius = 16 + halfWidthPx;

  const hits: { tank: TankEntity; along: number }[] = [];
  for (const t of engine.tanks) {
    if (t.dead || t.spawnAnimMs > 0 || t.id === spec.ownerId) continue;
    if (spec.team > 0 ? t.isPlayer : !t.isPlayer) continue;
    const cx = t.x + 16;
    const cy = t.y + 16;
    const rx = cx - ray.x1;
    const ry = cy - ray.y1;
    const along = rx * dx + ry * dy;
    const perp = Math.abs(rx * dy + ry * dx);
    if (along >= 0 && along <= ray.lengthPx + 12 && perp <= hitRadius) {
      hits.push({ tank: t, along });
    }
  }
  hits.sort((a, b) => (a.along !== b.along ? a.along - b.along : a.tank.id - b.tank.id));

  let damaged = 0;
  for (const { tank } of hits) {
    if (tank.isPlayer && tank.invulnMs > 0) continue;
    if (spec.extraShieldStrip && spec.extraShieldStrip > 0 && spec.team > 0) {
      const sh = run.elites.find((e) => e.tankId === tank.id)?.shield ?? run.bosses.find((b) => b.tankId === tank.id)?.shield;
      if (sh && sh.layers > 0) {
        sh.layers = Math.max(0, sh.layers - spec.extraShieldStrip);
        sh.regenMs = 0;
      }
    }
    engine.damageTank(tank, spec.damage, spec.team, spec.ownerId, true);
    damaged++;
    if (spec.igniteHits) {
      const [bx, by] = blockAt(tank.x + 16, tank.y + 16);
      spawnFireBlock(engine, bx, by, spec.team, spec.ownerId, 0, 5000);
    }
  }

  const color = spec.color ?? (spec.team > 0 ? PLAYER_LASER_COLOR : ENEMY_LASER_COLOR);
  (run.beamFx ??= []).push({
    x1: ray.x1 + dx * 16,
    y1: ray.y1 + dy * 16,
    x2: ray.x2,
    y2: ray.y2,
    dir: spec.dir,
    widthPx: Math.max(6, halfWidthPx * 2),
    color,
    ttlMs: LASER_BEAM_FX_MS,
    maxTtlMs: LASER_BEAM_FX_MS,
    team: spec.team,
  });
  engine.playSfx('S_Armor');
  return damaged;
}

/** Ticks active laser telegraphs and fired beam FX every 50Hz tick. */
export function updateLasers(engine: GameEngine, run: RunState, dt: number): void {
  if (run.beamFx) {
    for (let i = run.beamFx.length - 1; i >= 0; i--) {
      run.beamFx[i].ttlMs -= dt;
      if (run.beamFx[i].ttlMs <= 0) run.beamFx.splice(i, 1);
    }
  }

  for (let i = run.lasers.length - 1; i >= 0; i--) {
    const ls = run.lasers[i];
    const team = ls.team ?? 0;
    const owner = engine.tanks.find((t) => t.id === ls.ownerId && !t.dead);
    if (!owner) {
      run.lasers.splice(i, 1);
      continue;
    }
    if (team === 0 && isFoeStunned(run, owner.id)) {
      run.lasers.splice(i, 1);
      continue;
    }
    if (ls.followOwner !== false) {
      ls.x = owner.x + 16;
      ls.y = owner.y + 16;
    }
    // EMP Freeze pauses enemy laser charging (never fires while frozen)
    if (team === 0 && engine.holdEnemyMs > 0) continue;

    ls.timerMs -= dt;
    if (ls.timerMs <= 0) {
      run.lasers.splice(i, 1);
      fireLaserBeam(engine, run, {
        ownerId: owner.id,
        team,
        x: ls.x,
        y: ls.y,
        dir: ls.dir as Direction,
        damage: ls.damage ?? DEFAULT_LASER_DAMAGE,
        pierceWalls: ls.pierceWalls ?? true,
        halfWidthPx: ls.halfWidthPx,
        maxLengthPx: ls.maxLengthPx,
        color: ls.color,
        igniteHits: ls.igniteHits,
      });
    }
  }
}
