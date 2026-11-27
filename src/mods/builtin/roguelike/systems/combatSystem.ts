import {
  AuxItem,
  CookieType,
  DIFFICULTIES,
  DIR_DX,
  DIR_DY,
  Direction,
  MAP_COLS,
  MAP_ROWS,
  TILE_SIZE,
  WEAPONS,
  WeaponType,
} from '../../../../data/constants';
import { createEnemyTank, MineEntity, TankEntity } from '../../../../engine/entities';
import type { GameEngine } from '../../../../engine/gameEngine';
import { ELITE_AFFIX_LIST } from '../content/affixes';
import { actPoolOf, getBossBehavior } from '../content/bosses';
import { getActiveVault } from '../content/vaults';
import { BOSS_SUMMON_INTERVAL_MS, getNearestPlayer } from './aiUtil';
import { getMainGunProfile, getMuzzleSway } from '../content/weapons';
import { computeEffectiveBuildStats, isNearFire } from '../core/statPipeline';
import {
  addGold,
  ammoCookieRefillFor,
  anyPlayerHasRelic,
  getActivePlayerBuilds,
  getPlayerBuild,
  getRelicStacks,
  hasRelic,
  maxAmmoFor,
  repairHull,
  syncBuildCapacities,
} from '../state';
import type { EliteAffixId, EnemyShield, PendingVolley, PlayerBuildState, RunState } from '../types';
import { spawnScrapCoin, updateScrapCoins } from './lootSystem';

/** Gold economy (scrap coins dropped on kill) */
export const GOLD_PER_KILL = { normal: 4, red: 12, elite: 30, boss: 60 } as const;
export const GOLD_PER_BATTLE_CLEAR = 20;
export const GOLD_PERFECT_BONUS = 20;
/** Scrap Crane: extra battle-clear Gold per stack */
export const SCRAP_CRANE_GOLD = 15;
/** Aegis Dynamo: ms without damage before 1 shield recharges */
export const SHIELD_REGEN_DELAY_MS = 8000;
export const SHIELD_REGEN_STACK_MS = 2000;
/** Sentry Turret (Boss relic): 2 damage to the nearest enemy within range every 1s (50 ticks) */
export const SENTRY_TURRET_TICKS = 50;
const SENTRY_TURRET_DAMAGE = 2;
const SENTRY_TURRET_RANGE_PX = 10 * TILE_SIZE;
/** Any single hit on a player deals at most this much (boss lasers / AP shells hit for 2) */
export const PLAYER_MAX_DAMAGE_PER_HIT = 2;
/** Bosses take at most this much per hit so burst weapons can't skip the fight */
export const BOSS_MAX_DAMAGE_PER_HIT = 5;
/** Brief invulnerability after losing Hull / after the Shield breaks */
export const HULL_HIT_INVULN_MS = 500;
export const SHIELD_BREAK_INVULN_MS = 1000;
export const SHIELD_ABSORB_INVULN_MS = 300;
/** Enemy shields (Aegis elites, some bosses): ms without damage before one layer regrows */
export const ENEMY_SHIELD_REGEN_MS = { elite: 5000, boss: 8500 } as const;

function findEnemyShield(run: RunState, tankId: number): EnemyShield | undefined {
  return run.elites.find((e) => e.tankId === tankId)?.shield ?? run.bosses.find((b) => b.tankId === tankId)?.shield;
}

/** Enemy shield takes the whole hit (returns true) and every hit resets its regen timer */
export function absorbEnemyShieldHit(engine: GameEngine, run: RunState, tank: TankEntity): boolean {
  const sh = findEnemyShield(run, tank.id);
  if (!sh) return false;
  sh.regenMs = 0;
  if (sh.layers <= 0) return false;
  sh.layers -= 1;
  engine.playSfx('HitTank2');
  if (sh.layers === 0) {
    engine.spawnFloatingText('SHIELD DOWN', tank.x - 8, tank.y - 12, 'Text2', {
      kind: 'localized',
      en: 'SHIELD DOWN',
      zh: '护盾击破',
    });
  }
  return true;
}

function updateEnemyShields(engine: GameEngine, run: RunState, dt: number): void {
  if (engine.state !== 'playing') return;
  const regen = (sh: EnemyShield | undefined, delayMs: number, tankId: number) => {
    if (!sh || sh.layers >= sh.max) return;
    sh.regenMs += dt;
    if (sh.regenMs < delayMs) return;
    sh.regenMs = 0;
    sh.layers += 1;
    const tank = engine.tanks.find((t) => t.id === tankId && !t.dead);
    if (tank) {
      engine.spawnFloatingText('+1 SHIELD', tank.x, tank.y - 10, 'Text2', { kind: 'localized', en: '+1 SHIELD', zh: '+1 护盾' });
    }
  };
  for (const em of run.elites) regen(em.shield, ENEMY_SHIELD_REGEN_MS.elite, em.tankId);
  for (const bm of run.bosses) regen(bm.shield, ENEMY_SHIELD_REGEN_MS.boss, bm.tankId);
}

function buildForPlayerTank(run: RunState, tank: TankEntity): PlayerBuildState {
  return getPlayerBuild(run, tank.playerNum as 1 | 2);
}

function spawnPlayerMine(engine: GameEngine, run: RunState, team: number, ownerId: number, px: number, py: number, level: number): void {
  const tx = Math.max(2, Math.min(MAP_COLS - 3, Math.round(px / TILE_SIZE)));
  const ty = Math.max(2, Math.min(MAP_ROWS - 3, Math.round(py / TILE_SIZE)));
  if (engine.mines.some((m) => !m.dead && m.tileX === tx && m.tileY === ty)) return;
  engine.mines.push({
    id: run.nextLocalId++ + 600000,
    tileX: tx,
    tileY: ty,
    x: tx * TILE_SIZE + 8,
    y: ty * TILE_SIZE + 8,
    team,
    ownerId,
    level,
    life: 3,
    armMs: 300,
    alpha: 1,
    animPhase: 0,
    dead: false,
  });
}

/** Timed mine-slow duration by mine level (L1=10s, L2=15s, L3=20s) */
export const MINE_SLOW_DURATION_MS: Readonly<Record<number, number>> = {
  1: 10000,
  2: 15000,
  3: 20000,
};

export function getMineSlowDurationMs(mineLevel: number): number {
  const lv = Math.max(1, Math.min(3, Math.round(mineLevel)));
  return MINE_SLOW_DURATION_MS[lv] ?? 10000;
}

/** Converts vanilla permanent mine-slow on players into a timed debuff (L1=10s, L2=15s, L3=20s) */
export function handleRoguelikeMineTrigger(engine: GameEngine, run: RunState, mine: MineEntity, tank: TankEntity): void {
  if (!tank.isPlayer || !tank.slowed) return;
  const b = buildForPlayerTank(run, tank);
  const dur = getMineSlowDurationMs(mine.level);
  if (dur > (b.mineSlowMs ?? 0)) {
    b.mineSlowMs = dur;
    b.mineSlowMaxMs = dur;
  }
  const secs = Math.round(dur / 1000);
  engine.spawnFloatingText(`SLOWED ${secs}S`, tank.x - 10, tank.y - 12, 'Text2', {
    kind: 'localized',
    en: `SLOWED ${secs}s`,
    zh: `缓速 ${secs}秒`,
  });
}

/** Called from afterStageLoad to initialize battle runtime state, Elites, Vault treasures, and Act Bosses */
export function initRoguelikeBattleField(engine: GameEngine, run: RunState): void {
  run.coins = [];
  hunterFieldCache.delete(engine);
  run.elites = [];
  run.bosses = [];
  run.blasts = [];
  run.lasers = [];
  run.volleys = [];
  run.ricochetCounts = {};
  run.flagAutoGuardUsed = false;
  run.battleSurvivalElapsedMs = 0;
  run.battlePerfect = true;

  const isBlitz = run.battleNodeType === 'blitz';
  const isBoss = run.battleNodeType === 'boss';
  const isElite = run.battleNodeType === 'elite';
  const isVault = run.battleNodeType === 'vault';

  run.battleNoFlag = isBlitz || isBoss;
  run.battleSurvivalTargetMs = isBlitz ? 45000 : 0;

  // Flagless nodes (Blitz / Boss) remove the base entirely; otherwise only a short opening grace period
  if (run.battleNoFlag) engine.removeFlag();
  else engine.flag.invulnMs = 6000;
  // Gold replaces the vanilla score economy (no score popups, StageScore bonus or score 1UPs)
  engine.scoringEnabled = false;

  // Configure active players for single-life Roguelike combat
  engine.creditsLeft = 0;
  for (const p of engine.players) {
    if (!p.joined) continue;
    p.lives = 1;
    const b = getPlayerBuild(run, p.playerNum);
    syncBuildCapacities(b);
    b.shield = b.maxShield;
    b.shieldRegenTimerMs = 0;
    b.stillTimerMs = 0;
    b.distMovedPx = 0;
    b.speedBurstMs = hasRelic(b, 'nitro_canister') ? NITRO_BURST_MS : 0;
    b.spinUpShots = 0;
    b.spinIdleMs = 0;
    b.mineTrailPx = 0;
    b.restlessMs = 0;
    b.mineSlowMs = 0;
    b.mineSlowMaxMs = 0;

    // Every battle starts with at least the weapon's base ammo (+50% per Extended Magazine);
    // Bandolier adds one Ammo Crate refill (+40% base ammo, min 4) per stack.
    const extMagMult = 1 + getRelicStacks(b, 'extended_mag') * 0.5;
    const baseAmmo = Math.round(WEAPONS[b.subWeapon].ammoBase * extMagMult);
    b.specialAmmo = Math.min(maxAmmoFor(b.subWeapon, b), Math.max(b.specialAmmo, baseAmmo));
    const bandolierStacks = getRelicStacks(b, 'bandolier');
    if (bandolierStacks > 0) {
      b.specialAmmo = Math.min(
        maxAmmoFor(b.subWeapon, b),
        b.specialAmmo + ammoCookieRefillFor(b.subWeapon) * bandolierStacks
      );
    }

    const tank = engine.tanks.find((t) => t.isPlayer && t.playerNum === p.playerNum && !t.dead);
    if (tank) {
      tank.maxArmor = b.maxHull;
      tank.armor = Math.max(1, b.hull);
      tank.specialWeapon = b.subWeapon;
      tank.specialAmmo = b.specialAmmo;
      tank.auxItem = b.auxCores[0] ?? AuxItem.None;
      tank.speedLvl = 1;
      // Vanilla powerLvl (Rapid spread, Fire/Explose/Mine level) is driven by the sub-weapon level
      tank.powerLvl = b.subLevel;
    }
  }

  // Vault node: the variant drawn with the map places its treasure / guards / hazards
  if (isVault) getActiveVault(run)?.populate(engine, run);

  if (isBoss) {
    const boss = getBossBehavior(run.battleBossId);
    run.battleBossId = boss.spec.id;
    // Endless loops scale the boss beyond its home Act (+45% HP per Act past it)
    const hpMult =
      (1 + Math.max(0, run.act - actPoolOf(run.act)) * 0.45) *
      (run.protocol >= 2 ? 1.2 : 1) *
      (run.protocol >= 9 ? 1.25 : 1);
    boss.spawn({ engine, run }, hpMult);
  }

  if (isElite) {
    const eliteCount = run.act >= 2 ? 2 : 1;
    for (let i = 0; i < eliteCount; i++) {
      const archPool = run.act === 1 ? [7, 11, 13, 17] : [13, 15, 19, 23];
      const archId = archPool[engine.rng.random(archPool.length)];
      const sx = i === 0 ? 12 * TILE_SIZE : 28 * TILE_SIZE;
      const sy = 2 * TILE_SIZE;
      const tank = createEnemyTank(archId, sx, sy, DIFFICULTIES[engine.difficulty], engine.rng);
      promoteTankToElite(engine, run, tank);
      engine.tanks.push(tank);
    }
  }
}

export function promoteTankToElite(engine: GameEngine, run: RunState, tank: TankEntity): void {
  const affixCount = run.act >= 2 || run.protocol >= 5 ? 2 : 1;
  const affixes: EliteAffixId[] = [];
  for (let i = 0; i < affixCount; i++) {
    const avail = ELITE_AFFIX_LIST.filter((a) => !affixes.includes(a));
    if (avail.length === 0) break;
    affixes.push(avail[engine.rng.random(avail.length)]);
  }

  const baseScale = 1 + (run.act - 1) * 0.5 + (run.protocol >= 2 ? 0.15 : 0);
  const armorMult = affixes.includes('armored') ? 3.2 : 2.2;
  const hp = Math.max(6, Math.round(tank.maxArmor * armorMult * baseScale));
  tank.maxArmor = hp;
  tank.armor = hp;
  tank.isRed = true;
  if (affixes.includes('haste')) {
    tank.speedLvl = Math.min(4, tank.speedLvl + 2);
  }

  run.elites.push({
    tankId: tank.id,
    affixes,
    sapperCdMs: 3500,
    auraCdMs: 2500,
    maxHp: hp,
    shield: affixes.includes('aegis') ? { layers: 2, max: 2, regenMs: 0 } : undefined,
  });
}

/** Boss summons 2 escorts from the top spawn points every 20s (keeps pressure on during long fights) */
function updateBossSummons(engine: GameEngine, run: RunState, dt: number): void {
  if (engine.state !== 'playing' || engine.holdEnemyMs > 0) return;
  for (const bm of run.bosses) {
    bm.summonCdMs -= dt;
    if (bm.summonCdMs > 0) continue;
    bm.summonCdMs = Math.round(BOSS_SUMMON_INTERVAL_MS * (bm.enraged ? 0.75 : 1));
    const pool = run.act === 1 ? [0, 1, 4, 5] : run.act === 2 ? [4, 5, 8, 9] : [8, 9, 20, 21];
    for (const tx of [4, 36]) {
      const escort = createEnemyTank(
        pool[engine.rng.random(pool.length)],
        tx * TILE_SIZE,
        1 * TILE_SIZE,
        DIFFICULTIES[engine.difficulty],
        engine.rng
      );
      engine.tanks.push(escort);
    }
    const bossTank = engine.tanks.find((t) => t.id === bm.tankId && !t.dead);
    if (bossTank) {
      engine.spawnFloatingText('REINFORCEMENTS!', bossTank.x - 24, bossTank.y - 16, 'Text2', {
        kind: 'localized',
        en: 'REINFORCEMENTS!',
        zh: '敌军增援!',
      });
    }
  }
}

/** Called every 50Hz tick during playing/stage_out */
export function updateRoguelikeTick(engine: GameEngine, run: RunState, dt: number): void {
  if (!run.active || run.phase !== 'in_battle') return;

  // 1. Scrap Coins magnet & pickup
  updateScrapCoins(engine, run, dt);

  // 2. Survival Blitz timer & endless enemy pool top-up
  if (run.battleNodeType === 'blitz' && engine.state === 'playing') {
    run.battleSurvivalElapsedMs += dt;
    if (engine.enemyPool.length < 4) {
      for (let i = 0; i < 6; i++) {
        engine.enemyPool.push(engine.rng.random(Math.min(24, 8 + run.act * 6)));
      }
      engine.enemiesRemainingToSpawn = engine.enemyPool.length;
    }
  }

  // 3. Player passives & timers
  for (const pt of engine.tanks) {
    if (!pt.isPlayer || pt.dead || pt.spawnAnimMs > 0) continue;
    const b = buildForPlayerTank(run, pt);

    // Sync live hull/ammo back to build
    b.hull = pt.armor;
    b.specialAmmo = pt.specialAmmo;
    pt.powerLvl = b.subLevel;

    if (pt.speed === 0) {
      b.stillTimerMs = Math.min(2000, b.stillTimerMs + dt);
    } else {
      b.stillTimerMs = 0;
      b.distMovedPx += (pt.speed * dt) / 10000;
    }

    if ((b.speedBurstMs ?? 0) > 0) b.speedBurstMs = Math.max(0, (b.speedBurstMs ?? 0) - dt);

    if ((b.mineSlowMs ?? 0) > 0) {
      b.mineSlowMs = Math.max(0, (b.mineSlowMs ?? 0) - dt);
      if (b.mineSlowMs === 0) {
        b.mineSlowMaxMs = 0;
        if (pt.slowed) {
          pt.slowed = false;
          engine.spawnFloatingText('SPEED RESTORED', pt.x - 16, pt.y - 12, 'Text2', {
            kind: 'localized',
            en: 'SPEED RESTORED',
            zh: '移速恢复',
          });
        }
      }
    }

    // Sapper chassis passive: drop a free mine every 160px driven (no limit; skips occupied tiles)
    if (b.chassisId === 'sapper' && b.distMovedPx >= 160) {
      b.distMovedPx = 0;
      spawnPlayerMine(engine, run, pt.team, pt.id, pt.x, pt.y, Math.max(1, b.subWeapon === WeaponType.Mine ? b.subLevel : 1));
    }
    updateExpansionPassives(engine, run, pt, b, dt);

    // Aegis Dynamo: recharge 1 shield after SHIELD_REGEN_DELAY_MS without taking damage (-2s per extra stack)
    // Paused while enemies are EMP-frozen so EMP Capacitor + Dynamo cannot loop indefinitely
    const dynamo = getRelicStacks(b, 'shield_regenerator');
    if (dynamo > 0 && b.shield < b.maxShield && engine.state === 'playing' && engine.holdEnemyMs <= 0) {
      b.shieldRegenTimerMs += dt;
      if (b.shieldRegenTimerMs >= SHIELD_REGEN_DELAY_MS - (dynamo - 1) * SHIELD_REGEN_STACK_MS) {
        b.shieldRegenTimerMs = 0;
        b.shield = Math.min(b.maxShield, b.shield + 1);
        engine.spawnFloatingText('+1 SHIELD', pt.x, pt.y - 10, 'Text2', {
          kind: 'localized',
          en: '+1 SHIELD',
          zh: '+1 护盾',
        });
      }
    }

    if (hasRelic(b, 'auto_turret') && engine.state === 'playing' && engine.tickCount % SENTRY_TURRET_TICKS === 0) {
      fireSentryTurret(engine, pt);
    }
  }

  // 3b. Mine Lv3: landing launched enemies leave a ring of friendly fire
  for (const ft of engine.flyingTanks) {
    if (ft.dead || ft.tank.isPlayer || ft.attackerTeam <= 0) continue;
    const owner = getPlayerBuild(run, ft.attackerTeam as 1 | 2);
    if (owner.subWeapon !== WeaponType.Mine || owner.subLevel < 3) continue;
    if (ft.vz < 0 && ft.z + (ft.vz * dt) / 1000 <= 2) {
      const tx = Math.floor((ft.x + 16) / TILE_SIZE);
      const ty = Math.floor((ft.y + 16) / TILE_SIZE);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        engine.spawnFire(tx + dx, ty + dy, ft.attackerTeam, ft.attackerId, 1);
      }
    }
  }

  // 4. Boss Relic: Orbital Beacon (every 6s drops a fast telegraphed strike on a random enemy)
  if (anyPlayerHasRelic(engine, run, 'boss_orbital_strike') && engine.state === 'playing' && engine.tickCount % 300 === 150) {
    const enemies = engine.tanks.filter((t) => !t.isPlayer && !t.dead && t.spawnAnimMs <= 0);
    if (enemies.length > 0) {
      const target = enemies[engine.rng.random(enemies.length)];
      run.blasts.push({
        id: run.nextLocalId++,
        x: target.x + 16,
        y: target.y + 16,
        radiusPx: 44,
        timerMs: 650,
        maxTimerMs: 650,
        level: 3,
        team: 1,
        ownerId: engine.tanks.find((t) => t.isPlayer)?.id ?? 1,
        kind: 'airstrike',
      });
    }
  }

  updateBossSummons(engine, run, dt);
  updateEnemyShields(engine, run, dt);

  // 5b. Boss-specific 50Hz ticks (pylons, auras, hazards)
  for (const bm of run.bosses.slice()) getBossBehavior(bm.bossId).tick?.({ engine, run }, bm, dt);
  getActiveVault(run)?.tick?.(engine, run, dt);

  // 6. Elite affix passive ticks (Sapper mine laying, Commander aura)
  for (let i = run.elites.length - 1; i >= 0; i--) {
    const em = run.elites[i];
    const tank = engine.tanks.find((t) => t.id === em.tankId && !t.dead);
    if (!tank) {
      run.elites.splice(i, 1);
      continue;
    }
    if (tank.spawnAnimMs > 0 || engine.holdEnemyMs > 0) continue;

    if (em.affixes.includes('sapper')) {
      em.sapperCdMs -= dt;
      if (em.sapperCdMs <= 0) {
        em.sapperCdMs = 4600;
        const tx = Math.max(2, Math.min(MAP_COLS - 3, Math.round(tank.x / TILE_SIZE)));
        const ty = Math.max(2, Math.min(MAP_ROWS - 3, Math.round(tank.y / TILE_SIZE)));
        if (!engine.mines.some((m) => !m.dead && m.tileX === tx && m.tileY === ty)) {
          engine.mines.push({
            id: run.nextLocalId++ + 700000,
            tileX: tx,
            tileY: ty,
            x: tx * TILE_SIZE + 8,
            y: ty * TILE_SIZE + 8,
            team: 0,
            ownerId: tank.id,
            level: Math.min(2, run.act),
            life: 3,
            armMs: 400,
            alpha: 0.9,
            animPhase: 0,
            dead: false,
          });
        }
      }
    }

    if (em.affixes.includes('commander')) {
      em.auraCdMs -= dt;
      if (em.auraCdMs <= 0) {
        em.auraCdMs = 3500;
        for (const ally of engine.tanks) {
          if (ally.isPlayer || ally.dead || ally.id === tank.id) continue;
          const d = Math.hypot(ally.x - tank.x, ally.y - tank.y);
          if (d <= 96) {
            ally.armor = Math.min(ally.maxArmor + 1, ally.armor + 1);
          }
        }
      }
    }
  }

  // 8. Update Pending Telegraph Blasts (Volatile Elites, Boss Airstrikes, Orbital Strikes)
  for (let i = run.blasts.length - 1; i >= 0; i--) {
    const bl = run.blasts[i];
    bl.timerMs -= dt;
    if (bl.timerMs <= 0) {
      run.blasts.splice(i, 1);
      engine.spawnExplosion(bl.x, bl.y, bl.team, bl.ownerId, bl.level);
      engine.playSfx('ExploseShort1');
    }
  }

  // 8b. Delayed main-cannon follow-up shells
  updatePendingVolleys(engine, run, dt);

  // 9. Update Boss Sniper Laser Telegraphs
  for (let i = run.lasers.length - 1; i >= 0; i--) {
    const ls = run.lasers[i];
    ls.timerMs -= dt;
    const owner = engine.tanks.find((t) => t.id === ls.ownerId && !t.dead);
    if (!owner) {
      run.lasers.splice(i, 1);
      continue;
    }
    ls.x = owner.x + 16;
    ls.y = owner.y + 16;
    if (ls.timerMs <= 0) {
      run.lasers.splice(i, 1);
      // Fire hyper-velocity piercing AP railgun bolt!
      engine.spawnBullet({
        weapon: WeaponType.Armor,
        dir: ls.dir as Direction,
        team: 0,
        ownerId: owner.id,
        x: owner.x + 8,
        y: owner.y + 8,
        life: 12,
        speed: 13500,
        maxSpeed: 13500,
        lifetimeMs: 2500,
      });
      engine.playSfx('S_Armor');
    }
  }
}

/** Px tolerance for "same row / column" when a hunter lines up a shot (tanks are 32px wide) */
const HUNTER_ALIGN_PX = 12;
/** Control ticks (25Hz) a hunter keeps a sidestep heading after being blocked by another tank */
const HUNTER_DETOUR_TICKS = 10;
/** Path cost of a 2x2 step: open ground vs. a destructible wall the hunter has to shoot through */
const HUNTER_STEP_COST = 1;
const HUNTER_WALL_COST = 6;
const HUNTER_UNREACHABLE = 1 << 30;

/**
 * Weighted BFS distance field (tank 2x2 footprint, internal tile coords) toward a target tile.
 * Iron / crystal / water / border are impassable; bricks & concrete cost extra (hunters shoot them).
 * Recomputed once per tick per target from the live map, so it is deterministic across lockstep peers.
 */
const hunterFieldCache = new WeakMap<GameEngine, { tick: number; fields: Map<number, Int32Array> }>();

function getHunterField(engine: GameEngine, targetTx: number, targetTy: number): Int32Array {
  let cache = hunterFieldCache.get(engine);
  if (!cache || cache.tick !== engine.tickCount) {
    cache = { tick: engine.tickCount, fields: new Map() };
    hunterFieldCache.set(engine, cache);
  }
  const key = targetTy * MAP_COLS + targetTx;
  const cached = cache.fields.get(key);
  if (cached) return cached;

  const map = engine.map;
  const stepCost = (tx: number, ty: number): number => {
    if (tx < 1 || ty < 1 || tx > MAP_COLS - 3 || ty > MAP_ROWS - 3) return -1;
    let wall = false;
    for (let oy = 0; oy <= 1; oy++) {
      for (let ox = 0; ox <= 1; ox++) {
        const t1 = map.get1(tx + ox, ty + oy);
        const t0 = map.get0(tx + ox, ty + oy);
        if (t1 >= 56 || (t0 >= 4 && t0 <= 7)) return -1;
        if (t1 >= 24) wall = true;
      }
    }
    return wall ? HUNTER_WALL_COST : HUNTER_STEP_COST;
  };

  const field = new Int32Array(MAP_COLS * MAP_ROWS).fill(HUNTER_UNREACHABLE);
  // Bucket queue (Dial's algorithm): step costs are small integers
  const buckets: number[][] = [[key]];
  field[key] = 0;
  for (let d = 0; d < buckets.length; d++) {
    const bucket = buckets[d];
    if (!bucket) continue;
    for (let i = 0; i < bucket.length; i++) {
      const idx = bucket[i];
      if (field[idx] !== d) continue;
      const cx = idx % MAP_COLS;
      const cy = (idx - cx) / MAP_COLS;
      for (let dir = 0; dir < 4; dir++) {
        const nx = cx + DIR_DX[dir];
        const ny = cy + DIR_DY[dir];
        const cost = stepCost(nx, ny);
        if (cost < 0) continue;
        const nIdx = ny * MAP_COLS + nx;
        const nd = d + cost;
        if (nd < field[nIdx]) {
          field[nIdx] = nd;
          (buckets[nd] ??= []).push(nIdx);
        }
      }
    }
  }
  cache.fields.set(key, field);
  return field;
}

/**
 * Survival Blitz hunter AI (replaces vanilla wander / flag-seeking via beforeEnemyAiControl):
 * follows a path field to the nearest player (blasting through bricks on the way) and turns to
 * fire as soon as it shares a row or column with its target.
 * `aiTickCounter` (unused once vanilla control is cancelled) holds the remaining sidestep ticks.
 */
export function runHunterAiControl(engine: GameEngine, tank: TankEntity): void {
  const target = getNearestPlayer(engine, tank.x, tank.y);
  if (!target) {
    engine.commandTank(tank, 4);
    return;
  }
  const dx = target.x - tank.x;
  const dy = target.y - tank.y;
  const alignedCol = Math.abs(dx) <= HUNTER_ALIGN_PX;
  const alignedRow = Math.abs(dy) <= HUNTER_ALIGN_PX;
  const horiz: Direction = dx >= 0 ? Direction.Right : Direction.Left;
  const vert: Direction = dy >= 0 ? Direction.Down : Direction.Up;

  const tx = Math.round(tank.x / TILE_SIZE);
  const ty = Math.round(tank.y / TILE_SIZE);
  const field = getHunterField(engine, Math.round(target.x / TILE_SIZE), Math.round(target.y / TILE_SIZE));
  const at = (x: number, y: number) =>
    x < 0 || y < 0 || x >= MAP_COLS || y >= MAP_ROWS ? HUNTER_UNREACHABLE : field[y * MAP_COLS + x];

  const blocked = tank.speed === 0 && tank.dir === tank.aiMoveDir;
  // Only re-steer once the tank has reached the next tile boundary (same rule as vanilla 0x494d7c)
  const readyToSteer =
    tank.speed === 0 ||
    (tank.dir === Direction.Up && ty * TILE_SIZE <= tank.y) ||
    (tank.dir === Direction.Right && tx * TILE_SIZE >= tank.x) ||
    (tank.dir === Direction.Down && ty * TILE_SIZE >= tank.y) ||
    (tank.dir === Direction.Left && tx * TILE_SIZE <= tank.x);

  let desired: Direction | 4 = tank.aiMoveDir;
  if (alignedCol || alignedRow) {
    // Lined up: turn to face the target (and fire below)
    desired = alignedCol ? vert : horiz;
    tank.aiTickCounter = 0;
  } else if (tank.aiTickCounter > 0 && !blocked) {
    tank.aiTickCounter--;
  } else if (readyToSteer) {
    let best = at(tx, ty);
    let bestDir: Direction | 4 = 4;
    for (let d = 0; d < 4; d++) {
      const nd = at(tx + DIR_DX[d], ty + DIR_DY[d]);
      if (nd < best || (nd === best && bestDir !== 4 && engine.rng.random(2) === 0)) {
        best = nd;
        bestDir = d as Direction;
      }
    }
    desired = bestDir === 4 ? (Math.abs(dx) >= Math.abs(dy) ? horiz : vert) : bestDir;
    if (blocked && desired === tank.dir && !map2x2HasWall(engine, tx + DIR_DX[desired], ty + DIR_DY[desired])) {
      // Blocked by another tank: sidestep for a moment
      desired = ((tank.dir + (engine.rng.random(2) === 0 ? 1 : 3)) & 3) as Direction;
      tank.aiTickCounter = HUNTER_DETOUR_TICKS;
    }
  }
  tank.aiMoveDir = desired;
  engine.commandTank(tank, desired);

  // Fire when lined up (facing the target) or when a destructible wall blocks the path
  const facingTarget = (alignedCol && tank.dir === vert) || (alignedRow && tank.dir === horiz);
  const wallInFront = map2x2HasWall(engine, tx + DIR_DX[tank.dir], ty + DIR_DY[tank.dir]);
  if ((facingTarget || (wallInFront && tank.dir === desired)) && tank.fireCooldownMs <= 0 && engine.rng.random(100) < 60) {
    const special = tank.specialAmmo > 0 && facingTarget && engine.rng.random(4) === 0;
    engine.tryFireWeapon(tank, special ? tank.specialWeapon : WeaponType.Normal);
  }
}

function map2x2HasWall(engine: GameEngine, tx: number, ty: number): boolean {
  for (let oy = 0; oy <= 1; oy++) {
    for (let ox = 0; ox <= 1; ox++) {
      const t1 = engine.map.get1(tx + ox, ty + oy);
      if (t1 >= 24 && t1 < 56) return true;
    }
  }
  return false;
}

/** Nitro Canister: battle-start speed burst (shares the Adrenaline Injector timer) */
export const NITRO_BURST_MS = 4000;
/** Tempest chassis: the spin-up resets after this long without a main-cannon shot */
export const TEMPEST_IDLE_RESET_MS = 1000;
/** Trail Dispenser: px driven per free mine (15 tiles) */
export const TRAIL_DISPENSER_PX = 15 * TILE_SIZE;
/** Ammo Printer (Boss): ticks per +1 sub-weapon ammo (2s) */
export const AMMO_PRINTER_TICKS = 100;
/** Afterburner (Boss): ticks between flames dropped while moving */
export const AFTERBURNER_TICKS = 8;
/** Restless Engine (cursed): ms of idling that cost 1 Hull */
export const RESTLESS_IDLE_MS = 3000;
/** Shell Recycler: every Nth main-cannon shot restores ammo; Hair Trigger: every Nth shot misfires */
export const SHELL_RECYCLER_EVERY = 6;
export const HAIR_TRIGGER_EVERY = 8;
/** Leech Rounds (Boss): every Nth kill this run repairs 1 Hull */
export const LEECH_ROUNDS_EVERY = 12;
/** Momentum Barrier: every Nth combo step recharges 1 Shield */
export const MOMENTUM_BARRIER_EVERY = 3;
/** Buddy Beacon: Gold per partner kill per stack */
export const BUDDY_BEACON_GOLD = 3;
/** Interest Ledger: % of current Gold paid after a won battle, capped */
export const INTEREST_PCT = 10;
export const INTEREST_MAX = 30;
/** Vanilla combo window (0x498dac) that Streak Banner / Berserker Chip rescale */
const COMBO_WINDOW_MS = 3600;

/** Per-tick passives of expansion chassis / relics (Tempest spin-up, mine trail, afterburner, ammo printer, restless engine) */
function updateExpansionPassives(engine: GameEngine, run: RunState, pt: TankEntity, b: PlayerBuildState, dt: number): void {
  if (b.chassisId === 'tempest') {
    b.spinIdleMs = Math.min(TEMPEST_IDLE_RESET_MS, (b.spinIdleMs ?? 0) + dt);
    if (b.spinIdleMs >= TEMPEST_IDLE_RESET_MS) b.spinUpShots = 0;
  }
  const playing = engine.state === 'playing';
  const moved = pt.speed > 0 ? (pt.speed * dt) / 10000 : 0;

  if (hasRelic(b, 'trail_dispenser')) {
    b.mineTrailPx = (b.mineTrailPx ?? 0) + moved;
    if (b.mineTrailPx >= TRAIL_DISPENSER_PX) {
      b.mineTrailPx = 0;
      spawnPlayerMine(engine, run, pt.team, pt.id, pt.x, pt.y, Math.max(1, b.subWeapon === WeaponType.Mine ? b.subLevel : 1));
    }
  }

  if (hasRelic(b, 'boss_afterburner') && playing && moved > 0 && engine.tickCount % AFTERBURNER_TICKS === 0) {
    const tx = Math.floor((pt.x + 16) / TILE_SIZE) - DIR_DX[pt.dir] * 2;
    const ty = Math.floor((pt.y + 16) / TILE_SIZE) - DIR_DY[pt.dir] * 2;
    engine.spawnFire(tx, ty, pt.team, pt.id, 0);
  }

  if (hasRelic(b, 'boss_ammo_printer') && playing && engine.tickCount % AMMO_PRINTER_TICKS === 0) {
    pt.specialAmmo = Math.min(maxAmmoFor(b.subWeapon, b), pt.specialAmmo + 1);
    b.specialAmmo = pt.specialAmmo;
  }

  if (hasRelic(b, 'cursed_restless_engine') && playing) {
    b.restlessMs = pt.speed === 0 ? (b.restlessMs ?? 0) + dt : 0;
    if (b.restlessMs >= RESTLESS_IDLE_MS) {
      b.restlessMs = 0;
      if (pt.armor > 1) {
        pt.armor -= 1;
        b.hull = pt.armor;
        run.battlePerfect = false;
        engine.spawnFloatingText('-1 HULL', pt.x, pt.y - 10, 'Text2', { kind: 'localized', en: '-1 HULL', zh: '-1 车体' });
      }
    }
  }
}

/** Tempest: spin-up stops counting once the reload bonus is maxed */
const TEMPEST_MAX_SPIN_SHOTS = 6;
/** Berserker Chip (Boss): main-cannon damage bonus at this combo */
export const BERSERKER_COMBO = 3;
const BERSERKER_DAMAGE = 2;

/** Combo window after a kill: Streak Banner +50% per stack, Berserker Chip -25% */
export function getComboWindowMs(b: PlayerBuildState): number {
  const mult = (1 + getRelicStacks(b, 'streak_banner') * 0.5) * (hasRelic(b, 'boss_berserker_chip') ? 0.75 : 1);
  return Math.round(COMBO_WINDOW_MS * mult);
}

/** Double-Tap Trigger: every Nth main-cannon shot repeats after a short delay (every 3rd at 2 stacks) */
export const DOUBLE_TAP_EVERY = 4;
const DOUBLE_TAP_DELAY_MS = 120;
/** Pressure Chamber: every Nth main-cannon shot gets +1 damage per stack */
export const PRESSURE_CHAMBER_EVERY = 3;
/** Salvo Core: the extra shell follows the volley's first shell after this delay */
const SALVO_DELAY_MS = 80;

/** Sentry Turret: hits the nearest live enemy in range (no line of sight needed) */
function fireSentryTurret(engine: GameEngine, pt: TankEntity): void {
  let best: TankEntity | null = null;
  let bestDist = SENTRY_TURRET_RANGE_PX;
  for (const e of engine.tanks) {
    if (e.isPlayer || e.dead || e.spawnAnimMs > 0) continue;
    const d = Math.hypot(e.x - pt.x, e.y - pt.y);
    if (d <= bestDist) {
      bestDist = d;
      best = e;
    }
  }
  if (!best) return;
  engine.spawnFx('_B_16', best.x + 16, best.y + 16);
  engine.playSfx('S_Normal');
  engine.damageTank(best, SENTRY_TURRET_DAMAGE, pt.team, pt.id, true);
}

/**
 * Places a main-cannon shell at the barrel center plus a perpendicular offset (same formula as the
 * vanilla muzzle at 0x4934e3: x += dy * off, y += dx * off).
 */
function placeAtMuzzle(tank: TankEntity, bullet: { x: number; y: number; dir: Direction }, off: number): void {
  const dx = DIR_DX[bullet.dir];
  const dy = DIR_DY[bullet.dir];
  bullet.x = tank.x + (dx + 1) * 8 + dy * off;
  bullet.y = tank.y + (dy + 1) * 8 + dx * off;
}

function fireMainShell(engine: GameEngine, tank: TankEntity, v: PendingVolley): void {
  const shell = engine.spawnBullet({
    weapon: WeaponType.Normal,
    dir: tank.dir,
    team: tank.team,
    ownerId: tank.id,
    x: 0,
    y: 0,
    life: v.life,
    speed: v.speed,
    accel: v.accel,
    maxSpeed: v.maxSpeed,
    lifetimeMs: v.lifetimeMs,
    perpSpread: v.spread,
  });
  placeAtMuzzle(tank, shell, v.offsetPx);
}

/** Fires due follow-up shells (Twin Lv3 ripple, Double-Tap) from the tank's current barrel */
function updatePendingVolleys(engine: GameEngine, run: RunState, dt: number): void {
  for (let i = run.volleys.length - 1; i >= 0; i--) {
    const v = run.volleys[i];
    v.timerMs -= dt;
    if (v.timerMs > 0) continue;
    run.volleys.splice(i, 1);
    const tank = engine.tanks.find((t) => t.id === v.ownerId && !t.dead);
    if (!tank || engine.state !== 'playing') continue;
    fireMainShell(engine, tank, v);
    engine.playSfx('S_Normal');
  }
}

/**
 * Main-cannon firing patterns (muzzle sway, multi-shell volleys, ripple fire, fans) and
 * Rapid Lv3 angled tracers. The engine's shell becomes the volley's first shell.
 */
export function handleAfterBulletSpawn(
  engine: GameEngine,
  run: RunState,
  tank: TankEntity,
  bulletId: number,
  weapon: WeaponType
): void {
  if (!tank.isPlayer) return;
  const b = buildForPlayerTank(run, tank);
  const main = engine.bullets.find((x) => x.id === bulletId);
  if (!main) return;

  if (weapon === WeaponType.Normal) {
    const p = getMainGunProfile(b.mainGun, b.mainLevel);
    const shot = b.mainShotCount;
    b.mainShotCount = (shot + 1) & 0xffff;
    // Tempest spin-up counts every trigger pull (even a misfire keeps the barrels turning)
    if (b.chassisId === 'tempest') {
      b.spinUpShots = Math.min(TEMPEST_MAX_SPIN_SHOTS, (b.spinUpShots ?? 0) + 1);
      b.spinIdleMs = 0;
    }
    if (hasRelic(b, 'cursed_hair_trigger') && (shot + 1) % HAIR_TRIGGER_EVERY === 0) {
      main.dead = true;
      engine.spawnFloatingText('MISFIRE', tank.x, tank.y - 10, 'Text2', { kind: 'localized', en: 'MISFIRE', zh: '哑火' });
      return;
    }
    const recycler = getRelicStacks(b, 'shell_recycler');
    if (recycler > 0 && (shot + 1) % SHELL_RECYCLER_EVERY === 0) {
      tank.specialAmmo = Math.min(maxAmmoFor(b.subWeapon, b), tank.specialAmmo + recycler);
      b.specialAmmo = tank.specialAmmo;
    }
    if (hasRelic(b, 'boss_berserker_chip') && (engine.players[b.playerNum - 1]?.combos ?? 0) >= BERSERKER_COMBO) {
      main.life += BERSERKER_DAMAGE;
    }
    const pressure = getRelicStacks(b, 'pressure_chamber');
    if (pressure > 0 && (shot + 1) % PRESSURE_CHAMBER_EVERY === 0) main.life += pressure;
    // Muzzle sway follows the main gun (vanilla ties it to powerLvl, which is the sub-weapon level here)
    const sway = getMuzzleSway(p.muzzle, shot);
    const base = { life: main.life, speed: main.speed, accel: main.accel, maxSpeed: main.maxSpeed, lifetimeMs: main.lifetimeMs };

    p.shells.forEach((s, i) => {
      const offsetPx = s.off + sway.off;
      const spread = s.spread + sway.spread;
      if (i === 0) {
        placeAtMuzzle(tank, main, offsetPx);
        main.perpSpread = spread;
      } else if (s.delayMs > 0) {
        run.volleys.push({ ownerId: tank.id, timerMs: s.delayMs, offsetPx, spread, ...base });
      } else {
        fireMainShell(engine, tank, { ownerId: tank.id, timerMs: 0, offsetPx, spread, ...base });
      }
    });

    if (hasRelic(b, 'salvo_core')) {
      const s0 = p.shells[0];
      run.volleys.push({ ownerId: tank.id, timerMs: SALVO_DELAY_MS + s0.delayMs, offsetPx: s0.off + sway.off, spread: s0.spread + sway.spread, ...base });
    }

    const tapEvery = getRelicStacks(b, 'double_tap') >= 2 ? DOUBLE_TAP_EVERY - 1 : DOUBLE_TAP_EVERY;
    if (hasRelic(b, 'double_tap') && (shot + 1) % tapEvery === 0) {
      for (const s of p.shells) {
        run.volleys.push({
          ownerId: tank.id,
          timerMs: DOUBLE_TAP_DELAY_MS + s.delayMs,
          offsetPx: s.off - sway.off,
          spread: s.spread - sway.spread,
          ...base,
        });
      }
    }
    return;
  }

  if (weapon === WeaponType.Rapid && b.subLevel >= 3) {
    for (const sp of [-2, 2]) {
      engine.spawnBullet({
        weapon,
        dir: main.dir,
        team: main.team,
        ownerId: main.ownerId,
        x: main.x,
        y: main.y,
        powerLvl: main.powerLvl,
        life: main.life,
        speed: main.speed,
        maxSpeed: main.maxSpeed,
        lifetimeMs: main.lifetimeMs,
        perpSpread: sp,
      });
    }
  }
}

/**
 * Main-cannon wall hits: Breacher Warhead smashes brick for free, Railgun Lv3 passes through breakable
 * walls, Ricochet guns / Ricochet Alloy reverse the shell. Returns true to cancel the wall's life cost.
 */
export function handleBulletHitWall(
  engine: GameEngine,
  run: RunState,
  bullet: { id: number; team: number; ownerId: number; weapon: WeaponType; dir: Direction; x: number; y: number; life: number },
  hitTiles: readonly (readonly [number, number])[],
  maxWallCost = 0
): boolean {
  if (bullet.team <= 0 || bullet.weapon !== WeaponType.Normal) return false;
  const owner = engine.tanks.find((t) => t.id === bullet.ownerId && t.isPlayer);
  if (!owner) return false;
  const b = buildForPlayerTank(run, owner);
  const p = getMainGunProfile(b.mainGun, b.mainLevel);
  // Breacher Warhead: chipped brick (24..39) is cleared outright and the shell flies on at full damage.
  // Brick costs at most 2 life (full brick at life > 1), so a higher cost means concrete/iron was hit.
  if (hasRelic(b, 'breacher_warhead') && maxWallCost <= 2) {
    for (const [tx, ty] of hitTiles) {
      const t = engine.map.get1(tx, ty);
      if (t >= 24 && t < 40) engine.map.set1(tx, ty, -1);
    }
    if (hitTiles.every(([tx, ty]) => engine.map.get1(tx, ty) < 24)) return true;
  }
  // Railgun Lv3 tunnels on once the hit brick / concrete is destroyed, losing 1 damage per wall
  // (iron & walls that survived the hit still stop it)
  if (p.wallPierce && bullet.life > 1 && hitTiles.every(([tx, ty]) => engine.map.get1(tx, ty) < 24)) {
    bullet.life -= 1;
    return true;
  }
  const maxBounces = p.bounces + getRelicStacks(b, 'ricochet_alloy') + (hasRelic(b, 'boss_pinball') ? PINBALL_BOUNCES : 0);
  if (maxBounces <= 0) return false;

  const key = String(bullet.id);
  const used = run.ricochetCounts[key] ?? 0;
  if (used >= maxBounces) return false;

  run.ricochetCounts[key] = used + 1;
  const intoWall = bullet.dir;
  bullet.dir = ((bullet.dir + 2) & 3) as Direction;
  // Seeker Ricochet: leave the wall along the axis that points most toward the nearest enemy
  if (hasRelic(b, 'ricochet_seeker')) {
    const target = nearestEnemy(engine, bullet.x + 8, bullet.y + 8);
    if (target) {
      const dx = target.x + 16 - (bullet.x + 8);
      const dy = target.y + 16 - (bullet.y + 8);
      const seek = (Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? Direction.Right : Direction.Left) : dy >= 0 ? Direction.Down : Direction.Up) as Direction;
      if (seek !== intoWall) bullet.dir = seek;
    }
  }
  bullet.x += DIR_DX[bullet.dir] * 6;
  bullet.y += DIR_DY[bullet.dir] * 6;
  if (hasRelic(b, 'rubber_shells')) bullet.life += 1;
  // Splinter Ricochet: each bounce of an original shell splits one sideways shell (splinters never split again)
  const splitKey = `split:${bullet.id}`;
  if (hasRelic(b, 'splinter_ricochet') && b.mainGun === 'ricochet' && !run.ricochetCounts[splitKey]) {
    const full = engine.bullets.find((x) => x.id === bullet.id);
    if (full) {
      const side = ((bullet.dir + (used % 2 === 0 ? 1 : 3)) & 3) as Direction;
      const splinter = engine.spawnBullet({
        weapon: WeaponType.Normal,
        dir: side,
        team: bullet.team,
        ownerId: bullet.ownerId,
        x: bullet.x,
        y: bullet.y,
        life: Math.max(1, bullet.life - 1),
        speed: full.speed,
        accel: full.accel,
        maxSpeed: full.maxSpeed,
        lifetimeMs: full.lifetimeMs,
      });
      run.ricochetCounts[`split:${splinter.id}`] = 1;
      run.ricochetCounts[String(splinter.id)] = maxBounces;
    }
  }
  engine.playSfx('HitWall');
  return true;
}

/** Pinball Core (Boss): extra main-cannon bounces */
export const PINBALL_BOUNCES = 3;

function nearestEnemy(engine: GameEngine, px: number, py: number): TankEntity | null {
  let best: TankEntity | null = null;
  let bestDist = Infinity;
  for (const e of engine.tanks) {
    if (e.isPlayer || e.dead || e.spawnAnimMs > 0) continue;
    const d = Math.hypot(e.x + 16 - px, e.y + 16 - py);
    if (d < bestDist) {
      bestDist = d;
      best = e;
    }
  }
  return best;
}

/** Impact effects: Incendiary Tip, Fire Lv3, AP Lv3 shockwave, Explose Lv3 echo blast */
export function handleBulletKill(
  engine: GameEngine,
  run: RunState,
  bullet: { id: number; team: number; ownerId: number; weapon: WeaponType; x: number; y: number; powerLvl: number }
): void {
  delete run.ricochetCounts[String(bullet.id)];
  delete run.ricochetCounts[`split:${bullet.id}`];
  if (bullet.team <= 0) return;

  const owner = engine.tanks.find((t) => t.id === bullet.ownerId && t.isPlayer);
  if (!owner) return;
  const b = buildForPlayerTank(run, owner);
  const tx = Math.floor((bullet.x + 8) / TILE_SIZE);
  const ty = Math.floor((bullet.y + 8) / TILE_SIZE);

  if (bullet.weapon === WeaponType.Normal && hasRelic(b, 'incendiary_tip')) {
    engine.spawnFire(tx, ty, bullet.team, bullet.ownerId, 1);
  }

  if (b.subLevel < 3) return;

  if (bullet.weapon === WeaponType.Explose) {
    run.blasts.push({
      id: run.nextLocalId++,
      x: bullet.x + 8,
      y: bullet.y + 8,
      radiusPx: 36,
      timerMs: 350,
      maxTimerMs: 350,
      level: 1,
      team: bullet.team,
      ownerId: bullet.ownerId,
      kind: 'airstrike',
    });
  } else if (bullet.weapon === WeaponType.Fire || bullet.weapon === WeaponType.Armor) {
    engine.spawnExplosion(bullet.x + 8, bullet.y + 8, bullet.team, bullet.ownerId, 1);
  }
}

/** Kill rewards, Elite/Boss death triggers, ammo regen & on-kill relics */
export function handleRoguelikeTankKilled(
  engine: GameEngine,
  run: RunState,
  tank: TankEntity,
  attackerTeam: number,
  attackerId: number
): void {
  if (tank.isPlayer) return;

  run.stats.kills += 1;

  const eliteIdx = run.elites.findIndex((e) => e.tankId === tank.id);
  const eliteMeta = eliteIdx >= 0 ? run.elites[eliteIdx] : null;
  if (eliteMeta) {
    run.elites.splice(eliteIdx, 1);
    run.stats.elitesKilled += 1;
    if (eliteMeta.affixes.includes('volatile')) {
      run.blasts.push({
        id: run.nextLocalId++,
        x: tank.x + 16,
        y: tank.y + 16,
        radiusPx: 48,
        timerMs: 950,
        maxTimerMs: 950,
        level: 2,
        team: -1, // Neutral blast hurts everyone!
        ownerId: tank.id,
        kind: 'volatile',
      });
    }
    if (eliteMeta.affixes.includes('splitter')) {
      for (const ox of [-16, 16]) {
        const scout = createEnemyTank(
          4,
          Math.max(16, Math.min(608, tank.x + ox)),
          tank.y,
          DIFFICULTIES[engine.difficulty],
          engine.rng
        );
        scout.spawnAnimMs = 200;
        scout.armor = 1;
        scout.maxArmor = 1;
        engine.tanks.push(scout);
      }
    }
  }

  const bossIdx = run.bosses.findIndex((b) => b.tankId === tank.id);
  const bossMeta = bossIdx >= 0 ? run.bosses[bossIdx] : null;
  if (bossMeta) {
    run.bosses.splice(bossIdx, 1);
    if (run.bosses.length === 0) {
      run.stats.bossesKilled += 1;
      engine.spawnFloatingText('BOSS DEFEATED!', tank.x - 24, tank.y - 16, 'Text', {
        kind: 'localized',
        en: 'BOSS DEFEATED!',
        zh: '战区首领已击毁!',
      });
      for (const e of engine.tanks) {
        if (!e.isPlayer && !e.dead && e.id !== tank.id) {
          e.dead = true;
          engine.spawnFx('_B_48', e.x + 16, e.y + 16);
        }
      }
      engine.enemyPool = [];
      engine.enemiesRemainingToSpawn = 0;
    } else {
      getBossBehavior(bossMeta.bossId).onPartKilled?.({ engine, run }, bossMeta, tank);
    }
  }

  if (attackerTeam !== 1 && attackerTeam !== 2) {
    // Kills by neutral sources (volatile blasts) still drop base gold
    spawnScrapCoin(run, tank.x + 16, tank.y + 16, bossMeta ? GOLD_PER_KILL.boss : eliteMeta ? GOLD_PER_KILL.elite : tank.isRed ? GOLD_PER_KILL.red : GOLD_PER_KILL.normal);
    return;
  }

  const b = getPlayerBuild(run, attackerTeam);
  if (hasRelic(b, 'adrenaline_injector')) b.speedBurstMs = 3000;
  const redGold = GOLD_PER_KILL.red * (1 + getRelicStacks(b, 'bounty_ledger'));
  const bigGoldMult = hasRelic(b, 'tax_collector') ? 2 : 1;
  let baseGold = bossMeta ? GOLD_PER_KILL.boss * bigGoldMult : eliteMeta ? GOLD_PER_KILL.elite * bigGoldMult : tank.isRed ? redGold : GOLD_PER_KILL.normal;
  const combos = engine.players[attackerTeam - 1]?.combos ?? 0;
  if (hasRelic(b, 'streak_bounty') && combos >= 3) baseGold = Math.round(baseGold * 1.5);
  spawnScrapCoin(run, tank.x + 16, tank.y + 16, baseGold, attackerTeam);
  if (hasRelic(b, 'cursed_gamblers_die')) run.coins[run.coins.length - 1].lifeMs /= 2;
  applyExpansionKillEffects(engine, run, b, attackerTeam, combos);

  const attackerTank = engine.tanks.find((t) => t.id === attackerId && !t.dead);
  const stats = computeEffectiveBuildStats(run, b, engine, attackerTank);

  // Autoloader: any kill finishes the current reload (Rail Capacitor: Railgun kills only)
  const reloadOnKill = hasRelic(b, 'autoloader') || (hasRelic(b, 'rail_capacitor') && b.mainGun === 'railgun');
  if (attackerTank && reloadOnKill && attackerTank.fireCooldownMs > 0) attackerTank.fireCooldownMs = 0;

  if (attackerTank && stats.ammoRegenPerKill > 0) {
    attackerTank.specialAmmo = Math.min(maxAmmoFor(b.subWeapon, b), attackerTank.specialAmmo + stats.ammoRegenPerKill);
    b.specialAmmo = attackerTank.specialAmmo;
  }

  if (eliteMeta && hasRelic(b, 'salvage_plating') && attackerTank) {
    const healed = repairHull(b, getRelicStacks(b, 'salvage_plating'));
    if (healed > 0) {
      attackerTank.armor = b.hull;
      engine.spawnFloatingText(`+${healed} HULL`, attackerTank.x, attackerTank.y - 14, 'Text2', {
        kind: 'localized',
        en: `+${healed} HULL`,
        zh: `+${healed} 车体`,
      });
    }
  }

  const cx = tank.x + 16;
  const cy = tank.y + 16;
  // The killing shell is still alive when onTankKilled fires (life is deducted after damage).
  // Main-cannon kills = a Normal shell of the attacker overlapping the wreck; everything else
  // (special shells, blasts, fire, mines) counts as a sub-weapon kill.
  const killedByMain = engine.bullets.some(
    (bl) =>
      !bl.dead &&
      bl.ownerId === attackerId &&
      bl.weapon === WeaponType.Normal &&
      Math.abs(bl.x + 8 - cx) <= 24 &&
      Math.abs(bl.y + 8 - cy) <= 24
  );

  if (killedByMain && hasRelic(b, 'explosive_fuse')) {
    engine.spawnExplosion(cx, cy, attackerTeam, attackerId, 0);
  }

  if (!killedByMain && hasRelic(b, 'shrapnel_pierce')) {
    const dirs = getRelicStacks(b, 'shrapnel_pierce') >= 2
      ? [Direction.Up, Direction.Right, Direction.Down, Direction.Left]
      : [Direction.Left, Direction.Right];
    for (const d of dirs) {
      engine.spawnBullet({
        weapon: WeaponType.Rapid,
        dir: d,
        team: attackerTeam,
        ownerId: attackerId,
        x: tank.x + 8,
        y: tank.y + 8,
        life: 1,
        speed: 9000,
        lifetimeMs: 900,
      });
    }
  }

  if (hasRelic(b, 'pyro_detonator')) {
    const tx = Math.floor(cx / TILE_SIZE);
    const ty = Math.floor(cy / TILE_SIZE);
    const nearFire = engine.fires.some(
      (f) => !f.dead && Math.abs(f.tileX - tx) <= 2 && Math.abs(f.tileY - ty) <= 2
    );
    if (nearFire) engine.spawnExplosion(cx, cy, attackerTeam, attackerId, 1);
  }

  // Seismic Detonator: every 5th / 4th / 3rd kill at 1 / 2 / 3 stacks
  const seismic = getRelicStacks(b, 'mine_magnetizer');
  if (seismic > 0 && run.stats.kills % (6 - seismic) === 0) {
    spawnPlayerMine(engine, run, attackerTeam, attackerId, tank.x, tank.y, 2);
  }

  // Minelord Charter: every 2nd kill leaves a mine on the wreck
  if (hasRelic(b, 'boss_minelord') && run.stats.kills % 2 === 0) {
    spawnPlayerMine(engine, run, attackerTeam, attackerId, tank.x, tank.y, Math.max(1, b.subWeapon === WeaponType.Mine ? b.subLevel : 1));
  }
}

/** On-kill expansion relics that don't depend on the killing weapon (combo window, shields, hull, partner gold) */
function applyExpansionKillEffects(engine: GameEngine, run: RunState, b: PlayerBuildState, attackerTeam: 1 | 2, combos: number): void {
  const profile = engine.players[attackerTeam - 1];
  // Vanilla sets a 3.6s combo window right before onTankKilled; Streak Banner / Berserker Chip rescale it
  if (profile && (hasRelic(b, 'streak_banner') || hasRelic(b, 'boss_berserker_chip'))) profile.comboTimerMs = getComboWindowMs(b);

  const pt = engine.tanks.find((t) => t.isPlayer && t.playerNum === attackerTeam && !t.dead);
  if (hasRelic(b, 'momentum_barrier') && combos > 0 && combos % MOMENTUM_BARRIER_EVERY === 0 && b.shield < b.maxShield) {
    b.shield += 1;
    if (pt) engine.spawnFloatingText('+1 SHIELD', pt.x, pt.y - 10, 'Text2', { kind: 'localized', en: '+1 SHIELD', zh: '+1 护盾' });
  }
  if (hasRelic(b, 'boss_leech_rounds') && run.stats.kills % LEECH_ROUNDS_EVERY === 0 && pt) {
    b.hull = pt.armor;
    if (repairHull(b, 1) > 0) {
      pt.armor = b.hull;
      engine.spawnFloatingText('+1 HULL', pt.x, pt.y - 14, 'Text2', { kind: 'localized', en: '+1 HULL', zh: '+1 车体' });
    }
  }
  // Buddy Beacon: the partner of the killer earns Gold (co-op only)
  if (run.playerCount === 2) {
    const partner = getPlayerBuild(run, attackerTeam === 1 ? 2 : 1);
    const beacon = getRelicStacks(partner, 'buddy_beacon');
    if (beacon > 0) addGold(run, partner.playerNum, BUDDY_BEACON_GOLD * beacon);
  }
}

/**
 * After a won battle: sync surviving hull/ammo, pay the clear bonus, and reward perfect battles.
 * Hull does NOT regenerate between battles (only Act transitions, Depots, shops and rare relics).
 */
export function applyPostBattleRecovery(engine: GameEngine, run: RunState): void {
  const builds = getActivePlayerBuilds(engine, run);
  const perfect = run.battlePerfect;
  for (const b of builds) {
    const tank = engine.tanks.find((t) => t.isPlayer && t.playerNum === b.playerNum && !t.dead);
    if (tank) {
      b.hull = Math.min(b.maxHull, Math.max(1, tank.armor));
      b.specialAmmo = tank.specialAmmo;
    } else {
      // Fallen 2P ally limps back with 1 Hull if the partner cleared the room
      b.hull = 1;
    }
    if (perfect) repairHull(b, getRelicStacks(b, 'repair_nanites'));
    b.shield = b.maxShield;
  }
  // Field Medic Kit: each stack repairs the partner's Hull (co-op only)
  if (builds.length === 2) {
    for (const b of builds) {
      const medic = getRelicStacks(b, 'field_medic_kit');
      if (medic > 0) repairHull(builds[0] === b ? builds[1] : builds[0], medic);
    }
  }

  // Clear bonus goes to every player; scrap left on the field is lost (pick it up, or use Scrap Magnet)
  const bonus = GOLD_PER_BATTLE_CLEAR + (perfect ? GOLD_PERFECT_BONUS : 0);
  for (const b of builds) {
    // Interest Ledger pays on the Gold held before this battle's clear bonus
    const interest = hasRelic(b, 'interest_ledger') ? Math.min(INTEREST_MAX, Math.floor((b.gold * INTEREST_PCT) / 100)) : 0;
    addGold(run, b.playerNum, bonus + getRelicStacks(b, 'scrap_crane') * SCRAP_CRANE_GOLD + interest);
  }
  run.coins = [];
}

/** Custom Boss AI called via beforeEnemyAiControl (returns false for non-boss tanks) */
export function runBossAiControl(engine: GameEngine, run: RunState, tank: TankEntity): boolean {
  const bm = run.bosses.find((b) => b.tankId === tank.id);
  if (!bm) return false;
  getBossBehavior(bm.bossId).control({ engine, run }, bm, tank);
  return true;
}

/** Falcon chassis / Spotter Scope: hits from at least this far (px between tank centers) deal +1 */
export const LONG_SHOT_RANGE_PX = 8 * TILE_SIZE;
/** Recoil Barrier: damage dealt back to whoever hit your Shield */
export const RECOIL_BARRIER_DAMAGE = 5;
/** Bulwark Generator: enemy freeze when the base is hit */
export const BULWARK_FREEZE_MS = 2000;

/** Extra damage from expansion chassis / relics on a player's hit on an enemy (Long Shot, Spotter Scope, Scorch Marker) */
export function getExpansionBonusDamage(engine: GameEngine, b: PlayerBuildState, target: TankEntity, attackerId: number): number {
  let bonus = 0;
  const longShot = (b.chassisId === 'falcon' ? 1 : 0) + (hasRelic(b, 'spotter_scope') ? 1 : 0);
  if (longShot > 0) {
    const attacker = engine.tanks.find((t) => t.id === attackerId);
    // Only shell hits count (mines / fire placed far away don't): the hitting shell is still alive here
    const shellHit = engine.bullets.some(
      (bl) => !bl.dead && bl.ownerId === attackerId && Math.abs(bl.x + 8 - (target.x + 16)) <= 24 && Math.abs(bl.y + 8 - (target.y + 16)) <= 24
    );
    if (attacker && shellHit && Math.hypot(attacker.x - target.x, attacker.y - target.y) >= LONG_SHOT_RANGE_PX) bonus += longShot;
  }
  if (hasRelic(b, 'scorch_marker') && isNearFire(engine, target.x, target.y)) bonus += 1;
  return bonus;
}

/** A player's Shield just absorbed a hit: Capacitive Breech reloads, Recoil Barrier strikes back */
export function handleShieldAbsorb(engine: GameEngine, run: RunState, b: PlayerBuildState, tank: TankEntity, attackerId: number): void {
  void run;
  if (hasRelic(b, 'capacitive_breech') && tank.fireCooldownMs > 0) tank.fireCooldownMs = 0;
  if (hasRelic(b, 'recoil_barrier')) {
    const attacker = engine.tanks.find((t) => t.id === attackerId && !t.isPlayer && !t.dead);
    if (attacker) engine.damageTank(attacker, RECOIL_BARRIER_DAMAGE, tank.team, tank.id, true);
  }
}

/** The base just lost 1 HP: Warden cannons reload instantly, Bulwark Generator freezes enemies */
export function handleBaseHit(engine: GameEngine, run: RunState): void {
  for (const b of getActivePlayerBuilds(engine, run)) {
    if (b.chassisId !== 'warden') continue;
    const pt = engine.tanks.find((t) => t.isPlayer && t.playerNum === b.playerNum && !t.dead);
    if (pt && pt.fireCooldownMs > 0) pt.fireCooldownMs = 0;
  }
  if (anyPlayerHasRelic(engine, run, 'bulwark_generator')) {
    engine.holdEnemyMs = Math.max(engine.holdEnemyMs, BULWARK_FREEZE_MS);
  }
}
