import { DIR_DX, DIR_DY, TILE_SIZE, WeaponType } from '../../../../data/constants';
import type { BulletEntity, TankEntity } from '../../../../engine/entities';
import type { GameEngine } from '../../../../engine/gameEngine';
import { TOP_OFF_IDLE_MS, ammoScavengerKillsPerRound, getMainGunProfile, reloadMsToCooldown } from '../content/weapons';
import { SPIN_UP_MAX_PCT, SPIN_UP_PCT_PER_SHOT, computeEffectiveBuildStats } from '../core/statPipeline';
import { getPlayerBuild, getRelicStacks, hasRelic, maxAmmoFor } from '../state';
import type { PlayerBuildState, RunState } from '../types';
import { pushStrike } from './strikes';

/**
 * Main-cannon magazines and the rule-changing chassis passives (balance v2).
 *
 * Magazine: `magAmmo` rounds; each shot waits `fireIntervalMs`; the last round starts a `magReloadMs`
 * reload (the engine's fireCooldownMs carries both timers). After TOP_OFF_IDLE_MS without firing a
 * partial magazine tops off one round at a time. Tempest replaces the magazine with barrel heat.
 * Chassis rules here: Vanguard spin-up, Bastion buffer armor, Tempest heat, Scavenger gilded hull, Warden taunt.
 */

export const QUICK_TOP_OFF_IDLE_MS = 400;
/** Hair Trigger (cursed): % chance an emptied magazine jams (double reload) */
export const HAIR_TRIGGER_JAM_PCT = 25;
/** Reload Shockwave: enemy shells destroyed within this radius */
const RELOAD_SHOCK_PX = 2 * TILE_SIZE + 16;

/** Vanguard Combo Overclock: the spin-up resets after this long without firing (outside a reload) */
export const SPIN_UP_RESET_MS = 1000;
/** Bastion buffered damage delay */
export const BUFFER_DELAY_MS = 3000;
/** Tempest heat */
export const HEAT_MAX = 100;
const HEAT_DRAIN_PER_S = 45;
const HEAT_DRAIN_DELAY_MS = 300;
const HEAT_SPEEDUP = 0.45;
/** Scavenger Gilded Hull: Gold paid instead of Hull, per use within one battle (array length = uses per battle) */
export const GILDED_HULL_COSTS: readonly number[] = [40, 80];
/** Warden Taunt: enemies within this range hunt the Warden instead of the base */
export const WARDEN_TAUNT_PX = 7 * TILE_SIZE;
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
  b.spinUpShots = 0;
  b.spinIdleMs = 0;
  b.pendingDamage = [];
  b.heat = 0;
  b.overheatMs = 0;
  b.chillMs = 0;
  b.gildedUses = 0;
  b.turretCdMs = BEACON_MS;
  b.subKillCredit = 0;
  b.relayBeaconUsed = false;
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
  if (b.chassisId === 'tempest' ? (b.overheatMs ?? 0) > 0 : b.magReloading || Math.min(stats.magSize, b.magAmmo ?? stats.magSize) <= 0) return null;

  // The shot is committed from here on
  // Vanguard Combo Overclock: this shot counts toward the spin-up of the next ones
  if (b.chassisId === 'vanguard') {
    b.spinUpShots = Math.min(Math.ceil(SPIN_UP_MAX_PCT / SPIN_UP_PCT_PER_SHOT), (b.spinUpShots ?? 0) + 1);
    b.spinIdleMs = 0;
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
    // Single-round cannons (Tungsten / Railgun L1-L2) have intervalMs=0; derive a sensible cadence from reloadMs
    const gunProfile = getMainGunProfile(b.mainGun, b.mainLevel);
    const baseIntervalMs = gunProfile.intervalMs > 0 ? stats.fireIntervalMs : Math.max(400, Math.round(stats.magReloadMs * 0.55));
    pendingShotFlags.set(tank.id, { noIntercept, guard: 0 });
    return reloadMsToCooldown(baseIntervalMs * (1 - (HEAT_SPEEDUP * heat) / HEAT_MAX));
  }

  if (b.magReloading) return null;
  const size = stats.magSize;
  let ammo = Math.min(size, b.magAmmo ?? size);
  if (ammo <= 0) return null;
  b.magIdleMs = 0;
  b.magTopOffMs = 0;

  // Hot First Round: the first round of a full magazine
  if (ammo === size) ctx.bulletLife += getRelicStacks(b, 'first_round');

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
  if (!b.magReloading && (b.magAmmo ?? 0) < stats.magSize && b.magIdleMs >= idleNeed && b.chassisId !== 'tempest') {
    b.magTopOffMs = (b.magTopOffMs ?? 0) + dt * (hasRelic(b, 'quick_top_off') ? 2 : 1);
    const perRound = stats.magReloadMs / Math.max(1, stats.magSize);
    while ((b.magTopOffMs ?? 0) >= perRound && (b.magAmmo ?? 0) < stats.magSize) {
      b.magTopOffMs = (b.magTopOffMs ?? 0) - perRound;
      b.magAmmo = (b.magAmmo ?? 0) + 1;
    }
  }

  if ((b.chillMs ?? 0) > 0) b.chillMs = Math.max(0, (b.chillMs ?? 0) - dt);

  // Vanguard spin-up decays after a pause in firing (the reload itself does not count as a pause)
  if (b.chassisId === 'vanguard' && (b.spinUpShots ?? 0) > 0 && !b.magReloading) {
    b.spinIdleMs = (b.spinIdleMs ?? 0) + dt;
    if (b.spinIdleMs >= SPIN_UP_RESET_MS) b.spinUpShots = 0;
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

/** Kill by this player: Bastion buffer cancel */
export function onPlayerKill(engine: GameEngine, run: RunState, b: PlayerBuildState): void {
  void run;
  const pt = tankOf(engine, b);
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
  void run;
  const gildedCost = gildedHullCost(b);
  if (gildedCost !== null && b.gold >= gildedCost) {
    b.gold -= gildedCost;
    b.gildedUses = (b.gildedUses ?? 0) + 1;
    float(engine, pt, `-${gildedCost}G`, `-${gildedCost}G`);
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

/** Scavenger Gilded Hull: Gold price of the next bought-off hit this battle, or null (not Scavenger / no uses left) */
export function gildedHullCost(b: PlayerBuildState): number | null {
  if (b.chassisId !== 'scavenger') return null;
  return GILDED_HULL_COSTS[b.gildedUses ?? 0] ?? null;
}

export function buildForTank(run: RunState, t: TankEntity): PlayerBuildState {
  return getPlayerBuild(run, t.playerNum as 1 | 2);
}

/** Muzzle point helper for overlays */
export function muzzlePoint(t: TankEntity): { x: number; y: number } {
  return { x: t.x + 16 + DIR_DX[t.dir] * 18, y: t.y + 16 + DIR_DY[t.dir] * 18 };
}
