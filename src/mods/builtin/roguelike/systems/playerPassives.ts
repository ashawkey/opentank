import { DIR_DX, DIR_DY, TILE_SIZE, WeaponType } from '../../../../data/constants';
import type { BulletEntity, TankEntity } from '../../../../engine/entities';
import type { GameEngine } from '../../../../engine/gameEngine';
import { TOP_OFF_IDLE_MS, ammoScavengerKillsPerRound, reloadMsToCooldown } from '../content/weapons';
import { computeEffectiveBuildStats } from '../core/statPipeline';
import { getPlayerBuild, getRelicStacks, hasRelic, maxAmmoFor } from '../state';
import type { PlayerBuildState, RunState } from '../types';
import { pushStrike } from './strikes';

/**
 * Main-cannon magazines and chassis passives.
 *
 * Magazine: `magAmmo` rounds; each shot waits `fireIntervalMs`; the last round starts a `magReloadMs`
 * reload (the engine's fireCooldownMs carries both timers). After TOP_OFF_IDLE_MS without firing a
 * partial magazine tops off one round at a time.
 * Chassis rule here: Warden taunt.
 */

export const QUICK_TOP_OFF_IDLE_MS = 400;
/** Hair Trigger (cursed): % chance an emptied magazine jams (double reload) */
export const HAIR_TRIGGER_JAM_PCT = 25;
/** Reload Shockwave: enemy shells destroyed within this radius */
const RELOAD_SHOCK_PX = 2 * TILE_SIZE + 16;

/** Warden Taunt: enemies within this range hunt the Warden instead of the base */
export const WARDEN_TAUNT_PX = 7 * TILE_SIZE;
/** Prism Striker passive: chance (%) for normal enemy shells to deflect for 0 damage (100% immune) */
export const PRISM_REFRACT_PCT = 100;
/** Bombard Beacon (Boss relic, ex Sentry Turret) */
export const BEACON_MS = 3000;
const BEACON_RANGE_PX = 12 * TILE_SIZE;
const BEACON_DAMAGE = 3;
const STRIKE_WARN_MS = 850;

/** Per-shot flags decided in computeFireStats and consumed by afterBulletSpawn in the same call stack */
const pendingShotFlags = new Map<number, { noIntercept: boolean; guard: number }>();

export function takeShotFlags(tankId: number): { noIntercept: boolean; guard: number } | undefined {
  const f = pendingShotFlags.get(tankId);
  pendingShotFlags.delete(tankId);
  return f;
}

function float(engine: GameEngine, t: TankEntity, en: string, zh: string): void {
  engine.spawnFloatingText(en, t.x - 8, t.y - 12, 'Text2', { kind: 'localized', en, zh });
}

/** Resets magazine / passive state at battle start */
export function resetBattlePassives(engine: GameEngine, run: RunState, b: PlayerBuildState, tank: TankEntity | undefined): void {
  const stats = computeEffectiveBuildStats(run, b, engine, tank, WeaponType.Normal);
  b.magAmmo = stats.magSize;
  b.magReloading = false;
  b.magIdleMs = 0;
  b.magTopOffMs = 0;
  b.chillMs = 0;
  b.turretCdMs = BEACON_MS;
  b.subKillCredit = 0;
  b.relayBeaconUsed = false;
  b.laserChargeMs = 0;
  b.laserCdMs = 0;
}

/** Fire-stats hook for the player main cannon. Returns the engine cooldownDelta, or null to cancel the shot. */
export function computeMainCannonShot(engine: GameEngine, run: RunState, b: PlayerBuildState, tank: TankEntity, ctx: { bulletLife: number }): number | null {
  const stats = computeEffectiveBuildStats(run, b, engine, tank, WeaponType.Normal);
  let noIntercept = false;
  // The engine only fires once fireCooldownMs has drained, so a pending reload is complete by now
  if (b.magReloading && tank.fireCooldownMs <= 0) {
    b.magReloading = false;
    b.magAmmo = stats.magSize;
  }
  if (b.magReloading) return null;
  const size = stats.magSize;
  let ammo = Math.min(size, b.magAmmo ?? size);
  if (ammo <= 0) return null;
  b.magIdleMs = 0;
  b.magTopOffMs = 0;

  // Hot First Round: the first round of a full multi-round magazine (avoids double-dipping with Last-Round on mag===1)
  if (size >= 2 && ammo === size) ctx.bulletLife += getRelicStacks(b, 'first_round');

  const salvo = hasRelic(b, 'salvo_core');
  ammo -= salvo ? 2 : 1;
  if (ammo <= 0) {
    // Last-Round Slug: the magazine's final round hits harder and cannot be intercepted
    if (hasRelic(b, 'last_round')) {
      ctx.bulletLife += 2;
      noIntercept = true;
    }
    b.magAmmo = 0;
    pendingShotFlags.set(tank.id, { noIntercept, guard: 0 });
    // Salvo Core on a 1-round mag pays a reload overhead instead of firing 2 heavy shells for free
    const reloadMs = salvo && size === 1 ? Math.round(stats.magReloadMs * 1.4) : stats.magReloadMs;
    return startMagReload(engine, run, b, tank, reloadMs);
  }
  b.magAmmo = ammo;
  pendingShotFlags.set(tank.id, { noIntercept, guard: 0 });
  return reloadMsToCooldown(stats.fireIntervalMs);
}

/** Begins a magazine reload; returns the engine cooldown units */
function startMagReload(engine: GameEngine, run: RunState, b: PlayerBuildState, tank: TankEntity, reloadMs: number): number {
  b.magReloading = true;
  b.magAmmo = 0;
  let ms = reloadMs;
  if (hasRelic(b, 'cursed_hair_trigger') && engine.rng.random(100) < HAIR_TRIGGER_JAM_PCT) {
    ms *= 2;
    float(engine, tank, 'JAMMED!', '卡壳!');
  }
  if (hasRelic(b, 'reload_shock')) {
    for (const bl of engine.bullets) {
      if (bl.dead || bl.team !== 0) continue;
      if (Math.hypot(bl.x + 8 - (tank.x + 16), bl.y + 8 - (tank.y + 16)) <= RELOAD_SHOCK_PX) engine.killBullet(bl, true);
    }
  }
  void run;
  return reloadMsToCooldown(ms);
}

/** Immediately refills the magazine (Capacitive Breech, Rail Capacitor, Shockwave Amplifier) */
export function refillMagazine(engine: GameEngine, run: RunState, b: PlayerBuildState, tank: TankEntity | undefined): void {
  const stats = computeEffectiveBuildStats(run, b, engine, tank, WeaponType.Normal);
  b.magAmmo = stats.magSize;
  b.magReloading = false;
  if (tank && tank.fireCooldownMs > 0) tank.fireCooldownMs = 0;
}

/** Autoloader: returns one round (finishing a reload with 1 round loaded) */
export function returnOneRound(engine: GameEngine, run: RunState, b: PlayerBuildState, tank: TankEntity): void {
  const stats = computeEffectiveBuildStats(run, b, engine, tank, WeaponType.Normal);
  if (b.magReloading) {
    b.magReloading = false;
    b.magAmmo = 1;
    tank.fireCooldownMs = Math.min(tank.fireCooldownMs, reloadMsToCooldown(stats.fireIntervalMs));
  } else {
    b.magAmmo = Math.min(stats.magSize, (b.magAmmo ?? 0) + 1);
  }
}

/**
 * Ammo Scavenger: every kill banks credit for the current sub-weapon; a round comes back once enough
 * kills are banked (per-weapon cost, see AMMO_SCAVENGER_KILLS). Multikills can bank more than one round.
 */
export function grantSubAmmoOnKill(b: PlayerBuildState, tank: TankEntity): void {
  const stacks = getRelicStacks(b, 'ammo_scavenger');
  if (stacks <= 0) return;
  const need = ammoScavengerKillsPerRound(b.subWeapon, stacks);
  const credit = (b.subKillCredit ?? 0) + 1;
  if (credit < need) {
    b.subKillCredit = credit;
    return;
  }
  const rounds = Math.floor(credit / need);
  b.subKillCredit = credit - rounds * need;
  tank.specialAmmo = Math.min(maxAmmoFor(b.subWeapon, b), tank.specialAmmo + rounds);
  b.specialAmmo = tank.specialAmmo;
}

/** afterBulletSpawn: apply the per-shot flags to the engine's main shell (volley shells copy them) */
export function applyShotFlags(tankId: number, bullet: BulletEntity): void {
  const f = takeShotFlags(tankId);
  if (f?.noIntercept) bullet.noIntercept = true;
}

/** Per-50Hz-tick player passives (called for every live player tank) */
export function updatePlayerPassives(engine: GameEngine, run: RunState, pt: TankEntity, b: PlayerBuildState, dt: number): void {
  const playing = engine.state === 'playing';
  const stats = computeEffectiveBuildStats(run, b, engine, pt, WeaponType.Normal);

  // Magazine reload completes when the engine cooldown has drained
  if (b.magReloading && pt.fireCooldownMs <= 0) {
    b.magReloading = false;
    b.magAmmo = stats.magSize;
  }
  b.magAmmo = Math.min(stats.magSize, b.magAmmo ?? stats.magSize);
  b.magIdleMs = Math.min(10000, (b.magIdleMs ?? 0) + dt);

  // Tactical top-off of a partial magazine
  const idleNeed = hasRelic(b, 'quick_top_off') ? QUICK_TOP_OFF_IDLE_MS : TOP_OFF_IDLE_MS;
  if (!b.magReloading && (b.magAmmo ?? 0) < stats.magSize && b.magIdleMs >= idleNeed) {
    b.magTopOffMs = (b.magTopOffMs ?? 0) + dt * (hasRelic(b, 'quick_top_off') ? 2 : 1);
    const perRound = stats.magReloadMs / Math.max(1, stats.magSize);
    while ((b.magTopOffMs ?? 0) >= perRound && (b.magAmmo ?? 0) < stats.magSize) {
      b.magTopOffMs = (b.magTopOffMs ?? 0) - perRound;
      b.magAmmo = (b.magAmmo ?? 0) + 1;
    }
  }

  if ((b.chillMs ?? 0) > 0) b.chillMs = Math.max(0, (b.chillMs ?? 0) - dt);

  // Bombard Beacon (Boss relic): artillery on the nearest enemy every 3s
  if (hasRelic(b, 'auto_turret') && playing && engine.holdPlayerMs <= 0) {
    b.turretCdMs = (b.turretCdMs ?? BEACON_MS) - dt;
    if (b.turretCdMs <= 0) {
      const target = nearestEnemyTo(engine, pt.x + 16, pt.y + 16, BEACON_RANGE_PX);
      if (target) {
        pushStrike(run, { x: target.x + 16, y: target.y + 16, radiusPx: 22, timerMs: STRIKE_WARN_MS, team: pt.team, ownerId: pt.id, damage: BEACON_DAMAGE });
        b.turretCdMs = BEACON_MS;
      } else {
        b.turretCdMs = 500;
      }
    }
  }
}

/** The live Warden player tank that taunts this enemy (within WARDEN_TAUNT_PX, nearest first), if any */
export function getWardenTaunter(engine: GameEngine, run: RunState, enemy: TankEntity): TankEntity | null {
  let best: TankEntity | null = null;
  let bestD = WARDEN_TAUNT_PX;
  for (const t of engine.tanks) {
    if (!t.isPlayer || t.dead || t.spawnAnimMs > 0) continue;
    if (getPlayerBuild(run, t.playerNum as 1 | 2).chassisId !== 'warden') continue;
    const d = Math.hypot(t.x - enemy.x, t.y - enemy.y);
    if (d <= bestD) {
      bestD = d;
      best = t;
    }
  }
  return best;
}

function nearestEnemyTo(engine: GameEngine, x: number, y: number, range: number): TankEntity | null {
  let best: TankEntity | null = null;
  let bestD = range;
  for (const e of engine.tanks) {
    if (e.isPlayer || e.dead || e.spawnAnimMs > 0) continue;
    const d = Math.hypot(e.x + 16 - x, e.y + 16 - y);
    if (d <= bestD) {
      bestD = d;
      best = e;
    }
  }
  return best;
}

export function buildForTank(run: RunState, t: TankEntity): PlayerBuildState {
  return getPlayerBuild(run, t.playerNum as 1 | 2);
}

/** Muzzle point helper for overlays */
export function muzzlePoint(t: TankEntity): { x: number; y: number } {
  return { x: t.x + 16 + DIR_DX[t.dir] * 18, y: t.y + 16 + DIR_DY[t.dir] * 18 };
}
