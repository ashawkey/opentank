import { TILE_SIZE } from '../../../../data/constants';
import type { GameEngine } from '../../../../engine/gameEngine';
import type { PendingBlastZone, RunState } from '../types';

/**
 * Telegraphed area strikes ("bombard" from the player side, "mortar" from enemies / Act Laws).
 * Unlike engine explosions they hit tanks directly from above: they never chip walls and never hurt
 * the base, so the Warden fortress / Bombard Beacon can fire over the base's own defenses.
 * team > 0: hits enemies; team 0: hits players; team < 0: hits everyone.
 */
export function pushStrike(
  run: RunState,
  opts: { x: number; y: number; radiusPx: number; timerMs: number; team: number; ownerId: number; damage: number; kind?: 'bombard' | 'mortar'; fire?: boolean }
): void {
  run.blasts.push({
    id: run.nextLocalId++,
    x: Math.round(opts.x),
    y: Math.round(opts.y),
    radiusPx: opts.radiusPx,
    timerMs: opts.timerMs,
    maxTimerMs: opts.timerMs,
    level: 1,
    team: opts.team,
    ownerId: opts.ownerId,
    kind: opts.kind ?? 'bombard',
    damage: opts.damage,
    ...(opts.fire ? { fire: true } : {}),
  });
}

export function isStrike(bl: PendingBlastZone): boolean {
  return bl.kind === 'bombard' || bl.kind === 'mortar';
}

/** Applies a strike that just landed */
export function resolveStrike(engine: GameEngine, run: RunState, bl: PendingBlastZone): void {
  void run;
  const dmg = Math.max(1, bl.damage ?? 1);
  for (const t of engine.tanks.slice()) {
    if (t.dead || t.spawnAnimMs > 0) continue;
    if (bl.team > 0 && t.isPlayer) continue;
    if (bl.team === 0 && !t.isPlayer) continue;
    if (t.isPlayer && t.invulnMs > 0) continue;
    if (Math.hypot(t.x + 16 - bl.x, t.y + 16 - bl.y) > bl.radiusPx + 10) continue;
    engine.damageTank(t, dmg, bl.team > 0 ? bl.team : 0, bl.ownerId, true);
  }
  engine.spawnFx('_B_32B', bl.x, bl.y);
  engine.playSfx('ExploseShort1');
  if (bl.fire) {
    const tx = Math.floor(bl.x / TILE_SIZE);
    const ty = Math.floor(bl.y / TILE_SIZE);
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      engine.spawnFire(tx + dx, ty + dy, bl.team, bl.ownerId, 1, 2000);
    }
  }
}
