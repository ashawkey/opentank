import { DIR_DX, DIR_DY, TILE_SIZE, WeaponType } from '../../../../data/constants';
import type { BulletEntity, TankEntity } from '../../../../engine/entities';
import type { GameEngine, PlayerInputState } from '../../../../engine/gameEngine';
import { TOP_OFF_IDLE_MS, reloadMsToCooldown } from '../content/weapons';
import { computeEffectiveBuildStats } from '../core/statPipeline';
import { getPlayerBuild, getRelicStacks, hasRelic } from '../state';
import type { PlayerBuildState, RunState } from '../types';
import { isOnWater } from './specialWeapons';
import { pushStrike } from './strikes';

/**
 * Main-cannon magazines and the rule-changing chassis passives (balance v2).
 *
 * Magazine: `magAmmo` rounds; each shot waits `fireIntervalMs`; the last round starts a `magReloadMs`
 * reload (the engine's fireCooldownMs carries both timers). After TOP_OFF_IDLE_MS without firing a
 * partial magazine tops off one round at a time. Tempest replaces the magazine with barrel heat.
 */

export const QUICK_TOP_OFF_IDLE_MS = 400;
/** Hair Trigger (cursed): % chance an emptied magazine jams (double reload) */
export const HAIR_TRIGGER_JAM_PCT = 25;
/** Reload Shockwave: enemy shells destroyed within this radius */
const RELOAD_SHOCK_PX = 2 * TILE_SIZE + 16;

/** Vanguard Momentum / Frenzy */
export const MOMENTUM_MAX = 6;
export const FRENZY_MS = 6000;
/** Bastion buffered damage delay */
export const BUFFER_DELAY_MS = 3000;
/** Falcon charge */
export const CHARGE_MAX_MS = 1500;
export const CHARGE_TAP_MS = 250;
/** Tempest heat */
export const HEAT_MAX = 100;
const HEAT_DRAIN_PER_S = 45;
const HEAT_DRAIN_DELAY_MS = 300;
const HEAT_SPEEDUP = 0.45;
/** Phantom Skiff dive (max time under, then a forced surface cooldown) */
export const DIVE_MAX_MS = 3000;
export const DIVE_COOLDOWN_MS = 2000;
export const SURFACE_SHOTS = 3;
/** Scavenger: Gold paid instead of a Hull hit */
export const GILDED_HULL_COST = 20;
/** Warden fortress bombardment */
export const WARDEN_BOMBARD_MS = 2500;
export const WARDEN_RANGE_PX = 9 * TILE_SIZE;
export const WARDEN_GUARD_PX = 5 * TILE_SIZE;
const WARDEN_STRIKE_DAMAGE = 2;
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

function tankOf(engine: GameEngine, b: PlayerBuildState): TankEntity | undefined {
  return engine.tanks.find((t) => t.isPlayer && t.playerNum === b.playerNum && !t.dead);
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
  b.momentum = 0;
  b.frenzyMs = 0;
  b.pendingDamage = [];
  b.chargeMs = 0;
  b.chargeHeld = false;
  b.chargeRelease = false;
  b.heat = 0;
  b.overheatMs = 0;
  b.submerged = false;
  b.diveMs = 0;
  b.surfaceShots = 0;
  b.chillMs = 0;
  b.bombardCdMs = WARDEN_BOMBARD_MS;
  b.turretCdMs = BEACON_MS;
  b.outpostX = tank ? tank.x + 16 : undefined;
  b.outpostY = tank ? tank.y + 16 : undefined;
}

/** Fire-stats hook for the player main cannon. Returns the engine cooldownDelta, or null to cancel the shot. */
export function computeMainCannonShot(engine: GameEngine, run: RunState, b: PlayerBuildState, tank: TankEntity, ctx: { bulletLife: number }): number | null {
  if (b.submerged) return null; // Phantom Skiff cannot fire while diving
  if (b.chassisId === 'falcon' && !b.chargeRelease) return null; // Falcon fires on release only
  const stats = computeEffectiveBuildStats(run, b, engine, tank, WeaponType.Normal);
  let noIntercept = false;
  // The engine only fires once fireCooldownMs has drained, so a pending reload is complete by now
  if (b.magReloading && tank.fireCooldownMs <= 0) {
    b.magReloading = false;
    b.magAmmo = stats.magSize;
  }
  if (b.chassisId === 'tempest' ? (b.overheatMs ?? 0) > 0 : b.magReloading || Math.min(stats.magSize, b.magAmmo ?? stats.magSize) <= 0) return null;

  // The shot is committed from here on
  if ((b.surfaceShots ?? 0) > 0) {
    b.surfaceShots = (b.surfaceShots ?? 0) - 1;
    ctx.bulletLife += 1;
  }

  // Falcon charge shot: +1 / +2 / +3 damage; a full charge cannot be intercepted; a tap is weak
  if (b.chassisId === 'falcon') {
    const ms = b.chargeMs ?? 0;
    b.chargeRelease = false;
    b.chargeMs = 0;
    if (ms < CHARGE_TAP_MS) ctx.bulletLife = Math.max(1, ctx.bulletLife - 1);
    else ctx.bulletLife += ms >= CHARGE_MAX_MS ? 3 : ms >= 1000 ? 2 : 1;
    if (ms >= CHARGE_MAX_MS) noIntercept = true;
  }

  // Tempest: barrel heat instead of a magazine
  if (b.chassisId === 'tempest') {
    const heat = b.heat ?? 0;
    const perShot = HEAT_MAX / Math.max(4, stats.magSize * 1.6);
    b.heat = Math.min(HEAT_MAX, heat + perShot);
    b.magIdleMs = 0;
    if (b.heat >= HEAT_MAX) {
      b.overheatMs = stats.magReloadMs;
      float(engine, tank, 'OVERHEAT!', '过热!');
      pendingShotFlags.set(tank.id, { noIntercept, guard: 0 });
      return reloadMsToCooldown(stats.magReloadMs);
    }
    pendingShotFlags.set(tank.id, { noIntercept, guard: 0 });
    return reloadMsToCooldown(stats.fireIntervalMs * (1 - (HEAT_SPEEDUP * heat) / HEAT_MAX));
  }

  if (b.magReloading) return null;
  const size = stats.magSize;
  let ammo = Math.min(size, b.magAmmo ?? size);
  if (ammo <= 0) return null;
  b.magIdleMs = 0;
  b.magTopOffMs = 0;

  // Hot First Round: the first round of a full magazine
  if (ammo === size) ctx.bulletLife += getRelicStacks(b, 'first_round');

  // Vanguard Frenzy: rounds are not consumed
  if ((b.frenzyMs ?? 0) > 0) {
    pendingShotFlags.set(tank.id, { noIntercept, guard: 0 });
    return reloadMsToCooldown(stats.fireIntervalMs);
  }

  ammo -= hasRelic(b, 'salvo_core') ? 2 : 1;
  if (ammo <= 0) {
    // Last-Round Slug: the magazine's final round hits harder and cannot be intercepted
    if (hasRelic(b, 'last_round')) {
      ctx.bulletLife += 2;
      noIntercept = true;
    }
    b.magAmmo = 0;
    pendingShotFlags.set(tank.id, { noIntercept, guard: 0 });
    return startMagReload(engine, run, b, tank, stats.magReloadMs);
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
  if (b.chassisId === 'tempest') {
    b.heat = 0;
    b.overheatMs = 0;
  }
  if (tank && tank.fireCooldownMs > 0) tank.fireCooldownMs = 0;
}

/** Autoloader: returns one round (finishing a reload with 1 round loaded) */
export function returnOneRound(engine: GameEngine, run: RunState, b: PlayerBuildState, tank: TankEntity): void {
  const stats = computeEffectiveBuildStats(run, b, engine, tank, WeaponType.Normal);
  if (b.chassisId === 'tempest') {
    b.heat = Math.max(0, (b.heat ?? 0) - 15);
    return;
  }
  if (b.magReloading) {
    b.magReloading = false;
    b.magAmmo = 1;
    tank.fireCooldownMs = Math.min(tank.fireCooldownMs, reloadMsToCooldown(stats.fireIntervalMs));
  } else {
    b.magAmmo = Math.min(stats.magSize, (b.magAmmo ?? 0) + 1);
  }
}

/** afterBulletSpawn: apply the per-shot flags to the engine's main shell (volley shells copy them) */
export function applyShotFlags(tankId: number, bullet: BulletEntity): void {
  const f = takeShotFlags(tankId);
  if (f?.noIntercept) bullet.noIntercept = true;
}

/** Per-50Hz-tick player passives (called for every live player tank) */
export function updatePlayerPassives(engine: GameEngine, run: RunState, pt: TankEntity, b: PlayerBuildState, dt: number, input: PlayerInputState | undefined): void {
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
  if (!b.magReloading && (b.magAmmo ?? 0) < stats.magSize && b.magIdleMs >= idleNeed && b.chassisId !== 'tempest') {
    b.magTopOffMs = (b.magTopOffMs ?? 0) + dt * (hasRelic(b, 'quick_top_off') ? 2 : 1);
    const perRound = stats.magReloadMs / Math.max(1, stats.magSize);
    while ((b.magTopOffMs ?? 0) >= perRound && (b.magAmmo ?? 0) < stats.magSize) {
      b.magTopOffMs = (b.magTopOffMs ?? 0) - perRound;
      b.magAmmo = (b.magAmmo ?? 0) + 1;
    }
  }

  if ((b.chillMs ?? 0) > 0) b.chillMs = Math.max(0, (b.chillMs ?? 0) - dt);

  // Vanguard Frenzy
  if ((b.frenzyMs ?? 0) > 0) {
    b.frenzyMs = Math.max(0, (b.frenzyMs ?? 0) - dt);
    if (b.frenzyMs === 0) {
      // Forced reload when the Frenzy ends
      b.magAmmo = 0;
      b.magReloading = true;
      pt.fireCooldownMs = Math.max(pt.fireCooldownMs, reloadMsToCooldown(stats.magReloadMs));
      float(engine, pt, 'RELOAD', '换弹');
    }
  }

  // Bastion buffered damage
  if (b.pendingDamage && b.pendingDamage.length > 0) {
    for (let i = b.pendingDamage.length - 1; i >= 0; i--) {
      const p = b.pendingDamage[i];
      p.ms -= dt;
      if (p.ms > 0) continue;
      b.pendingDamage.splice(i, 1);
      if (p.amount > 0) applyBufferedDamage(engine, pt, p.amount);
    }
  }

  // Tempest heat drain / overheat lock
  if (b.chassisId === 'tempest') {
    if ((b.overheatMs ?? 0) > 0) {
      b.overheatMs = Math.max(0, (b.overheatMs ?? 0) - dt);
      if (b.overheatMs === 0) b.heat = 0;
    } else if ((b.magIdleMs ?? 0) >= HEAT_DRAIN_DELAY_MS) {
      b.heat = Math.max(0, (b.heat ?? 0) - (HEAT_DRAIN_PER_S * dt) / 1000);
    }
  }

  // Falcon charge: hold the cannon to charge, release to fire (fires when the cannon is ready)
  if (b.chassisId === 'falcon' && input) {
    const held = input.fireNormal && !input.fireSpecial;
    if (held && !b.chargeRelease) b.chargeMs = Math.min(CHARGE_MAX_MS, (b.chargeMs ?? 0) + dt);
    if (!held && b.chargeHeld) b.chargeRelease = true;
    b.chargeHeld = held;
    if (b.chargeRelease && pt.fireCooldownMs <= 0 && engine.holdPlayerMs <= 0 && playing) {
      if (!engine.tryFireWeapon(pt, WeaponType.Normal)) {
        if (b.magReloading || b.submerged) {
          // keep the charge queued until the cannon is ready
        } else {
          b.chargeRelease = false;
          b.chargeMs = 0;
        }
      }
    }
  }

  // Phantom Skiff dive
  if (b.chassisId === 'amphibian') {
    const onWater = isOnWater(engine, pt);
    const wasUnder = !!b.submerged;
    if ((b.diveMs ?? 0) < 0) b.diveMs = Math.min(0, (b.diveMs ?? 0) + dt);
    if (onWater && (b.diveMs ?? 0) >= 0) {
      b.submerged = true;
      b.diveMs = (b.diveMs ?? 0) + dt;
      if (b.diveMs >= DIVE_MAX_MS) {
        b.submerged = false;
        b.diveMs = -DIVE_COOLDOWN_MS;
      }
    } else {
      b.submerged = false;
      if ((b.diveMs ?? 0) > 0) b.diveMs = 0;
    }
    if (wasUnder && !b.submerged) {
      b.surfaceShots = SURFACE_SHOTS;
      float(engine, pt, 'SURFACE!', '上浮!');
    }
  }

  // Pyromancer Heat Wave: own flames melt enemy shells passing through them
  if (b.chassisId === 'pyromancer' && playing) {
    const own = new Set<number>();
    for (const f of engine.fires) if (!f.dead && f.team === pt.team) own.add(f.tileY * 64 + f.tileX);
    if (own.size > 0) {
      for (const bl of engine.bullets) {
        if (bl.dead || bl.team !== 0) continue;
        const tx = Math.floor((bl.x + 8) / TILE_SIZE);
        const ty = Math.floor((bl.y + 8) / TILE_SIZE);
        if (own.has(ty * 64 + tx)) engine.killBullet(bl, true);
      }
    }
  }

  // Warden fortress bombardment (from the base, or the forward outpost on flagless nodes)
  if (b.chassisId === 'warden' && playing && engine.holdPlayerMs <= 0) {
    b.bombardCdMs = (b.bombardCdMs ?? WARDEN_BOMBARD_MS) - dt;
    if (b.bombardCdMs <= 0) {
      const origin = getWardenOrigin(engine, run, b);
      const target = origin ? nearestEnemyTo(engine, origin.x, origin.y, WARDEN_RANGE_PX) : null;
      if (origin && target) {
        pushStrike(run, { x: target.x + 16, y: target.y + 16, radiusPx: 22, timerMs: STRIKE_WARN_MS, team: pt.team, ownerId: pt.id, damage: WARDEN_STRIKE_DAMAGE });
        b.bombardCdMs = WARDEN_BOMBARD_MS;
      } else {
        b.bombardCdMs = 400;
      }
    }
  }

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

/** Center of the Warden's fortress: the base, or its forward outpost when the node has no base */
export function getWardenOrigin(engine: GameEngine, run: RunState, b: PlayerBuildState): { x: number; y: number } | null {
  if (!run.battleNoFlag && engine.flag.alive) return { x: engine.flag.x + 16, y: engine.flag.y + 16 };
  if (b.outpostX === undefined || b.outpostY === undefined) return null;
  return { x: b.outpostX, y: b.outpostY };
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

/** True while damage bypasses the player pipeline (buffered Bastion damage landing) */
export let applyingBufferedDamage = false;

function applyBufferedDamage(engine: GameEngine, pt: TankEntity, amount: number): void {
  applyingBufferedDamage = true;
  try {
    engine.damageTank(pt, amount, 0, 0, true);
  } finally {
    applyingBufferedDamage = false;
  }
}

/** Kill by this player: Vanguard Momentum, Bastion buffer cancel */
export function onPlayerKill(engine: GameEngine, run: RunState, b: PlayerBuildState): void {
  const pt = tankOf(engine, b);
  if (b.chassisId === 'vanguard' && (b.frenzyMs ?? 0) <= 0) {
    b.momentum = (b.momentum ?? 0) + 1;
    if (b.momentum >= MOMENTUM_MAX) {
      b.momentum = 0;
      b.frenzyMs = FRENZY_MS;
      if (pt) {
        refillMagazine(engine, run, b, pt);
        float(engine, pt, 'FRENZY!', '狂袭!');
      }
    }
  }
  if (b.chassisId === 'bastion' && b.pendingDamage && b.pendingDamage.length > 0) {
    const p = b.pendingDamage.find((x) => x.amount > 0);
    if (p) {
      p.amount -= 1;
      if (pt) float(engine, pt, 'ABSORBED', '抵消');
    }
  }
}

/**
 * Player Hull damage about to land (after shields): chassis rules may redirect it.
 * Returns true when the damage was fully handled (cancelled / deferred).
 */
export function interceptPlayerHullDamage(engine: GameEngine, run: RunState, b: PlayerBuildState, pt: TankEntity, damage: number): { handled: boolean; damage: number } {
  if (b.chassisId === 'warden') {
    const origin = getWardenOrigin(engine, run, b);
    if (origin && Math.hypot(pt.x + 16 - origin.x, pt.y + 16 - origin.y) <= WARDEN_GUARD_PX) damage = Math.min(1, damage);
  }
  if (b.chassisId === 'scavenger' && b.gold >= GILDED_HULL_COST) {
    b.gold -= GILDED_HULL_COST;
    float(engine, pt, `-${GILDED_HULL_COST}G`, `-${GILDED_HULL_COST}G`);
    return { handled: true, damage };
  }
  if (b.chassisId === 'bastion') {
    (b.pendingDamage ??= []).push({ amount: damage, ms: BUFFER_DELAY_MS });
    float(engine, pt, `-${damage} BUFFER`, `缓冲 -${damage}`);
    return { handled: true, damage };
  }
  return { handled: false, damage };
}

/** End of battle: Bastion's buffered damage lands but never destroys the tank */
export function settleBufferedDamage(b: PlayerBuildState): void {
  const total = (b.pendingDamage ?? []).reduce((s, p) => s + Math.max(0, p.amount), 0);
  b.pendingDamage = [];
  if (total > 0) b.hull = Math.max(1, b.hull - total);
}

/** Falcon aim line length for the HUD (render helper) */
export function chargeFraction(b: PlayerBuildState): number {
  return Math.min(1, (b.chargeMs ?? 0) / CHARGE_MAX_MS);
}

export function buildForTank(run: RunState, t: TankEntity): PlayerBuildState {
  return getPlayerBuild(run, t.playerNum as 1 | 2);
}

/** Muzzle point helper for overlays */
export function muzzlePoint(t: TankEntity): { x: number; y: number } {
  return { x: t.x + 16 + DIR_DX[t.dir] * 18, y: t.y + 16 + DIR_DY[t.dir] * 18 };
}
