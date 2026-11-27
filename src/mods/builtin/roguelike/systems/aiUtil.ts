import { Direction } from '../../../../data/constants';
import type { TankEntity } from '../../../../engine/entities';
import type { GameEngine } from '../../../../engine/gameEngine';

/** Bosses summon escorts on this cadence */
export const BOSS_SUMMON_INTERVAL_MS = 20000;

/** Cardinal direction along the dominant axis from one point to another */
export function dirToward(fromX: number, fromY: number, toX: number, toY: number): Direction {
  const dx = toX - fromX;
  const dy = toY - fromY;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? Direction.Right : Direction.Left;
  }
  return dy >= 0 ? Direction.Down : Direction.Up;
}

/** Nearest live, spawned player tank (null when none) */
export function getNearestPlayer(engine: GameEngine, x: number, y: number): TankEntity | null {
  let best: TankEntity | null = null;
  let bestDist = Infinity;
  for (const t of engine.tanks) {
    if (!t.isPlayer || t.dead || t.spawnAnimMs > 0) continue;
    const d = Math.hypot(t.x - x, t.y - y);
    if (d < bestDist) {
      bestDist = d;
      best = t;
    }
  }
  return best;
}
