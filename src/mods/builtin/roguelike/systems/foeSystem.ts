import { DIFFICULTIES, DIR_DX, DIR_DY, Direction, TILE_SIZE, WeaponType } from '../../../../data/constants';
import { createEnemyTank, TankEntity } from '../../../../engine/entities';
import type { GameEngine } from '../../../../engine/gameEngine';
import { hasActLaw } from '../content/actLaws';
import { ELITE_AFFIX_LIST } from '../content/affixes';
import { FOE_VARIANTS, FOE_VARIANT_LIST, VETERAN_TRAITS, VETERAN_TRAIT_LIST, variantChance, veteranChances } from '../content/veterans';
import type { EliteAffixId, EliteRuntimeMeta, RunState, VeteranTraitId } from '../types';
import { getNearestPlayer } from './aiUtil';
import { chillPlayer, ensureFoe, getFoe, isFoeStunned, pushDanger, stunFoe, updateDangers, updateFoeTimers, updateFoeVariant } from './specialWeapons';

/**
 * Enemy escalation (balance v2): every Act brings new rules instead of only more HP.
 * - Act-tiered AI cadence and cannon cooldown (computeEnemyAiParams / computeFireStats)
 * - Veteran traits on ordinary enemies (Act 2+) and new weapon variants (Mortar / Frost / Arc tanks)
 * - Rule-based elite affixes (Phase, Armored, Reflect, Cloak, Scorch, Nullify, ...)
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
/** Phase elites: blink to the player's flank */
const PHASE_CD_MS = 4500;
const PHASE_WARN_MS = 700;
/** Cloak elites: invisible beyond this range */
export const CLOAK_RANGE_PX = 6 * TILE_SIZE;
const CLOAK_REVEAL_MS = 1000;
/** Sniper veterans */
const SNIPER_CD_MS = 5200;
const SNIPER_WARN_MS = 650;
const SNIPER_LIFE = 3;
/** Medic veterans */
const MEDIC_CD_MS = 3000;
const MEDIC_RANGE_PX = 3 * TILE_SIZE;
/** Artillery Cover law */
export const ARTILLERY_COVER_MS = 18000;
const ARTILLERY_SHELLS = 3;
/** Flank Breach law: share of enemies that become flankers */
const FLANK_BREACH_PCT = 40;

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

/** Ordinary enemy spawned by the wave spawner: HP scale, weapon variant and veteran traits */
export function onEnemySpawn(engine: GameEngine, run: RunState, tank: TankEntity): void {
  const hpScale = 1 + (run.act - 1) * 0.2 + (run.protocol >= 2 ? 0.1 : 0);
  const scaledHp = Math.max(1, Math.round(tank.maxArmor * hpScale));
  tank.maxArmor = scaledHp;
  tank.armor = scaledHp;
  if (run.battleNodeType === 'boss') return;

  const rng = engine.rng;
  const act = Math.min(run.act, 4);
  // Weapon variant (Mortar / Frost from Act 2, Arc from Act 3)
  if (rng.random(100) < variantChance(act)) {
    const pool = FOE_VARIANT_LIST.filter((v) => FOE_VARIANTS[v].minAct <= act);
    if (pool.length > 0) {
      const f = ensureFoe(run, tank.id);
      f.variant = pool[rng.random(pool.length)];
    }
  }
  // Veteran traits
  const ch = veteranChances(act, run.protocol);
  const want = rng.random(100) < ch.one ? (rng.random(100) < ch.two ? 2 : 1) : 0;
  const traits: VeteranTraitId[] = [];
  const pool = VETERAN_TRAIT_LIST.filter((t) => VETERAN_TRAITS[t].minAct <= act);
  for (let i = 0; i < want; i++) {
    const avail = pool.filter((t) => !traits.includes(t));
    if (avail.length === 0) break;
    // Electronic Warfare: Jammers twice as common
    const weighted = hasActLaw(run, 'electronic_war') ? [...avail, ...avail.filter((t) => t === 'jammer')] : avail;
    traits.push(weighted[rng.random(weighted.length)]);
  }
  if (hasActLaw(run, 'flank_breach') && !traits.includes('hunter') && rng.random(100) < FLANK_BREACH_PCT) traits.push('hunter');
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

/** Rolls rule-based affixes (respecting minAct) for a new elite */
export function rollEliteAffixes(engine: GameEngine, run: RunState): EliteAffixId[] {
  const count = eliteAffixCount(run);
  const pool = ELITE_AFFIX_LIST.filter((a) => {
    const min = a === 'reflect' || a === 'cloak' || a === 'scorch' ? 2 : a === 'nullify' ? 3 : 1;
    return min <= Math.min(3, run.act);
  });
  const affixes: EliteAffixId[] = [];
  for (let i = 0; i < count; i++) {
    const avail = pool.filter((a) => !affixes.includes(a));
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

/** computeFireStats for enemies: Act-tiered cannon cooldown; Heavy shells; Cloak reveal */
export function adjustEnemyFire(run: RunState, tank: TankEntity, ctx: { weapon: WeaponType; cooldownDelta: number }): void {
  if (ctx.weapon === WeaponType.Normal) ctx.cooldownDelta = Math.max(40, Math.round(ctx.cooldownDelta * actCannonCooldownMult(run.act)));
  if (eliteHas(run, tank.id, 'cloak')) ensureFoe(run, tank.id).revealMs = CLOAK_REVEAL_MS;
}

/** afterBulletSpawn for enemies: Heavy shells survive one interception (Steel Tide law: every cannon) */
export function decorateEnemyShell(run: RunState, tank: TankEntity, bullet: { weapon: WeaponType; guard?: number }): void {
  if (bullet.weapon !== WeaponType.Normal) return;
  if (foeHasTrait(run, tank.id, 'heavy') || hasActLaw(run, 'steel_tide')) bullet.guard = 1;
}

/** beforeEnemyAiControl: stun, Phase blink, Flank hunters. Returns 'cancel' | 'hunter' | null */
export function enemyAiOverride(engine: GameEngine, run: RunState, tank: TankEntity): 'cancel' | 'hunter' | null {
  if (isFoeStunned(run, tank.id)) {
    tank.moving = false;
    engine.commandTank(tank, 4);
    return 'cancel';
  }
  if (foeHasTrait(run, tank.id, 'hunter')) return 'hunter';
  return null;
}

// ------------------------------------------------------------------ damage hooks

/**
 * Enemy about to take damage from a player: Reactive Armor, Reflect, Armored rules.
 * Returns true to cancel the hit. `rawDamage` is the hit before relic bonuses.
 */
export function interceptEnemyHit(engine: GameEngine, run: RunState, tank: TankEntity, rawDamage: number, attackerId: number): boolean {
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
    const meta = ensureFoe(run, tank.id);
    meta.hitsTaken = (meta.hitsTaken ?? 0) + 1;
    const shell = engine.bullets.find(
      (bl) => !bl.dead && bl.ownerId === attackerId && Math.abs(bl.x + 8 - (tank.x + 16)) <= 24 && Math.abs(bl.y + 8 - (tank.y + 16)) <= 24
    );
    if (shell && meta.hitsTaken % 4 === 0) {
      const back = ((shell.dir + 2) & 3) as Direction;
      engine.spawnBullet({
        weapon: WeaponType.Normal,
        dir: back,
        team: 0,
        ownerId: tank.id,
        x: tank.x + 8 + DIR_DX[back] * 18,
        y: tank.y + 8 + DIR_DY[back] * 18,
        life: Math.max(1, Math.min(3, shell.life)),
        speed: 9000,
        maxSpeed: 9000,
      });
      engine.playSfx('HitWall2');
      engine.spawnFloatingText('REFLECT', tank.x, tank.y - 10, 'Text2', { kind: 'localized', en: 'REFLECT', zh: '反射' });
      return true;
    }
  }
  if (em.affixes.includes('armored') && rawDamage <= 1) {
    const meta = ensureFoe(run, tank.id);
    meta.softHits = (meta.softHits ?? 0) + 1;
    if (meta.softHits % 2 === 1) {
      engine.playSfx('HitTank2');
      return true;
    }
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

  for (const tank of engine.tanks) {
    if (tank.isPlayer || tank.dead || tank.spawnAnimMs > 0) continue;
    const f = getFoe(run, tank.id);
    if (f && !frozen) {
      if (f.variant) updateFoeVariant(engine, run, tank, f, dt);
      if (f.traits.includes('sniper') && (f.stunMs ?? 0) <= 0) updateSniper(engine, run, tank, f, dt);
      if (f.traits.includes('medic')) updateMedic(engine, tank, f, dt);
    }
    const em = eliteOf(run, tank.id);
    if (em && !frozen && !isFoeStunned(run, tank.id)) updateEliteAbilities(engine, run, tank, em, dt);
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
  run.lasers.push({ ownerId: tank.id, x: tank.x + 16, y: tank.y + 16, dir, timerMs: SNIPER_WARN_MS, maxTimerMs: SNIPER_WARN_MS, life: SNIPER_LIFE });
  f.abilityCdMs = SNIPER_CD_MS + engine.rng.random(1500);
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
  // Phase: blink to the player's flank after a telegraph at the destination
  if (em.affixes.includes('haste')) {
    meta.abilityCdMs = (meta.abilityCdMs ?? PHASE_CD_MS) - dt;
    if (meta.abilityCdMs <= 0) {
      meta.abilityCdMs = PHASE_CD_MS;
      const target = getNearestPlayer(engine, tank.x, tank.y);
      if (target) {
        const side = ((target.dir + (engine.rng.random(2) === 0 ? 1 : 3)) & 3) as Direction;
        const spot = findOpenSpot(engine, target.x + DIR_DX[side] * 5 * TILE_SIZE, target.y + DIR_DY[side] * 5 * TILE_SIZE);
        if (spot) pushDanger(run, { kind: 'phase', ownerId: tank.id, x: spot.x + 16, y: spot.y + 16, radiusPx: 18, timerMs: PHASE_WARN_MS, damage: 0 });
      }
    }
  }
  // Scorch: flames behind it while moving
  if (em.affixes.includes('scorch') && tank.speed > 0 && engine.tickCount % 10 === 0) {
    const tx = Math.floor((tank.x + 16) / TILE_SIZE) - DIR_DX[tank.dir] * 2;
    const ty = Math.floor((tank.y + 16) / TILE_SIZE) - DIR_DY[tank.dir] * 2;
    engine.spawnFire(tx, ty, 0, tank.id, 0, 2500);
  }
}

/** Nearest clear 2x2 spot (playable px, top-left) around (x, y), or null */
function findOpenSpot(engine: GameEngine, x: number, y: number): { x: number; y: number } | null {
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

/** Splitter scouts / generic helper for spawning a light enemy (kept here so foes stay consistent) */
export function spawnScout(engine: GameEngine, x: number, y: number): TankEntity {
  const scout = createEnemyTank(4, x, y, DIFFICULTIES[engine.difficulty], engine.rng);
  scout.spawnAnimMs = 200;
  scout.armor = 1;
  scout.maxArmor = 1;
  engine.tanks.push(scout);
  return scout;
}

/** Cloaked elites far from every player are hidden (render only) */
export function isCloakHidden(engine: GameEngine, run: RunState, tank: TankEntity): boolean {
  if (!eliteHas(run, tank.id, 'cloak')) return false;
  if ((getFoe(run, tank.id)?.revealMs ?? 0) > 0) return false;
  return !engine.tanks.some((t) => t.isPlayer && !t.dead && Math.hypot(t.x - tank.x, t.y - tank.y) <= CLOAK_RANGE_PX);
}
