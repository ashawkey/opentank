import type { GameEngine } from '../../../../engine/gameEngine';
import { blockAt, spawnFireCross } from '../content/bosses/common';
import type { PendingBlastZone, RunState } from '../types';

/**
 * Telegraphed area strikes ("bombard" from the player side, "mortar" from enemies / Act Laws).
 * Unlike engine explosions they hit tanks directly from above: they never chip walls and never hurt
 * the base, so the Warden fortress / Bombard Beacon can fire over the base's own defenses.
 * team > 0: hits enemies; team 0: hits players; team < 0: hits everyone.
 */
export function pushStrike(
  run: RunState,
  opts: { x: number; y: number; radiusPx: number; timerMs: number; team: number; ownerId: number; damage: number; kind?: 'bombard' | 'mortar'; fire?: boolean; trackId?: number; stunMs?: number }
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
    ...(opts.trackId !== undefined ? { trackId: opts.trackId } : {}),
    ...(opts.stunMs ? { stunMs: opts.stunMs } : {}),
  });
}

/** Guided strikes (player Mortar) follow their target tank until they land */
export function trackStrike(engine: GameEngine, bl: PendingBlastZone): void {
  if (bl.trackId === undefined) return;
  const t = engine.tanks.find((x) => x.id === bl.trackId && !x.dead);
  if (!t) {
    delete bl.trackId;
    return;
  }
  bl.x = Math.round(t.x + 16);
  bl.y = Math.round(t.y + 16);
}

export function isStrike(bl: PendingBlastZone): boolean {
  return bl.kind === 'bombard' || bl.kind === 'mortar' || bl.kind === 'volatile';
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
    if (bl.stunMs && !t.isPlayer && !t.dead && !run.bosses.some((bm) => bm.tankId === t.id)) {
      const foes = (run.foes ??= {});
      const f = (foes[String(t.id)] ??= { traits: [] });
      f.stunMs = Math.max(f.stunMs ?? 0, bl.stunMs);
    }
  }
  engine.spawnFx('_B_32B', bl.x, bl.y);
  engine.playSfx('ExploseShort1');
  if (bl.fire) {
    const [tx, ty] = blockAt(bl.x, bl.y);
    spawnFireCross(engine, tx, ty, bl.team, bl.ownerId, 1, 2000);
  }
}
