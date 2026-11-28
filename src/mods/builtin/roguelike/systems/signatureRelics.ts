import { DIR_DX, DIR_DY, Direction, TILE_SIZE, WeaponType } from '../../../../data/constants';
import type { BulletEntity, TankEntity } from '../../../../engine/entities';
import type { GameEngine } from '../../../../engine/gameEngine';
import { blockAt, canPlaceMineAt, placeMine, smashBricksAhead, spawnFireSquare } from '../content/bosses/common';
import { getPlayerBuild, hasRelic } from '../state';
import type { RunState } from '../types';
import { frostShellLevel, tagFrostShell } from './specialWeapons';

/** Queen's Crown: mine ring cadence (50Hz ticks) and offsets (tiles from the hull's center corner) */
export const QUEEN_CROWN_TICKS = 300;
const QUEEN_CROWN_OFFSETS: readonly (readonly [number, number])[] = [[3, 0], [-3, 0], [0, 3], [0, -3]];
/** Queen's Crown stops adding rings while the player already owns this many mines */
const QUEEN_CROWN_MAX_MINES = 16;
/** Omega Reactor fires on every Nth kill of the run */
export const OMEGA_REACTOR_EVERY = 4;
/** Twin Rail Coil: perpendicular offset (px) of the twin sub-weapon shell */
const TWIN_COIL_OFFSET_PX = 10;

/** 50Hz signature-relic passives (Queen's Crown mine rings, Siege Plow brick smashing) */
export function updateSignatureRelics(engine: GameEngine, run: RunState): void {
  if (!run.active || run.phase !== 'in_battle' || engine.state !== 'playing') return;
  for (const pt of engine.tanks) {
    if (!pt.isPlayer || pt.dead || pt.spawnAnimMs > 0) continue;
    const b = getPlayerBuild(run, pt.playerNum as 1 | 2);
    if (hasRelic(b, 'sig_crusher_plow') && pt.moving && smashBricksAhead(engine, pt, pt.dir, 1) > 0) engine.playSfx('HitWall');
    if (hasRelic(b, 'sig_queen_crown') && engine.tickCount % QUEEN_CROWN_TICKS === QUEEN_CROWN_TICKS / 2) {
      if (engine.mines.filter((m) => !m.dead && m.ownerId === pt.id).length >= QUEEN_CROWN_MAX_MINES) continue;
      const cx = Math.round(pt.x / TILE_SIZE);
      const cy = Math.round(pt.y / TILE_SIZE);
      const level = b.subWeapon === WeaponType.Mine ? b.subLevel : 1;
      for (const [dx, dy] of QUEEN_CROWN_OFFSETS) {
        if (canPlaceMineAt(engine, cx + dx, cy + dy)) placeMine(engine, run, cx + dx, cy + dy, pt.team, pt.id, level);
      }
    }
  }
}

/** Twin Rail Coil (sub-weapon twin shell) and Mirror Lens (backward main-cannon shell) */
export function handleSignatureBulletSpawn(engine: GameEngine, run: RunState, tank: TankEntity, bullet: BulletEntity, weapon: WeaponType): void {
  if (!tank.isPlayer) return;
  const b = getPlayerBuild(run, tank.playerNum as 1 | 2);
  const copy = { team: bullet.team, ownerId: bullet.ownerId, powerLvl: bullet.powerLvl, life: bullet.life, speed: bullet.speed, accel: bullet.accel, maxSpeed: bullet.maxSpeed, lifetimeMs: bullet.lifetimeMs };
  // Virtual subs: Mortar / Arc consume their carrier shell (nothing to twin); Frost twins its relabelled shell
  if (weapon !== WeaponType.Normal && hasRelic(b, 'sig_twin_coil') && !bullet.dead) {
    const twin = engine.spawnBullet({
      ...copy,
      weapon: bullet.weapon,
      dir: bullet.dir,
      x: bullet.x + DIR_DY[bullet.dir] * TWIN_COIL_OFFSET_PX,
      y: bullet.y + DIR_DX[bullet.dir] * TWIN_COIL_OFFSET_PX,
      perpSpread: bullet.perpSpread,
    });
    const frost = frostShellLevel(run, bullet.id);
    if (frost > 0) tagFrostShell(run, twin.id, frost);
  }
  if (weapon === WeaponType.Normal && hasRelic(b, 'sig_mirror_lens')) {
    const back = ((tank.dir + 2) & 3) as Direction;
    engine.spawnBullet({ ...copy, life: copy.life + 1, weapon, dir: back, x: tank.x + (DIR_DX[back] + 1) * 8, y: tank.y + (DIR_DY[back] + 1) * 8 });
  }
}

/** Kill triggers: Inferno Core blaze, Omega Reactor nova, Hive Swarm drone strike */
export function handleSignatureKill(engine: GameEngine, run: RunState, tank: TankEntity, attackerTeam: number, attackerId: number): void {
  if (tank.isPlayer || (attackerTeam !== 1 && attackerTeam !== 2)) return;
  const b = getPlayerBuild(run, attackerTeam);
  const cx = tank.x + 16;
  const cy = tank.y + 16;

  if (hasRelic(b, 'sig_inferno_core')) {
    const [tx, ty] = blockAt(cx, cy);
    spawnFireSquare(engine, tx, ty, attackerTeam, attackerId, 1);
  }

  const attacker = engine.tanks.find((t) => t.id === attackerId && !t.dead);
  if (attacker && hasRelic(b, 'sig_omega_reactor') && run.stats.kills % OMEGA_REACTOR_EVERY === 0) {
    for (let d = 0; d < 4; d++) {
      engine.spawnBullet({ weapon: WeaponType.Armor, dir: d as Direction, team: attackerTeam, ownerId: attackerId, x: attacker.x + 8, y: attacker.y + 8, life: 4, speed: 7500 });
    }
    engine.playSfx('S_Armor');
  }

  if (hasRelic(b, 'sig_hive_swarm')) {
    let best: TankEntity | null = null;
    let bestDist = Infinity;
    for (const e of engine.tanks) {
      if (e.isPlayer || e.dead || e.id === tank.id || e.spawnAnimMs > 0) continue;
      const d = Math.hypot(e.x + 16 - cx, e.y + 16 - cy);
      if (d < bestDist) {
        bestDist = d;
        best = e;
      }
    }
    if (best) {
      run.blasts.push({
        id: run.nextLocalId++,
        x: best.x + 16,
        y: best.y + 16,
        radiusPx: 28,
        timerMs: 500,
        maxTimerMs: 500,
        level: 1,
        team: attackerTeam,
        ownerId: attackerId,
        kind: 'airstrike',
      });
    }
  }
}
