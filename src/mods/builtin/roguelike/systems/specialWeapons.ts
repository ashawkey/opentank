import { DIR_DX, DIR_DY, Direction, MAP_COLS, MAP_ROWS, TILE_SIZE, WeaponType } from '../../../../data/constants';
import type { BulletEntity, TankEntity } from '../../../../engine/entities';
import type { GameEngine, PlayerInputState } from '../../../../engine/gameEngine';
import { isIce } from '../../../../engine/tileMap';
import { FROST_SLOW_MS, FROST_SLOW_PCT, SUB_ARC, SUB_FROST, SUB_LASER, SUB_MORTAR, VIRTUAL_SUB_SPECS, isVirtualSub } from '../content/weapons';
import { computeEffectiveBuildStats, countCursedRelics } from '../core/statPipeline';
import { getPlayerBuild, getRelicStacks, hasRelic, maxAmmoFor } from '../state';
import type { DangerTelegraph, FoeMeta, PlayerBuildState, RunState } from '../types';
import { fireLaserBeam } from './laserSystem';
import { pushStrike } from './strikes';

/**
 * Iron Protocol virtual sub-weapons (Mortar / Arc / Frost) and the matching enemy tank variants.
 * Virtual subs fire through the engine's Explose slot (ammo, cooldown and slots stay vanilla); the
 * spawned carrier shell is then replaced by the virtual effect in afterBulletSpawn.
 * Every unblockable enemy attack is telegraphed (DangerTelegraph, drawn as a red warning) before it lands.
 */

export const ARC_RANGE_PX = 7 * TILE_SIZE;
export const ARC_CHAIN_PX = 5 * TILE_SIZE;
/** Hard cap on total targets struck by a single Arc Gun bolt */
export const MAX_ARC_TARGETS = 3;
/** Mortar: auto-locks the nearest enemy within this radius (any direction); the guided shell tracks it */
export const MORTAR_RANGE_TILES = 9;
const MORTAR_FLIGHT_MS = 500;
/** Lv1 blast radius: catches the target's immediate neighbours (touching hulls, 32px apart) */
export const MORTAR_RADIUS_PX = 26;
/** Lv2+ blast radius: roughly doubles the reach (a tank 3 tiles away is still caught) */
export const MORTAR_LV2_RADIUS_PX = 44;
/** Fallback landing point when nothing is in range */
const MORTAR_BLIND_TILES = 6;
/** Frost shell slow percent of a sub-weapon level (Lv1 50%, Lv2+ 80%), shared with the enemy Frost tank */
export function frostSlowPct(level: number): number {
  return FROST_SLOW_PCT[Math.max(1, Math.min(3, level)) - 1];
}

/** Charge Laser (SUB_LASER) tuning */
export const LASER_BASE_MAX_CHARGE_MS = 2000;
export const LASER_OVERCHARGE_BONUS_MS = 2000;
export const LASER_CHARGE_STEP_MS = 1000;
export const LASER_QUICK_CHARGE_PCT = 50;
export const LASER_SPLIT_OFFSET_PX = 20;

export function getLaserMaxChargeMs(b: PlayerBuildState): number {
  return LASER_BASE_MAX_CHARGE_MS + (hasRelic(b, 'laser_overcharge_cap') ? LASER_OVERCHARGE_BONUS_MS : 0);
}

export function getLaserChargeSpeedMult(b: PlayerBuildState): number {
  return 1 + (getRelicStacks(b, 'laser_quick_charge') * LASER_QUICK_CHARGE_PCT) / 100;
}

/** Fires the player's Charge Laser on release of fireSpecial. Returns total enemies hit by the primary beam. */
export function firePlayerChargeLaser(
  engine: GameEngine,
  run: RunState,
  tank: TankEntity,
  b: PlayerBuildState,
  chargeMs: number
): number {
  const level = Math.max(1, Math.min(3, b.subLevel));
  const chargeBonus = Math.floor(Math.max(0, chargeMs) / LASER_CHARGE_STEP_MS) * 2;
  const revenantBonus = b.chassisId === 'revenant' ? Math.min(3, countCursedRelics(b)) : 0;
  const relicBonus = (hasRelic(b, 'hot_loaded_rounds') ? 1 : 0) + (hasRelic(b, 'laser_focus_lens') ? 1 : 0) + revenantBonus;
  const damage = level + 1 + chargeBonus + relicBonus;
  const halfWidthPx = level >= 3 ? 8 : level >= 2 ? 6 : 4;
  const extraShieldStrip =
    (level >= 3 ? 1 : 0) +
    (hasRelic(b, 'laser_focus_lens') ? 1 : 0) +
    (chargeMs >= LASER_BASE_MAX_CHARGE_MS ? 1 : 0);
  const cx = tank.x + 16;
  const cy = tank.y + 16;

  const hits = fireLaserBeam(engine, run, {
    ownerId: tank.id,
    team: tank.team,
    x: cx,
    y: cy,
    dir: tank.dir,
    damage,
    pierceWalls: true,
    halfWidthPx,
    extraShieldStrip,
  });

  if (hasRelic(b, 'sig_twin_coil')) {
    fireLaserBeam(engine, run, {
      ownerId: tank.id,
      team: tank.team,
      x: cx + DIR_DY[tank.dir] * 10,
      y: cy + DIR_DX[tank.dir] * 10,
      dir: tank.dir,
      damage,
      pierceWalls: true,
      halfWidthPx,
      extraShieldStrip,
    });
  }

  if (hasRelic(b, 'laser_prism_split')) {
    for (const sign of [-1, 1]) {
      fireLaserBeam(engine, run, {
        ownerId: tank.id,
        team: tank.team,
        x: cx + DIR_DY[tank.dir] * sign * LASER_SPLIT_OFFSET_PX,
        y: cy + DIR_DX[tank.dir] * sign * LASER_SPLIT_OFFSET_PX,
        dir: tank.dir,
        damage: 1,
        pierceWalls: true,
        halfWidthPx: 3,
        color: '#c084fc',
      });
    }
  }

  if (hasRelic(b, 'cursed_gold_ammo') && b.gold >= 5) {
    b.gold -= 5;
  } else {
    tank.specialAmmo = Math.max(0, tank.specialAmmo - 1);
    b.specialAmmo = tank.specialAmmo;
  }
  const stats = computeEffectiveBuildStats(run, b, engine, tank, WeaponType.Explose);
  const cdUnits = VIRTUAL_SUB_SPECS[SUB_LASER].cooldownBase * (6 - tank.speedLvl) * stats.fireCooldownMult;
  b.laserCdMs = Math.max(80, Math.round(cdUnits / 1.5));
  return hits;
}

/** 50Hz update for player Charge Laser: hold fireSpecial to charge, release to fire. */
export function updatePlayerChargeLasers(
  engine: GameEngine,
  run: RunState,
  dt: number,
  p1Input: PlayerInputState,
  p2Input: PlayerInputState
): void {
  if (engine.state !== 'playing') return;
  for (const pt of engine.tanks) {
    if (!pt.isPlayer || pt.dead || pt.spawnAnimMs > 0) continue;
    const b = getPlayerBuild(run, pt.playerNum as 1 | 2);
    if ((b.laserCdMs ?? 0) > 0) b.laserCdMs = Math.max(0, (b.laserCdMs ?? 0) - dt);
    if (b.subWeapon !== SUB_LASER) {
      b.laserChargeMs = 0;
      continue;
    }
    if (engine.holdPlayerMs > 0) continue;
    const input = pt.playerNum === 1 ? p1Input : p2Input;
    const canAffordLaser = pt.specialAmmo > 0 || (hasRelic(b, 'cursed_gold_ammo') && b.gold >= 5);
    if (input.fireSpecial) {
      const maxMs = getLaserMaxChargeMs(b);
      const step = dt * getLaserChargeSpeedMult(b);
      if ((b.laserChargeMs ?? 0) > 0) {
        b.laserChargeMs = Math.min(maxMs, (b.laserChargeMs ?? 0) + step);
      } else if (canAffordLaser && (b.laserCdMs ?? 0) <= 0) {
        b.laserChargeMs = Math.min(maxMs, step);
      }
    } else if ((b.laserChargeMs ?? 0) > 0) {
      const charged = b.laserChargeMs ?? 0;
      b.laserChargeMs = 0;
      if (canAffordLaser) firePlayerChargeLaser(engine, run, pt, b, charged);
    }
  }
}

/** Enemy variant attack tuning (telegraph ms, range, damage) */
export const FOE_MORTAR_WARN_MS = 1100;
export const FOE_MORTAR_RANGE_PX = 10 * TILE_SIZE;
export const FOE_ARC_WARN_MS = 650;
export const FOE_ARC_RANGE_PX = 4 * TILE_SIZE;
const FOE_MORTAR_CD_MS = 4200;
const FOE_ARC_CD_MS = 3200;
/** Chilled player (enemy frost shell): duration; the slow itself comes from FROST_SLOW_PCT (core/statPipeline) */
export const PLAYER_CHILL_MS = FROST_SLOW_MS;

export function foeKey(id: number): string {
  return String(id);
}

export function getFoe(run: RunState, id: number): FoeMeta | undefined {
  return run.foes?.[foeKey(id)];
}

export function ensureFoe(run: RunState, id: number): FoeMeta {
  const foes = (run.foes ??= {});
  return (foes[foeKey(id)] ??= { traits: [] });
}

/** True while the enemy's AI is stunned (Arc Lv3, Commander death, bosses' own effects) */
export function isFoeStunned(run: RunState, id: number): boolean {
  return (getFoe(run, id)?.stunMs ?? 0) > 0;
}

export function stunFoe(run: RunState, tank: TankEntity, ms: number): void {
  if (tank.isPlayer) return;
  if (run.bosses.some((bm) => bm.tankId === tank.id)) return; // bosses shrug off stuns
  const f = ensureFoe(run, tank.id);
  f.stunMs = Math.max(f.stunMs ?? 0, ms);
}

export function pushDanger(run: RunState, d: Omit<DangerTelegraph, 'id' | 'maxTimerMs'>): void {
  (run.dangers ??= []).push({ ...d, id: run.nextLocalId++, maxTimerMs: d.timerMs });
}

/** Arc bolt FX lifetime (render only) */
export const ARC_FX_MS = 260;

function pushArcFx(run: RunState, pts: number[], team: number): void {
  (run.arcFx ??= []).push({ pts, ttlMs: ARC_FX_MS, team });
}

function enemiesOf(engine: GameEngine, team: number): TankEntity[] {
  return engine.tanks.filter((t) => !t.dead && t.spawnAnimMs <= 0 && (team > 0 ? !t.isPlayer : t.isPlayer));
}

/** Nearest arc target from (cx, cy) within maxD; `dir` keeps only the forward half-plane. */
function findArcTarget(pool: readonly TankEntity[], hit: ReadonlySet<number>, cx: number, cy: number, maxD: number, dir: Direction | null): TankEntity | null {
  let best: TankEntity | null = null;
  let bestD = maxD;
  for (const e of pool) {
    if (hit.has(e.id)) continue;
    const ex = e.x + 16;
    const ey = e.y + 16;
    if (dir !== null && (ex - cx) * DIR_DX[dir] + (ey - cy) * DIR_DY[dir] < -8) continue;
    const d = Math.hypot(ex - cx, ey - cy);
    if (d <= bestD) {
      bestD = d;
      best = e;
    }
  }
  return best;
}

/**
 * Arc chain: picks ONE random enemy within `range` of (startX, startY), then hops to the nearest
 * unhit targets within `chainRange`, capped at `MAX_ARC_TARGETS` (3) total hits.
 * The first target takes `firstDmg`, every chained target takes `chainDmg`.
 */
function arcChain(
  engine: GameEngine,
  run: RunState,
  ownerTank: TankEntity,
  startX: number,
  startY: number,
  dir: Direction | null,
  range: number,
  chainRange: number,
  hops: number,
  firstDmg: number,
  chainDmg: number,
  stunMs: number,
  extraShieldStrip = false
): number {
  const team = ownerTank.team;
  const pool = enemiesOf(engine, team);
  const hit = new Set<number>();
  const pts = [startX, startY];
  const maxTargets = Math.min(MAX_ARC_TARGETS, Math.max(1, hops));
  let cx = startX;
  let cy = startY;
  for (let i = 0; i < maxTargets; i++) {
    let chosen: TankEntity | null = null;
    if (i === 0) {
      const inRange = pool.filter((e) => Math.hypot(e.x + 16 - cx, e.y + 16 - cy) <= range);
      if (inRange.length > 0) chosen = inRange[engine.rng.random(inRange.length)];
    } else {
      chosen = findArcTarget(pool, hit, cx, cy, chainRange, null);
    }
    if (!chosen) break;
    hit.add(chosen.id);
    cx = chosen.x + 16;
    cy = chosen.y + 16;
    pts.push(cx, cy);
    if (extraShieldStrip && team > 0) {
      const sh = run.elites.find((e) => e.tankId === chosen.id)?.shield ?? run.bosses.find((b) => b.tankId === chosen.id)?.shield;
      if (sh && sh.layers > 0) {
        sh.layers = Math.max(0, sh.layers - 1);
        sh.regenMs = 0;
      }
    }
    if (!(chosen.isPlayer && chosen.invulnMs > 0)) engine.damageTank(chosen, i === 0 ? firstDmg : chainDmg, team, ownerTank.id, true);
    if (stunMs > 0 && !chosen.dead) stunFoe(run, chosen, stunMs);
  }
  if (pts.length > 2) pushArcFx(run, pts, team);
  else pushArcFx(run, [startX, startY, startX + (dir !== null ? DIR_DX[dir] : 0) * 40, startY + (dir !== null ? DIR_DY[dir] : 0) * 40], team);
  engine.playSfx('S_Rapid');
  return hit.size;
}

/** Applies Frost chill to an enemy: one hit slows immediately (no stacking, no freeze).
 *  Bosses cap at the Lv1 slow: a permanently re-applied 80% would freeze the whole fight. */
export function chillFoe(run: RunState, tank: TankEntity, level: number, durationMult = 1): void {
  if (tank.isPlayer) return;
  const f = ensureFoe(run, tank.id);
  const boss = run.bosses.some((bm) => bm.tankId === tank.id);
  f.chill = Math.max(f.chill ?? 0, boss ? FROST_SLOW_PCT[0] : frostSlowPct(level));
  f.chillMs = Math.max(f.chillMs ?? 0, Math.round(FROST_SLOW_MS * durationMult));
}

/** Speed multiplier (x100) of a chilled / stunned foe */
export function foeSpeedPct(run: RunState, id: number): number {
  const f = getFoe(run, id);
  if (!f) return 100;
  if ((f.stunMs ?? 0) > 0) return 0;
  return Math.max(20, 100 - (f.chill ?? 0));
}

/** Turns a 4x4 patch (centered on the tile corner nearest the impact, so it lines up with 2x2 hulls) into ice (layer 0, only on plain ground) */
function freezeGround(engine: GameEngine, cx: number, cy: number): void {
  const tx = Math.round(cx / TILE_SIZE);
  const ty = Math.round(cy / TILE_SIZE);
  for (let dy = -2; dy <= 1; dy++) {
    for (let dx = -2; dx <= 1; dx++) {
      const x = tx + dx;
      const y = ty + dy;
      if (x < 1 || y < 1 || x > MAP_COLS - 2 || y > MAP_ROWS - 2) continue;
      const t0 = engine.map.get0(x, y);
      if (t0 === -1 || isIce(t0)) engine.map.set0(x, y, 0);
    }
  }
}

/** Mortar target: the nearest enemy within range, any direction */
function mortarTarget(engine: GameEngine, tank: TankEntity): TankEntity | null {
  const cx = tank.x + 16;
  const cy = tank.y + 16;
  let best: TankEntity | null = null;
  let bestD = MORTAR_RANGE_TILES * TILE_SIZE;
  for (const e of enemiesOf(engine, tank.team)) {
    const d = Math.hypot(e.x + 16 - cx, e.y + 16 - cy);
    if (d > bestD) continue;
    if (d === bestD && best !== null && e.id > best.id) continue; // stable tie-break by id
    bestD = d;
    best = e;
  }
  return best;
}

/**
 * Throws away the Explose carrier shell of a virtual sub-weapon. killBullet releases its bullet slot;
 * it is relabelled first so the engine does not detonate a real Explose shell at the muzzle.
 */
function discardCarrier(engine: GameEngine, carrier: BulletEntity): void {
  carrier.weapon = WeaponType.Rapid;
  engine.killBullet(carrier, false);
}

/**
 * Player virtual sub-weapon fired: the Explose carrier shell becomes the virtual effect.
 * Returns true when it handled the shot.
 */
export function handlePlayerVirtualSub(engine: GameEngine, run: RunState, tank: TankEntity, b: PlayerBuildState, carrier: BulletEntity): boolean {
  if (!isVirtualSub(b.subWeapon)) return false;
  const level = Math.max(1, Math.min(3, b.subLevel));
  const bonus =
    (hasRelic(b, 'hot_loaded_rounds') ? 1 : 0) +
    (b.chassisId === 'revenant' ? countCursedRelics(b) : 0) +
    (b.chassisId === 'chameleon' ? 1 : 0);
  if (b.subWeapon === SUB_MORTAR) {
    discardCarrier(engine, carrier);
    // One guided shell on the nearest enemy at every level; Lv2 widens the blast instead of splitting it
    const target = mortarTarget(engine, tank);
    // Nothing in range: blind-fire 6 tiles ahead so the shot is never wasted silently
    const x = target ? target.x + 16 : Math.max(24, Math.min(MAP_COLS * TILE_SIZE - 40, tank.x + 16 + DIR_DX[tank.dir] * MORTAR_BLIND_TILES * TILE_SIZE));
    const y = target ? target.y + 16 : Math.max(24, Math.min(MAP_ROWS * TILE_SIZE - 40, tank.y + 16 + DIR_DY[tank.dir] * MORTAR_BLIND_TILES * TILE_SIZE));
    const salvo = 1 + (hasRelic(b, 'mortar_battery') ? 1 : 0) + (hasRelic(b, 'sig_twin_coil') ? 1 : 0);
    const baseRadius = level >= 2 ? MORTAR_LV2_RADIUS_PX : MORTAR_RADIUS_PX;
    const radiusPx = hasRelic(b, 'mortar_concussion') ? Math.round(baseRadius * 1.2) : baseRadius;
    const stunMs = hasRelic(b, 'mortar_concussion') ? 1200 : undefined;
    for (let i = 0; i < salvo; i++) {
      pushStrike(run, {
        x,
        y,
        radiusPx,
        timerMs: MORTAR_FLIGHT_MS + i * 200,
        team: tank.team,
        ownerId: tank.id,
        damage: level + 1 + bonus, // 2 / 3 / 4 by level
        kind: 'bombard',
        fire: level >= 3 || hasRelic(b, 'mortar_phosphorus'),
        trackId: target?.id,
        stunMs,
      });
    }
    engine.playSfx('S_Explose');
    return true;
  }
  if (b.subWeapon === SUB_ARC) {
    discardCarrier(engine, carrier);
    // Superconductor: +1 damage on every hit and +2 tiles chain hop radius (still capped at MAX_ARC_TARGETS = 3)
    const superconductor = hasRelic(b, 'arc_superconductor') ? 1 : 0;
    const capacitor = hasRelic(b, 'arc_capacitor');
    const staticField = hasRelic(b, 'arc_static_field');
    const range = ARC_RANGE_PX + (capacitor ? 3 * TILE_SIZE : 0);
    const chainRange = ARC_CHAIN_PX + (superconductor ? 2 * TILE_SIZE : 0);
    const stunMs = Math.max(level >= 3 ? 500 : 0, staticField ? 800 : 0);
    if (staticField) {
      const px = tank.x + 16;
      const py = tank.y + 16;
      for (const eb of engine.bullets) {
        if (!eb.dead && eb.team === 0 && eb.weapon === WeaponType.Normal && Math.hypot(eb.x + 8 - px, eb.y + 8 - py) <= 3 * TILE_SIZE) {
          eb.dead = true;
          engine.spawnFx('_B_16', eb.x + 8, eb.y + 8);
        }
      }
    }
    const hops = Math.min(MAX_ARC_TARGETS, level + 1);
    const firstDmg = (level >= 3 ? 3 : 2) + bonus + superconductor;
    const chainDmg = 1 + bonus + superconductor;
    const sx = tank.x + 16 + DIR_DX[tank.dir] * 14;
    const sy = tank.y + 16 + DIR_DY[tank.dir] * 14;
    arcChain(engine, run, tank, sx, sy, tank.dir, range, chainRange, hops, firstDmg, chainDmg, stunMs, capacitor);
    if (hasRelic(b, 'sig_twin_coil')) {
      arcChain(engine, run, tank, sx + DIR_DY[tank.dir] * 10, sy + DIR_DX[tank.dir] * 10, tank.dir, range, chainRange, hops, firstDmg, chainDmg, stunMs, capacitor);
    }
    return true;
  }
  if (b.subWeapon === SUB_FROST) {
    // Frost: high-cadence Rapid-like stream; low damage (1 dmg per 2 hits) so every enemy feels the chill
    carrier.weapon = WeaponType.Rapid;
    carrier.life = 1 + bonus;
    if (level >= 2) {
      // Staggered double stream & every 3rd shot free (matching Rapid Lv2)
      const off = (tank.shotCounter & 1) * 8 - 4;
      carrier.x += DIR_DY[tank.dir] * off;
      carrier.y += DIR_DX[tank.dir] * off;
      if (tank.shotCounter % 3 === 0) {
        tank.specialAmmo = Math.min(maxAmmoFor(b.subWeapon, b), tank.specialAmmo + 1);
        b.specialAmmo = tank.specialAmmo;
      }
    }
    tagFrostShell(run, carrier.id, level);
    if (level >= 3) {
      // +2 angled frost bolts per shot (matching Rapid Lv3)
      for (const sp of [-2, 2]) {
        const extra = engine.spawnBullet({
          weapon: WeaponType.Rapid,
          dir: carrier.dir,
          team: carrier.team,
          ownerId: carrier.ownerId,
          x: carrier.x,
          y: carrier.y,
          powerLvl: carrier.powerLvl,
          life: carrier.life,
          speed: carrier.speed,
          accel: carrier.accel,
          maxSpeed: carrier.maxSpeed,
          lifetimeMs: carrier.lifetimeMs,
          perpSpread: sp,
        });
        tagFrostShell(run, extra.id, level);
      }
    }
    return true;
  }
  return false;
}

/** Marks a player shell as a Frost shell of the given level */
export function tagFrostShell(run: RunState, bulletId: number, level: number): void {
  (run.ricochetCounts ??= {})[`frost:${bulletId}`] = level;
}

export function frostShellLevel(run: RunState, bulletId: number): number {
  return run.ricochetCounts?.[`frost:${bulletId}`] ?? 0;
}

/** A shell hit (or was blocked by) a tank: Frost shells chill it, Shield of Moon included */
export function onFrostShellHit(run: RunState, bulletId: number, target: TankEntity, durationMult = 1): void {
  const level = run.ricochetCounts?.[`frost:${bulletId}`];
  if (!level) return;
  chillFoe(run, target, level, durationMult);
}

/** Frost stream deals 1 damage every 2nd hit so even 1-HP enemies survive the first hit and feel the slow */
export function consumeFrostHitDamage(run: RunState, target: TankEntity): boolean {
  if (target.isPlayer) return true;
  const f = ensureFoe(run, target.id);
  f.frostHits = (f.frostHits ?? 0) + 1;
  return (f.frostHits & 1) === 0;
}

/** A Frost shell died: Lv3 or Frost Prism leaves ice */
export function onFrostShellKill(engine: GameEngine, run: RunState, bullet: { id: number; team: number; x: number; y: number }): void {
  const key = `frost:${bullet.id}`;
  const level = run.ricochetCounts?.[key];
  if (!level) return;
  delete run.ricochetCounts[key];
  const prism = bullet.team > 0 && hasRelic(getPlayerBuild(run, bullet.team as 1 | 2), 'frost_prism');
  if (level >= 3 || prism) freezeGround(engine, bullet.x + 8, bullet.y + 8);
}

// ------------------------------------------------------------------ enemy variants

/** Enemy variant tick (25Hz cadence is not needed: runs at 50Hz with ms timers) */
export function updateFoeVariant(engine: GameEngine, run: RunState, tank: TankEntity, f: FoeMeta, dt: number): void {
  if (!f.variant || engine.holdEnemyMs > 0 || (f.stunMs ?? 0) > 0) return;
  f.abilityCdMs = (f.abilityCdMs ?? 1500 + engine.rng.random(1500)) - dt;
  if (f.abilityCdMs > 0) return;
  let target: TankEntity | null = null;
  let bestD = Infinity;
  for (const t of engine.tanks) {
    if (!t.isPlayer || t.dead || t.spawnAnimMs > 0) continue;
    const d = Math.hypot(t.x - tank.x, t.y - tank.y);
    if (d < bestD) {
      bestD = d;
      target = t;
    }
  }
  if (!target) return;
  if (f.variant === 'mortar') {
    if (bestD > FOE_MORTAR_RANGE_PX || bestD < 3 * TILE_SIZE) {
      f.abilityCdMs = 600;
      return;
    }
    // Lobbed shell at the player's current position: telegraphed, flies over walls, cannot be intercepted
    pushDanger(run, { kind: 'mortar', ownerId: tank.id, x: target.x + 16, y: target.y + 16, radiusPx: 26, timerMs: FOE_MORTAR_WARN_MS, damage: 1 });
    f.abilityCdMs = FOE_MORTAR_CD_MS + engine.rng.random(1200);
    engine.playSfx('S_Explose');
  } else if (f.variant === 'arc') {
    if (bestD > FOE_ARC_RANGE_PX) {
      f.abilityCdMs = 300;
      return;
    }
    pushDanger(run, { kind: 'arc', ownerId: tank.id, x: tank.x + 16, y: tank.y + 16, radiusPx: FOE_ARC_RANGE_PX, timerMs: FOE_ARC_WARN_MS, damage: 1 });
    f.abilityCdMs = FOE_ARC_CD_MS + engine.rng.random(800);
  } else {
    // Frost: no special timer (its cannon shells chill, see onEnemyShellHitsPlayer)
    f.abilityCdMs = 99999;
  }
}

/** Ticks enemy danger telegraphs and resolves the ones that land */
export function updateDangers(engine: GameEngine, run: RunState, dt: number): void {
  const list = run.dangers;
  if (!list || list.length === 0) return;
  for (let i = list.length - 1; i >= 0; i--) {
    const d = list[i];
    const owner = engine.tanks.find((t) => t.id === d.ownerId && !t.dead);
    if (d.kind === 'arc' && owner) {
      d.x = owner.x + 16;
      d.y = owner.y + 16;
    }
    d.timerMs -= dt;
    if (d.timerMs > 0) continue;
    list.splice(i, 1);
    if (d.kind === 'mortar') {
      pushStrike(run, { x: d.x, y: d.y, radiusPx: d.radiusPx, timerMs: 1, team: 0, ownerId: d.ownerId, damage: d.damage, kind: 'mortar' });
    } else if (d.kind === 'arc') {
      if (!owner || (getFoe(run, owner.id)?.stunMs ?? 0) > 0) continue;
      for (const t of engine.tanks) {
        if (!t.isPlayer || t.dead || t.spawnAnimMs > 0 || t.invulnMs > 0) continue;
        if (Math.hypot(t.x + 16 - d.x, t.y + 16 - d.y) > d.radiusPx) continue;
        pushArcFx(run, [d.x, d.y, t.x + 16, t.y + 16], 0);
        engine.damageTank(t, d.damage, 0, owner.id, true);
      }
      engine.playSfx('S_Rapid');
    } else if (d.kind === 'phase' && owner) {
      owner.x = d.x - 16;
      owner.y = d.y - 16;
      owner.speed = 0;
      engine.spawnFx('_B_32A', d.x, d.y);
    }
  }
}

/** Enemy frost shell hit a player: the same one-hit 50% slow the player's Frost gun applies (no stacking, no freeze) */
export function chillPlayer(run: RunState, tank: TankEntity): void {
  if (!tank.isPlayer) return;
  const b = getPlayerBuild(run, tank.playerNum as 1 | 2);
  b.chillMs = PLAYER_CHILL_MS;
}

/** Ticks render-only arc FX and per-foe timers */
export function updateFoeTimers(run: RunState, dt: number): void {
  if (run.arcFx) {
    for (let i = run.arcFx.length - 1; i >= 0; i--) {
      run.arcFx[i].ttlMs -= dt;
      if (run.arcFx[i].ttlMs <= 0) run.arcFx.splice(i, 1);
    }
  }
  if (!run.foes) return;
  for (const f of Object.values(run.foes)) {
    if ((f.stunMs ?? 0) > 0) f.stunMs = Math.max(0, (f.stunMs ?? 0) - dt);
    if ((f.chillMs ?? 0) > 0) {
      f.chillMs = Math.max(0, (f.chillMs ?? 0) - dt);
      if (f.chillMs === 0) f.chill = 0;
    }
  }
}
