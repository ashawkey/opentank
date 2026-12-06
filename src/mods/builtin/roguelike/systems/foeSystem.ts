import { DIFFICULTIES, DIR_DX, DIR_DY, Direction, TILE_SIZE, WeaponType } from '../../../../data/constants';
import { createEnemyTank, TankEntity } from '../../../../engine/entities';
import type { GameEngine } from '../../../../engine/gameEngine';
import { hasActLaw } from '../content/actLaws';
import { ELITE_AFFIXES, ELITE_AFFIX_LIST } from '../content/affixes';
import { FOE_VARIANTS, FOE_VARIANT_LIST, VETERAN_TRAITS, VETERAN_TRAIT_LIST, variantChance, veteranChances } from '../content/veterans';
import type { EliteAffixId, EliteRuntimeMeta, RunState, VeteranTraitId } from '../types';
import { blockBehind, bossShell, canPlaceMineAt, freezeGround, placeMine, spawnFireBlock } from '../content/bosses/common';
import { dirToward, getNearestPlayer } from './aiUtil';
import { chillPlayer, ensureFoe, getFoe, isFoeStunned, pushDanger, stunFoe, updateDangers, updateFoeTimers, updateFoeVariant } from './specialWeapons';
import { queueLaser } from './laserSystem';

/**
 * Enemy escalation (balance v2): every Act brings new rules instead of only more HP.
 * - Act-tiered AI cadence and cannon cooldown (computeEnemyAiParams / computeFireStats)
 * - Veteran traits on ordinary enemies (Act 2+) and new weapon variants (Mortar / Frost / Arc tanks)
 * - Rule-based elite affixes (Phase, Armored, Reflect, Scorch, Nullify, ...)
 * - Act Laws (Artillery Cover, Steel Tide, Flank Breach, Scorched Earth, Electronic Warfare)
 * Every unblockable attack is telegraphed first (red warning).
 */

/** AI decision period multiplier and cannon cooldown multiplier by Act (Endless keeps tightening) */
export function actAiPeriodMult(act: number): number {
  return act <= 1 ? 1 : act === 2 ? 0.85 : act === 3 ? 0.72 : 0.65;
}
export function actCannonCooldownMult(act: number): number {
  return act <= 1 ? 1 : act === 2 ? 0.85 : act === 3 ? 0.7 : 0.62;
}

/** Commander aura: allies within this range act / fire 30% faster */
export const COMMANDER_RANGE_PX = 96;
const COMMANDER_PERIOD_MULT = 0.7;
const COMMANDER_DEATH_STUN_MS = 2000;
/** Overclock elites: charge 0.9s every 7s then fire a 3-shot AP fan */
export const OVERCLOCK_CD_MS = 7000;
const OVERCLOCK_WARN_MS = 900;
/** Prism (laser) elites: charge 1s every 6.5s then fire a wall-piercing laser */
export const LASER_AFFIX_CD_MS = 6500;
const LASER_AFFIX_WARN_MS = 1000;
/** Vanguard Link elites: damage reduction range */
export const VANGUARD_LINK_RANGE_PX = 5 * TILE_SIZE;
/** Cryo Aura elites: slow range */
export const CRYO_AURA_RANGE_PX = 4 * TILE_SIZE;
/** Phase elites: blink a short distance in a random direction */
export const PHASE_CD_MS = 8000;
const PHASE_WARN_MS = 800;
const PHASE_MIN_TILES = 4;
const PHASE_MAX_TILES = 6;
/** Reflect elites: chance (%) for normal shells to fail and deal 0 damage */
export const REFLECT_DEFLECT_PCT = 50;
/** Sniper veterans */
const SNIPER_CD_MS = 5200;
const SNIPER_WARN_MS = 900;
const SNIPER_DAMAGE = 1;
/** Medic veterans */
const MEDIC_CD_MS = 3000;
const MEDIC_RANGE_PX = 3 * TILE_SIZE;
/** Artillery Cover law */
export const ARTILLERY_COVER_MS = 18000;
const ARTILLERY_SHELLS = 3;
/** Flank Breach law: share of enemies that become flankers */
const FLANK_BREACH_PCT = 40;
/** Reactive Plating law: share of enemies that gain Reactive Armor */
const REACTIVE_PLATING_PCT = 35;
/** Field Logistics law: ms without taking damage before an injured non-boss foe heals +1 */
export const FIELD_LOGISTICS_REGEN_MS = 6000;
/** Minefield Protocol law: minimum distance (px) from the Flag for pre-laid / elite-drop mines */
const LAW_MINE_FLAG_CLEAR_PX = 80;

function eliteOf(run: RunState, id: number): EliteRuntimeMeta | undefined {
  return run.elites.find((e) => e.tankId === id);
}

export function eliteHas(run: RunState, id: number, affix: EliteAffixId): boolean {
  return eliteOf(run, id)?.affixes.includes(affix) ?? false;
}

export function foeHasTrait(run: RunState, id: number, trait: VeteranTraitId): boolean {
  return getFoe(run, id)?.traits.includes(trait) ?? false;
}

/** True while any living elite with this affix is on the field */
export function anyEliteWith(engine: GameEngine, run: RunState, affix: EliteAffixId): boolean {
  return run.elites.some((em) => em.affixes.includes(affix) && engine.tanks.some((t) => t.id === em.tankId && !t.dead));
}

// ------------------------------------------------------------------ spawning

/**
 * Iron Protocol enemy spawn invulnerability: extended from vanilla's 750ms to 2500ms (2.5s after
 * the spawn animation completes) so players cannot spawn-camp the top row.
 */
export const ENEMY_SPAWN_INVULN_MS = 2500;

/** Ordinary enemy spawned by the wave spawner: HP scale, spawn invuln, weapon variant and veteran traits */
export function onEnemySpawn(engine: GameEngine, run: RunState, tank: TankEntity): void {
  tank.invulnMs = Math.max(tank.invulnMs, ENEMY_SPAWN_INVULN_MS);
  const hpScale = 1 + (run.act - 1) * 0.2 + (run.protocol >= 3 ? 0.15 : 0) + (run.protocol >= 10 ? 0.15 : 0);
  const scaledHp = Math.max(1, Math.round(tank.maxArmor * hpScale));
  tank.maxArmor = scaledHp;
  tank.armor = scaledHp;
  if (run.battleNodeType === 'boss') return;

  const rng = engine.rng;
  const act = Math.min(run.act, 4);
  // Weapon variant (Mortar / Frost from Act 2, Arc from Act 3; Permafrost doubles Frost & unlocks it in Act 1)
  const permafrost = hasActLaw(run, 'permafrost');
  const varChance = variantChance(act, run.protocol) + (permafrost && act <= 1 ? 12 : 0);
  if (rng.random(100) < varChance) {
    const pool = FOE_VARIANT_LIST.filter((v) => FOE_VARIANTS[v].minAct <= act || (permafrost && v === 'frost'));
    if (pool.length > 0) {
      const weighted = permafrost ? [...pool, ...pool.filter((v) => v === 'frost')] : pool;
      const f = ensureFoe(run, tank.id);
      f.variant = weighted[rng.random(weighted.length)];
    }
  }
  // Veteran traits
  const ch = veteranChances(act, run.protocol);
  const want = rng.random(100) < ch.one ? (rng.random(100) < ch.two ? 2 : 1) : 0;
  const traits: VeteranTraitId[] = [];
  const fieldLogistics = hasActLaw(run, 'field_logistics');
  const sniperLockdown = hasActLaw(run, 'sniper_lockdown');
  const pool = VETERAN_TRAIT_LIST.filter(
    (t) =>
      VETERAN_TRAITS[t].minAct <= act ||
      (fieldLogistics && t === 'medic') ||
      (sniperLockdown && t === 'sniper')
  );
  for (let i = 0; i < want; i++) {
    const avail = pool.filter((t) => !traits.includes(t));
    if (avail.length === 0) break;
    // Electronic Warfare / Field Logistics / Sniper Lockdown double their signature veteran's weight
    const weighted = [...avail];
    if (hasActLaw(run, 'electronic_war') && avail.includes('jammer')) weighted.push('jammer');
    if (fieldLogistics && avail.includes('medic')) weighted.push('medic');
    if (sniperLockdown && avail.includes('sniper')) weighted.push('sniper');
    traits.push(weighted[rng.random(weighted.length)]);
  }
  if (fieldLogistics && !traits.includes('medic') && want === 0 && rng.random(100) < 18) traits.push('medic');
  if (sniperLockdown && !traits.includes('sniper') && want === 0 && rng.random(100) < 18) traits.push('sniper');
  if (hasActLaw(run, 'flank_breach') && !traits.includes('hunter') && rng.random(100) < FLANK_BREACH_PCT) traits.push('hunter');
  if (hasActLaw(run, 'reactive_plating') && !traits.includes('reactive') && rng.random(100) < REACTIVE_PLATING_PCT) traits.push('reactive');
  if (traits.length > 0) {
    const f = ensureFoe(run, tank.id);
    f.traits = traits;
    if (traits.includes('reactive')) f.reactiveReady = true;
  }
}

/** Number of affixes an elite rolls in this Act */
export function eliteAffixCount(run: RunState): number {
  const base = run.act <= 1 ? 1 : run.act === 2 ? 2 : 3;
  return Math.min(4, base + (run.protocol >= 5 ? 1 : 0));
}

const DEFENSIVE_AFFIXES: ReadonlySet<EliteAffixId> = new Set(['aegis', 'reflect', 'armored', 'vanguard_link']);

/** Rolls rule-based affixes (respecting minAct and defensive stacking limits) for a new elite */
export function rollEliteAffixes(engine: GameEngine, run: RunState): EliteAffixId[] {
  const count = eliteAffixCount(run);
  const pool = ELITE_AFFIX_LIST.filter((a) => (ELITE_AFFIXES[a].minAct ?? 1) <= Math.min(3, run.act));
  const affixes: EliteAffixId[] = [];
  for (let i = 0; i < count; i++) {
    const defCount = affixes.filter((a) => DEFENSIVE_AFFIXES.has(a)).length;
    const avail = pool.filter((a) => {
      if (affixes.includes(a)) return false;
      if (DEFENSIVE_AFFIXES.has(a) && defCount >= 2) return false;
      // Never stack Reflect + Armored together (reduces 1-dmg cannons to 25% hit rate)
      if ((a === 'reflect' && affixes.includes('armored')) || (a === 'armored' && affixes.includes('reflect'))) return false;
      return true;
    });
    if (avail.length === 0) break;
    affixes.push(avail[engine.rng.random(avail.length)]);
  }
  return affixes;
}

// ------------------------------------------------------------------ AI / fire hooks

/** computeEnemyAiParams: Act tier + Commander aura */
export function adjustEnemyAi(engine: GameEngine, run: RunState, tank: TankEntity, ctx: { aiDecisionPeriod: number; fireDelayBonus: number }): void {
  let mult = actAiPeriodMult(run.act);
  if (run.elites.some((em) => em.tankId !== tank.id && em.affixes.includes('commander') && nearTank(engine, em.tankId, tank, COMMANDER_RANGE_PX))) {
    mult *= COMMANDER_PERIOD_MULT;
  }
  ctx.aiDecisionPeriod = Math.max(4, Math.round(ctx.aiDecisionPeriod * mult));
  ctx.fireDelayBonus += Math.min(3, Math.max(0, run.act - 1));
}

function nearTank(engine: GameEngine, id: number, tank: TankEntity, range: number): boolean {
  const o = engine.tanks.find((t) => t.id === id && !t.dead);
  return !!o && Math.hypot(o.x - tank.x, o.y - tank.y) <= range;
}

/** computeFireStats for enemies: Act-tiered cannon cooldown (Protocol 6+: -12% cooldown) */
export function adjustEnemyFire(run: RunState, _tank: TankEntity, ctx: { weapon: WeaponType; cooldownDelta: number }): void {
  const cdMult = actCannonCooldownMult(run.act) * (run.protocol >= 6 ? 0.88 : 1);
  if (ctx.weapon === WeaponType.Normal) ctx.cooldownDelta = Math.max(40, Math.round(ctx.cooldownDelta * cdMult));
}

/** afterBulletSpawn for enemies: Heavy shells survive one interception (Steel Tide law: veterans, elites & red tanks) */
export function decorateEnemyShell(run: RunState, tank: TankEntity, bullet: { weapon: WeaponType; guard?: number }): void {
  if (bullet.weapon !== WeaponType.Normal) return;
  const f = getFoe(run, tank.id);
  const steelTideApplies = hasActLaw(run, 'steel_tide') && (tank.isRed || !!eliteOf(run, tank.id) || (f?.traits.length ?? 0) > 0);
  if (foeHasTrait(run, tank.id, 'heavy') || steelTideApplies) bullet.guard = 1;
}

/** beforeEnemyAiControl: stun, Phase blink, Flank hunters. Returns 'cancel' | 'hunter' | null */
export function enemyAiOverride(engine: GameEngine, run: RunState, tank: TankEntity): 'cancel' | 'hunter' | null {
  const chargingLaser = run.lasers.some((l) => l.ownerId === tank.id);
  if (isFoeStunned(run, tank.id) || (eliteOf(run, tank.id)?.overclockWarnMs ?? 0) > 0 || chargingLaser) {
    tank.moving = false;
    engine.commandTank(tank, 4);
    return 'cancel';
  }
  if (foeHasTrait(run, tank.id, 'hunter')) return 'hunter';
  return null;
}

// ------------------------------------------------------------------ damage hooks

/** True while any live enemy elite carries the Nullify affix (blocks heart heals & player shield regen) */
export function hasLiveNullifyElite(engine: GameEngine, run: RunState): boolean {
  return run.elites.some(
    (em) => em.affixes.includes('nullify') && engine.tanks.some((t) => t.id === em.tankId && !t.dead)
  );
}

/**
 * Called from beforeTankDamage on an enemy hit by a player.
 * Returns true if ERA or Reflect absorbed/deflected the hit (armored half-damage is checked after damage bonuses).
 */
export function interceptEnemyHit(
  engine: GameEngine,
  run: RunState,
  tank: TankEntity,
  attackerId: number,
  sourceBullet?: { weapon: WeaponType }
): boolean {
  const f = getFoe(run, tank.id);
  if (f?.reactiveReady) {
    f.reactiveReady = false;
    engine.spawnFx('_B_16', tank.x + 16, tank.y + 16);
    engine.playSfx('HitTank2');
    engine.spawnFloatingText('ERA', tank.x + 4, tank.y - 10, 'Text2', { kind: 'localized', en: 'ERA', zh: '反应甲' });
    return true;
  }
  const em = eliteOf(run, tank.id);
  if (!em) return false;
  if (em.affixes.includes('reflect')) {
    const isNormalShell = sourceBullet
      ? sourceBullet.weapon === WeaponType.Normal
      : engine.bullets.some(
          (bl) =>
            !bl.dead &&
            bl.ownerId === attackerId &&
            bl.weapon === WeaponType.Normal &&
            Math.abs(bl.x + 8 - (tank.x + 16)) <= 24 &&
            Math.abs(bl.y + 8 - (tank.y + 16)) <= 24
        );
    if (isNormalShell && engine.rng.random(100) < REFLECT_DEFLECT_PCT) {
      engine.playSfx('HitWall2');
      engine.spawnFloatingText('DEFLECT', tank.x, tank.y - 10, 'Text2', { kind: 'localized', en: 'DEFLECT', zh: '弹开' });
      return true;
    }
  }
  return false;
}

/** Armored elite affix: final hits of 1 damage only deal damage every 2nd hit (checked after player damage bonuses) */
export function absorbArmoredSoftHit(engine: GameEngine, run: RunState, tank: TankEntity, finalDamage: number): boolean {
  if (finalDamage > 1) return false;
  const em = eliteOf(run, tank.id);
  if (!em || !em.affixes.includes('armored')) return false;
  const meta = ensureFoe(run, tank.id);
  meta.softHits = (meta.softHits ?? 0) + 1;
  if (meta.softHits % 2 === 1) {
    engine.playSfx('HitTank2');
    return true;
  }
  return false;
}

/** An enemy hit a player: Frost tanks chill */
export function onEnemyHitsPlayer(run: RunState, attackerId: number, player: TankEntity): void {
  if (getFoe(run, attackerId)?.variant === 'frost') chillPlayer(run, player);
}

/** Enemy died: Commander death stuns nearby allies; foe state is dropped */
export function onEnemyKilled(engine: GameEngine, run: RunState, tank: TankEntity, wasCommander: boolean): void {
  if (wasCommander) {
    for (const ally of engine.tanks) {
      if (ally.isPlayer || ally.dead || ally.id === tank.id) continue;
      if (Math.hypot(ally.x - tank.x, ally.y - tank.y) <= COMMANDER_RANGE_PX * 1.5) stunFoe(run, ally, COMMANDER_DEATH_STUN_MS);
    }
  }
  if (run.foes) delete run.foes[String(tank.id)];
}

// ------------------------------------------------------------------ per-tick

/** 50Hz enemy-side tick: timers, variant attacks, veteran / elite abilities, telegraphs, laws */
export function updateFoes(engine: GameEngine, run: RunState, dt: number): void {
  updateFoeTimers(run, dt);
  if (engine.state !== 'playing') return;
  updateDangers(engine, run, dt);
  const frozen = engine.holdEnemyMs > 0;

  const fieldLogistics = hasActLaw(run, 'field_logistics');
  for (const tank of engine.tanks) {
    if (tank.isPlayer || tank.dead || tank.spawnAnimMs > 0) continue;
    const f = getFoe(run, tank.id);
    if (f && !frozen) {
      if (f.variant) updateFoeVariant(engine, run, tank, f, dt);
      if (f.traits.includes('sniper') && (f.stunMs ?? 0) <= 0) updateSniper(engine, run, tank, f, dt);
      if (f.traits.includes('medic') && (f.stunMs ?? 0) <= 0) updateMedic(engine, tank, f, dt);
    }
    if (fieldLogistics && !frozen && tank.armor < tank.maxArmor && !run.bosses.some((bm) => bm.tankId === tank.id)) {
      const meta = ensureFoe(run, tank.id);
      meta.outOfCombatMs = (meta.outOfCombatMs ?? 0) + dt;
      if (meta.outOfCombatMs >= FIELD_LOGISTICS_REGEN_MS) {
        meta.outOfCombatMs = 0;
        tank.armor = Math.min(tank.maxArmor, tank.armor + 1);
        engine.spawnFloatingText('+1', tank.x + 12, tank.y - 8, 'Text2');
      }
    }
    const em = eliteOf(run, tank.id);
    if (em && !frozen && !isFoeStunned(run, tank.id)) updateEliteAbilities(engine, run, tank, em, dt);
  }

  // Player shells can shoot & pop enemy mines (Minefield Protocol law mines and Sapper elite mines)
  const enemyMines = engine.mines.filter((m) => !m.dead && m.team === 0);
  if (enemyMines.length > 0) {
    for (const b of engine.bullets) {
      if (b.dead || b.team <= 0 || b.lifetimeMs <= 0) continue;
      for (const m of enemyMines) {
        if (m.dead) continue;
        if (b.x + 15 < m.x + 2 || b.x + 1 > m.x + 14 || b.y + 15 < m.y + 2 || b.y + 1 > m.y + 14) continue;
        m.dead = true;
        b.lifetimeMs = 0;
        engine.spawnExplosion(m.x + 8, m.y + 8, b.team, b.ownerId, m.level);
        engine.playSfx('ExploseShort1');
        break;
      }
    }
  }

  // Artillery Cover: telegraphed barrage around a player
  if (hasActLaw(run, 'artillery_cover') && !frozen) {
    run.lawTimerMs = (run.lawTimerMs ?? ARTILLERY_COVER_MS) - dt;
    if (run.lawTimerMs <= 0) {
      run.lawTimerMs = ARTILLERY_COVER_MS;
      const players = engine.tanks.filter((t) => t.isPlayer && !t.dead && t.spawnAnimMs <= 0);
      if (players.length > 0) {
        const target = players[engine.rng.random(players.length)];
        for (let i = 0; i < ARTILLERY_SHELLS; i++) {
          const ox = i === 0 ? 0 : (engine.rng.random(5) - 2) * TILE_SIZE;
          const oy = i === 0 ? 0 : (engine.rng.random(5) - 2) * TILE_SIZE;
          pushDanger(run, { kind: 'mortar', ownerId: 0, x: target.x + 16 + ox, y: target.y + 16 + oy, radiusPx: 24, timerMs: 1300 + i * 250, damage: 1 });
        }
      }
    }
  }
}

function updateSniper(engine: GameEngine, run: RunState, tank: TankEntity, f: { abilityCdMs?: number }, dt: number): void {
  f.abilityCdMs = (f.abilityCdMs ?? SNIPER_CD_MS / 2) - dt;
  if (f.abilityCdMs > 0) return;
  if (run.lasers.some((l) => l.ownerId === tank.id)) return;
  const target = getNearestPlayer(engine, tank.x, tank.y);
  if (!target) return;
  const dx = target.x - tank.x;
  const dy = target.y - tank.y;
  if (Math.abs(dx) > 12 && Math.abs(dy) > 12) {
    f.abilityCdMs = 200;
    return;
  }
  const dir = Math.abs(dx) <= 12 ? (dy >= 0 ? Direction.Down : Direction.Up) : dx >= 0 ? Direction.Right : Direction.Left;
  tank.dir = dir;
  queueLaser(run, {
    ownerId: tank.id,
    team: 0,
    x: tank.x + 16,
    y: tank.y + 16,
    dir,
    timerMs: SNIPER_WARN_MS,
    damage: SNIPER_DAMAGE,
    pierceWalls: true,
    color: '#f87171',
  });
  const baseCd = SNIPER_CD_MS + engine.rng.random(1500);
  f.abilityCdMs = hasActLaw(run, 'sniper_lockdown') ? Math.round(baseCd * 0.75) : baseCd;
}

function updateMedic(engine: GameEngine, tank: TankEntity, f: { abilityCdMs?: number }, dt: number): void {
  f.abilityCdMs = (f.abilityCdMs ?? MEDIC_CD_MS) - dt;
  if (f.abilityCdMs > 0) return;
  f.abilityCdMs = MEDIC_CD_MS;
  for (const ally of engine.tanks) {
    if (ally.isPlayer || ally.dead || ally.id === tank.id || ally.armor >= ally.maxArmor) continue;
    if (Math.hypot(ally.x - tank.x, ally.y - tank.y) > MEDIC_RANGE_PX) continue;
    ally.armor += 1;
    engine.spawnFloatingText('+1', ally.x + 12, ally.y - 8, 'Text2');
  }
}

function updateEliteAbilities(engine: GameEngine, run: RunState, tank: TankEntity, em: EliteRuntimeMeta, dt: number): void {
  const meta = ensureFoe(run, tank.id);
  // Phase: blink a short distance in a random direction after a telegraph at the destination
  if (em.affixes.includes('haste')) {
    meta.abilityCdMs = (meta.abilityCdMs ?? PHASE_CD_MS) - dt;
    if (meta.abilityCdMs <= 0) {
      meta.abilityCdMs = PHASE_CD_MS;
      const spot = pickPhaseBlinkSpot(engine, tank);
      if (spot) pushDanger(run, { kind: 'phase', ownerId: tank.id, x: spot.x + 16, y: spot.y + 16, radiusPx: 18, timerMs: PHASE_WARN_MS, damage: 0 });
    }
  }
  // Scorch: a hull-wide (2x2) patch of flames behind it while moving
  if (em.affixes.includes('scorch') && tank.speed > 0 && engine.tickCount % 10 === 0) {
    const [tx, ty] = blockBehind(tank);
    spawnFireBlock(engine, tx, ty, 0, tank.id, 0, 2500);
  }
  // Overclock: charge 0.9s every 7s then fire a 3-shot AP fan toward the nearest player
  if (em.affixes.includes('overclock')) {
    if ((em.overclockWarnMs ?? 0) > 0) {
      em.overclockWarnMs = Math.max(0, (em.overclockWarnMs ?? 0) - dt);
      if (em.overclockWarnMs === 0) {
        const target = getNearestPlayer(engine, tank.x, tank.y);
        const dir = target ? dirToward(tank.x, tank.y, target.x, target.y) : (tank.dir as Direction);
        tank.dir = dir;
        for (const sp of [-2, 0, 2]) bossShell(engine, tank, WeaponType.Armor, dir, { life: 3, speed: 9500, perpSpread: sp });
        engine.playSfx('S_Armor');
      }
    } else {
      em.auraCdMs -= dt;
      if (em.auraCdMs <= 0) {
        em.auraCdMs = OVERCLOCK_CD_MS;
        em.overclockWarnMs = OVERCLOCK_WARN_MS;
      }
    }
  }
  // Prism (laser): charge 1s every 6.5s then fire a wall-piercing laser toward the nearest player
  if (em.affixes.includes('laser') && !run.lasers.some((l) => l.ownerId === tank.id)) {
    em.laserCdMs = (em.laserCdMs ?? LASER_AFFIX_CD_MS / 2) - dt;
    if (em.laserCdMs <= 0) {
      const target = getNearestPlayer(engine, tank.x, tank.y);
      if (target) {
        const dir = dirToward(tank.x, tank.y, target.x, target.y);
        tank.dir = dir;
        queueLaser(run, {
          ownerId: tank.id,
          team: 0,
          x: tank.x + 16,
          y: tank.y + 16,
          dir,
          timerMs: LASER_AFFIX_WARN_MS,
          damage: 2,
          pierceWalls: true,
          color: '#f43f5e',
        });
        em.laserCdMs = LASER_AFFIX_CD_MS;
      } else {
        em.laserCdMs = 400;
      }
    }
  }
}

/** Picks a clear 2x2 blink destination in a random direction from the elite */
function pickPhaseBlinkSpot(engine: GameEngine, tank: TankEntity): { x: number; y: number } | null {
  const startDir = engine.rng.random(4);
  const dist = (PHASE_MIN_TILES + engine.rng.random(PHASE_MAX_TILES - PHASE_MIN_TILES + 1)) * TILE_SIZE;
  for (let i = 0; i < 4; i++) {
    const dir = ((startDir + i) & 3) as Direction;
    const spot = findOpenSpot(engine, tank.x + DIR_DX[dir] * dist, tank.y + DIR_DY[dir] * dist, (px, py) => {
      return Math.hypot(px - tank.x, py - tank.y) >= 2 * TILE_SIZE;
    });
    if (spot) return spot;
  }
  return null;
}

/** Nearest clear 2x2 spot (playable px, top-left) around (x, y), or null */
function findOpenSpot(
  engine: GameEngine,
  x: number,
  y: number,
  accept?: (px: number, py: number) => boolean
): { x: number; y: number } | null {
  const bx = Math.round(x / TILE_SIZE);
  const by = Math.round(y / TILE_SIZE);
  for (let r = 0; r <= 3; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const tx = bx + dx;
        const ty = by + dy;
        if (tx < 1 || ty < 1 || tx > 39 || ty > 29) continue;
        let ok = true;
        for (let oy = 0; oy <= 1 && ok; oy++) {
          for (let ox = 0; ox <= 1 && ok; ox++) {
            const t1 = engine.map.get1(tx + ox, ty + oy);
            const t0 = engine.map.get0(tx + ox, ty + oy);
            if (t1 >= 24 || (t0 >= 4 && t0 <= 7)) ok = false;
          }
        }
        if (!ok) continue;
        const px = tx * TILE_SIZE;
        const py = ty * TILE_SIZE;
        if (accept && !accept(px, py)) continue;
        if (engine.tanks.some((t) => !t.dead && Math.abs(t.x - px) < 32 && Math.abs(t.y - py) < 32)) continue;
        return { x: px, y: py };
      }
    }
  }
  return null;
}

/** Scorched Earth law: a few fire patches at battle start (never near the players or the base) */
export function igniteScorchedEarth(engine: GameEngine, run: RunState): void {
  if (!hasActLaw(run, 'scorched_earth')) return;
  for (let i = 0; i < 7; i++) {
    const tx = 3 + engine.rng.random(35);
    const ty = 4 + engine.rng.random(18);
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) engine.spawnFire(tx + dx, ty + dy, 0, 0, 1, 14000);
  }
}

/** Permafrost law: icy patches across midfield (never overlaps active fire) */
export function applyPermafrost(engine: GameEngine, run: RunState): void {
  if (!hasActLaw(run, 'permafrost')) return;
  for (let i = 0; i < 6; i++) {
    const tx = 4 + engine.rng.random(31);
    const ty = 5 + engine.rng.random(16);
    for (let dy = 0; dy < 4; dy++) {
      for (let dx = 0; dx < 4; dx++) {
        const x = tx + dx;
        const y = ty + dy;
        if (engine.fires.some((f) => !f.dead && f.tileX === x && f.tileY === y)) continue;
        freezeGround(engine, x, y);
      }
    }
  }
}

/** Minefield Protocol law: pre-laid hostile mines across midfield (clear of players and Flag apron) */
export function layLawMinefield(engine: GameEngine, run: RunState): void {
  if (!hasActLaw(run, 'minefield_protocol')) return;
  const fx = engine.flag.x + 16;
  const fy = engine.flag.y + 16;
  let placed = 0;
  for (let tries = 0; tries < 40 && placed < 6; tries++) {
    const tx = 4 + engine.rng.random(32);
    const ty = 6 + engine.rng.random(15);
    if (!canPlaceMineAt(engine, tx, ty)) continue;
    const mx = tx * TILE_SIZE + 16;
    const my = ty * TILE_SIZE + 16;
    if (!run.battleNoFlag && Math.max(Math.abs(mx - fx), Math.abs(my - fy)) < LAW_MINE_FLAG_CLEAR_PX) continue;
    if (engine.tanks.some((p) => p.isPlayer && !p.dead && Math.abs(p.x + 16 - mx) < 32 && Math.abs(p.y + 16 - my) < 32)) continue;
    placeMine(engine, run, tx, ty, 0, 0, 0);
    placed++;
  }
}

/** Applies all battle-start Act Law field hazards */
export function applyBattleStartLaws(engine: GameEngine, run: RunState): void {
  igniteScorchedEarth(engine, run);
  applyPermafrost(engine, run);
  layLawMinefield(engine, run);
}

/** Splitter scouts / generic helper for spawning a light enemy (kept here so foes stay consistent) */
export function spawnScout(engine: GameEngine, x: number, y: number): TankEntity {
  const scout = createEnemyTank(4, x, y, DIFFICULTIES[engine.difficulty], engine.rng);
  scout.spawnAnimMs = 200;
  scout.armor = 1;
  scout.maxArmor = 1;
  engine.tanks.push(scout);
  return scout;
}
