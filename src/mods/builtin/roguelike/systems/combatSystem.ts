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
import { createEnemyTank, TankEntity } from '../../../../engine/entities';
import type { GameEngine } from '../../../../engine/gameEngine';
import { BOSS_SPECS, ELITE_AFFIX_LIST, getActBossId } from '../content/affixes';
import { getMainGunProfile } from '../content/weapons';
import { computeEffectiveBuildStats } from '../core/statPipeline';
import {
  addGold,
  anyPlayerHasRelic,
  getActivePlayerBuilds,
  getPlayerBuild,
  hasRelic,
  maxAmmoFor,
  repairHull,
  syncBuildCapacities,
} from '../state';
import type { BossId, EliteAffixId, PlayerBuildState, RunState } from '../types';
import { spawnScrapCoin, updateScrapCoins } from './lootSystem';

/** Gold economy (scrap coins dropped on kill) */
export const GOLD_PER_KILL = { normal: 4, red: 12, elite: 30, boss: 60 } as const;
export const GOLD_PER_BATTLE_CLEAR = 20;
export const GOLD_PERFECT_BONUS = 20;
/** Boss summons escorts on this cadence */
const BOSS_SUMMON_INTERVAL_MS = 20000;
/** Aegis Dynamo: ms without damage before 1 shield recharges */
export const SHIELD_REGEN_DELAY_MS = 8000;
/** Any single hit on a player deals at most this much (boss lasers / AP shells hit for 2) */
export const PLAYER_MAX_DAMAGE_PER_HIT = 2;
/** Bosses take at most this much per hit so burst weapons can't skip the fight */
export const BOSS_MAX_DAMAGE_PER_HIT = 5;
/** Brief invulnerability after losing Hull / after the Shield breaks */
export const HULL_HIT_INVULN_MS = 500;
export const SHIELD_BREAK_INVULN_MS = 1000;
export const SHIELD_ABSORB_INVULN_MS = 300;

function dirToward(fromX: number, fromY: number, toX: number, toY: number): Direction {
  const dx = toX - fromX;
  const dy = toY - fromY;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? Direction.Right : Direction.Left;
  }
  return dy >= 0 ? Direction.Down : Direction.Up;
}

function getNearestPlayer(engine: GameEngine, x: number, y: number): TankEntity | null {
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

/** Called from afterStageLoad to initialize battle runtime state, Elites, Vault treasures, and Act Bosses */
export function initRoguelikeBattleField(engine: GameEngine, run: RunState): void {
  run.coins = [];
  run.elites = [];
  run.bosses = [];
  run.blasts = [];
  run.lasers = [];
  run.ricochetCounts = {};
  run.flagAutoGuardUsed = false;
  run.flagTurretCdMs = 2000;
  run.battleSurvivalElapsedMs = 0;
  run.battlePerfect = true;

  const isBlitz = run.battleNodeType === 'blitz';
  const isBoss = run.battleNodeType === 'boss';
  const isElite = run.battleNodeType === 'elite';
  const isVault = run.battleNodeType === 'vault';

  run.battleNoFlag = isBlitz || isBoss;
  run.battleSurvivalTargetMs = isBlitz ? 45000 : 0;

  // Hide/protect flag on no-flag nodes; otherwise only a short opening grace period
  engine.flag.invulnMs = run.battleNoFlag ? 9999999 : 6000;

  // Vault node: gold caches inside the central vault (no free healing)
  if (isVault) {
    const vaultCoords: [number, number][] = [
      [18, 13], [22, 13], [20, 15], [18, 16], [22, 16],
    ];
    const cookies: CookieType[] = [
      CookieType.Score2000,
      CookieType.Score1000,
      CookieType.MaxSpeedPower,
      CookieType.Score1000,
      CookieType.Score2000,
    ];
    for (let i = 0; i < vaultCoords.length; i++) {
      const [tx, ty] = vaultCoords[i];
      engine.spawnCookieAt(tx * TILE_SIZE, ty * TILE_SIZE, cookies[i], 45000);
      const last = engine.cookies[engine.cookies.length - 1];
      if (last) {
        last.targetX = tx * TILE_SIZE;
        last.targetY = ty * TILE_SIZE;
      }
    }
  }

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
    b.speedBurstMs = 0;

    // Every battle starts with at least the weapon's base ammo
    const baseAmmo = WEAPONS[b.subWeapon].ammoBase;
    b.specialAmmo = Math.min(maxAmmoFor(b.subWeapon), Math.max(b.specialAmmo, baseAmmo));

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

  if (isBoss) {
    const bossId = run.battleBossId ?? getActBossId(run.act);
    run.battleBossId = bossId;
    spawnActBosses(engine, run, bossId);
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

function promoteTankToElite(engine: GameEngine, run: RunState, tank: TankEntity): void {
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
  });
}

function spawnActBosses(engine: GameEngine, run: RunState, bossId: BossId): void {
  const spec = BOSS_SPECS[bossId];
  const hpMult =
    (1 + Math.max(0, run.act - spec.act) * 0.45) *
    (run.protocol >= 2 ? 1.2 : 1) *
    (run.protocol >= 9 ? 1.25 : 1);
  const diffCfg = DIFFICULTIES[engine.difficulty];

  if (bossId === 'twin_rail_striders') {
    const hp = Math.round(spec.baseHp * hpMult);
    // Alpha Sniper (AP heavy) + Beta Aegis (Shielded Explose heavy)
    const alpha = createEnemyTank(15, 10 * TILE_SIZE, 3 * TILE_SIZE, diffCfg, engine.rng);
    alpha.maxArmor = hp;
    alpha.armor = hp;
    alpha.specialWeapon = WeaponType.Armor;
    alpha.specialAmmo = 999;
    alpha.powerLvl = 3;
    alpha.isRed = true;
    engine.tanks.push(alpha);

    const beta = createEnemyTank(19, 30 * TILE_SIZE, 3 * TILE_SIZE, diffCfg, engine.rng);
    beta.maxArmor = Math.round(hp * 1.15);
    beta.armor = beta.maxArmor;
    beta.specialWeapon = WeaponType.Explose;
    beta.specialAmmo = 999;
    beta.auxItem = AuxItem.ShieldOfMoon;
    beta.powerLvl = 3;
    beta.isRed = true;
    engine.tanks.push(beta);

    run.bosses.push(
      {
        tankId: alpha.id,
        bossId,
        role: 'alpha',
        maxHp: alpha.maxArmor,
        phase: 1,
        skillCdMs: 3500,
        skillIndex: 0,
        moveCdMs: 1200,
        desiredDir: Direction.Down,
        enraged: false,
        summonCdMs: BOSS_SUMMON_INTERVAL_MS,
      },
      {
        tankId: beta.id,
        bossId,
        role: 'beta',
        maxHp: beta.maxArmor,
        phase: 1,
        skillCdMs: 4200,
        skillIndex: 0,
        moveCdMs: 1400,
        desiredDir: Direction.Down,
        enraged: false,
        // Only one twin summons at a time
        summonCdMs: 9999999,
      }
    );
    return;
  }

  const hp = Math.round(spec.baseHp * hpMult);
  const archId = bossId === 'inferno_juggernaut' ? 11 : 15;
  const main = createEnemyTank(archId, 20 * TILE_SIZE, 3 * TILE_SIZE, diffCfg, engine.rng);
  main.maxArmor = hp;
  main.armor = hp;
  main.specialWeapon = bossId === 'inferno_juggernaut' ? WeaponType.Fire : WeaponType.Explose;
  main.specialAmmo = 999;
  main.powerLvl = 3;
  main.isRed = true;
  engine.tanks.push(main);

  const generators =
    bossId === 'omega_core'
      ? [
          { tx: 6, ty: 6, hp: 10, maxHp: 10, alive: true },
          { tx: 35, ty: 6, hp: 10, maxHp: 10, alive: true },
          { tx: 6, ty: 24, hp: 10, maxHp: 10, alive: true },
          { tx: 35, ty: 24, hp: 10, maxHp: 10, alive: true },
        ]
      : undefined;

  if (generators) {
    // Clear 2x2 around generators so players can clearly see and shoot them
    for (const g of generators) {
      engine.map.fillRect1(g.tx - 1, g.ty - 1, 3, 3, -1, false);
      engine.map.set1(g.tx, g.ty, 40, false); // Concrete pylon representation
    }
  }

  run.bosses.push({
    tankId: main.id,
    bossId,
    role: 'main',
    maxHp: hp,
    phase: 1,
    skillCdMs: 3200,
    skillIndex: 0,
    moveCdMs: 1000,
    desiredDir: Direction.Down,
    enraged: false,
    summonCdMs: BOSS_SUMMON_INTERVAL_MS,
    generators,
    ringShrinkStage: 0,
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

    // Sapper chassis passive: drop a free mine every 160px driven (no limit; skips occupied tiles)
    if (b.chassisId === 'sapper' && b.distMovedPx >= 160) {
      b.distMovedPx = 0;
      spawnPlayerMine(engine, run, pt.team, pt.id, pt.x, pt.y, Math.max(1, b.subWeapon === WeaponType.Mine ? b.subLevel : 1));
    }

    // Aegis Dynamo: recharge 1 shield after SHIELD_REGEN_DELAY_MS without taking damage
    if (hasRelic(b, 'shield_regenerator') && b.shield < b.maxShield && engine.state === 'playing') {
      b.shieldRegenTimerMs += dt;
      if (b.shieldRegenTimerMs >= SHIELD_REGEN_DELAY_MS) {
        b.shieldRegenTimerMs = 0;
        b.shield = Math.min(b.maxShield, b.shield + 1);
        engine.spawnFloatingText('+1 SHIELD', pt.x, pt.y - 10, 'Text2', {
          kind: 'localized',
          en: '+1 SHIELD',
          zh: '+1 护盾',
        });
      }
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

  // 4. Boss Relic: Orbital Beacon (every 10s drops a telegraphed strike on a random enemy)
  if (anyPlayerHasRelic(engine, run, 'boss_orbital_strike') && engine.state === 'playing' && engine.tickCount % 500 === 250) {
    const enemies = engine.tanks.filter((t) => !t.isPlayer && !t.dead && t.spawnAnimMs <= 0);
    if (enemies.length > 0) {
      const target = enemies[engine.rng.random(enemies.length)];
      run.blasts.push({
        id: run.nextLocalId++,
        x: target.x + 16,
        y: target.y + 16,
        radiusPx: 44,
        timerMs: 900,
        maxTimerMs: 900,
        level: 3,
        team: 1,
        ownerId: engine.tanks.find((t) => t.isPlayer)?.id ?? 1,
        kind: 'airstrike',
      });
    }
  }

  // 5. Base Auto-Turret relic
  if (!run.battleNoFlag && engine.flag.alive && engine.state === 'playing' && anyPlayerHasRelic(engine, run, 'flag_turret')) {
    run.flagTurretCdMs -= dt;
    if (run.flagTurretCdMs <= 0) {
      let nearest: TankEntity | null = null;
      let bestD = 320;
      for (const e of engine.tanks) {
        if (e.isPlayer || e.dead || e.spawnAnimMs > 0) continue;
        const d = Math.hypot(e.x - engine.flag.x, e.y - engine.flag.y);
        if (d < bestD) {
          bestD = d;
          nearest = e;
        }
      }
      if (nearest) {
        run.flagTurretCdMs = 4000;
        engine.spawnBullet({
          weapon: WeaponType.Armor,
          dir: dirToward(engine.flag.x, engine.flag.y, nearest.x, nearest.y),
          team: 1,
          ownerId: -999,
          x: engine.flag.x + 8,
          y: engine.flag.y + 8,
          life: 3,
          speed: 9500,
          maxSpeed: 9500,
        });
        engine.playSfx('S_Armor');
      } else {
        run.flagTurretCdMs = 400;
      }
    }
  }

  updateBossSummons(engine, run, dt);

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

  // 7. Act 3 Omega Core generator destruction detection (damage generators via nearby player bullets/explosions)
  for (const bm of run.bosses) {
    if (!bm.generators) continue;
    const bossTank = engine.tanks.find((t) => t.id === bm.tankId && !t.dead);
    let aliveCount = 0;
    for (const g of bm.generators) {
      if (!g.alive) continue;
      const gx = g.tx * TILE_SIZE + 8;
      const gy = g.ty * TILE_SIZE + 8;
      for (const b of engine.bullets) {
        if (b.dead || b.team <= 0) continue;
        if (Math.hypot(b.x + 8 - gx, b.y + 8 - gy) <= 18) {
          g.hp -= Math.max(1, b.life);
          b.dead = true;
          engine.spawnFx('_B_32A', gx, gy);
          engine.playSfx('HitTank');
          if (g.hp <= 0) {
            g.alive = false;
            engine.map.set1(g.tx, g.ty, -1, false);
            engine.spawnExplosion(gx, gy, 1, 0, 1);
            engine.spawnFloatingText('PYLON DOWN!', gx - 24, gy - 12, 'Text2', {
              kind: 'localized',
              en: 'PYLON DOWN!',
              zh: '能量塔摧毁!',
            });
          }
        }
      }
      if (g.alive) aliveCount++;
    }
    if (bossTank) {
      if (aliveCount > 0) {
        bossTank.invulnMs = Math.max(bossTank.invulnMs, 250);
      } else if (bm.phase === 1) {
        bm.phase = 2;
        bossTank.invulnMs = 0;
        engine.spawnFloatingText('SHIELD BROKEN!', bossTank.x - 20, bossTank.y - 16, 'Text', {
          kind: 'localized',
          en: 'SHIELD BROKEN!',
          zh: '首领护盾击破!',
        });
        engine.playSfx('ExploseMine1');
      }
    }
  }

  // 8. Update Pending Telegraph Blasts (Volatile Elites, Boss Airstrikes, Orbital Strikes)
  for (let i = run.blasts.length - 1; i >= 0; i--) {
    const bl = run.blasts[i];
    bl.timerMs -= dt;
    if (bl.timerMs <= 0) {
      run.blasts.splice(i, 1);
      if (bl.kind === 'fire_cross') {
        const tx = Math.floor(bl.x / TILE_SIZE);
        const ty = Math.floor(bl.y / TILE_SIZE);
        for (let r = -4; r <= 4; r++) {
          engine.spawnFire(tx + r, ty, bl.team, bl.ownerId, 2);
          engine.spawnFire(tx, ty + r, bl.team, bl.ownerId, 2);
        }
        engine.playSfx('S_Fire');
      } else {
        engine.spawnExplosion(bl.x, bl.y, bl.team, bl.ownerId, bl.level);
        engine.playSfx('ExploseShort1');
      }
    }
  }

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

/** Custom multi-phase Boss AI called via beforeEnemyAiControl */
export function runBossAiControl(engine: GameEngine, run: RunState, tank: TankEntity): boolean {
  const bm = run.bosses.find((b) => b.tankId === tank.id);
  if (!bm) return false;

  const dtControl = 40; // 25Hz control tick
  const hpRatio = tank.armor / Math.max(1, bm.maxHp);
  const enrageThreshold = run.protocol >= 10 ? 0.65 : 0.5;
  const cdFactor = (bm.enraged ? 0.65 : 1) * (run.protocol >= 9 ? 0.82 : 1);

  if (bm.bossId === 'inferno_juggernaut' && hpRatio <= enrageThreshold && bm.phase < 2) {
    bm.phase = 2;
    bm.enraged = true;
    engine.spawnFloatingText('PHASE 2: INFERNO!', tank.x - 24, tank.y - 16, 'Text', {
      kind: 'localized',
      en: 'PHASE 2: INFERNO!',
      zh: '二阶段：焦土炼狱!',
    });
  }
  if (bm.bossId === 'omega_core' && hpRatio <= 0.35 && bm.phase < 3) {
    bm.phase = 3;
    bm.enraged = true;
    engine.spawnFloatingText('PHASE 3: OVERLOAD!', tank.x - 28, tank.y - 16, 'Text', {
      kind: 'localized',
      en: 'PHASE 3: OVERLOAD!',
      zh: '三阶段：终极过载!',
    });
    // Light perimeter fire ring!
    for (let tx = 2; tx <= 39; tx += 3) {
      engine.spawnFire(tx, 2, 0, tank.id, 3, 18000);
      engine.spawnFire(tx, 29, 0, tank.id, 3, 18000);
    }
  }

  const target = getNearestPlayer(engine, tank.x, tank.y);

  // Movement steering every ~1s or when stuck
  bm.moveCdMs -= dtControl;
  if (bm.moveCdMs <= 0 || tank.speed === 0) {
    bm.moveCdMs = 800 + engine.rng.random(700);
    if (target && engine.rng.random(100) < 65) {
      bm.desiredDir = dirToward(tank.x, tank.y, target.x, target.y);
    } else {
      bm.desiredDir = engine.rng.random(4);
    }
  }

  // Pause while telegraphing a laser
  const telegraphingLaser = run.lasers.some((l) => l.ownerId === tank.id);
  if (telegraphingLaser) {
    engine.commandTank(tank, 4);
  } else {
    engine.commandTank(tank, bm.desiredDir as Direction);
  }

  // Regular cannon fire
  if (!telegraphingLaser && tank.fireCooldownMs <= 0 && engine.rng.random(100) < 30) {
    engine.tryFireWeapon(tank, WeaponType.Normal);
  }

  // Boss Signature Skills
  bm.skillCdMs -= dtControl;
  if (bm.skillCdMs <= 0 && target) {
    const fireDir = dirToward(tank.x, tank.y, target.x, target.y);

    if (bm.bossId === 'inferno_juggernaut') {
      // Leave flame trail + Phase 2 telegraphed 4-way fire cross
      const tx = Math.floor((tank.x + 16) / TILE_SIZE);
      const ty = Math.floor((tank.y + 16) / TILE_SIZE);
      engine.spawnFire(tx, ty, 0, tank.id, 2);
      if (bm.phase >= 2 && bm.skillIndex % 2 === 1) {
        run.blasts.push({
          id: run.nextLocalId++,
          x: tank.x + 16,
          y: tank.y + 16,
          radiusPx: 64,
          timerMs: 1100,
          maxTimerMs: 1100,
          level: 2,
          team: 0,
          ownerId: tank.id,
          kind: 'fire_cross',
        });
      } else {
        engine.spawnBullet({
          weapon: WeaponType.Fire,
          dir: fireDir,
          team: 0,
          ownerId: tank.id,
          x: tank.x + 8,
          y: tank.y + 8,
          powerLvl: 2,
        });
        engine.playSfx('S_Fire');
      }
      bm.skillIndex++;
      bm.skillCdMs = Math.round(2800 * cdFactor);
    } else if (bm.bossId === 'twin_rail_striders') {
      if (bm.role === 'alpha') {
        // Lock laser telegraph for 1.1s then fire hyper AP bolt
        tank.dir = fireDir;
        run.lasers.push({
          ownerId: tank.id,
          x: tank.x + 16,
          y: tank.y + 16,
          dir: fireDir,
          timerMs: Math.round(1150 * cdFactor),
          maxTimerMs: Math.round(1150 * cdFactor),
        });
        bm.skillCdMs = Math.round(4200 * cdFactor);
      } else {
        // Beta fires Explose shell toward player
        tank.dir = fireDir;
        engine.spawnBullet({
          weapon: WeaponType.Explose,
          dir: fireDir,
          team: 0,
          ownerId: tank.id,
          x: tank.x + 8,
          y: tank.y + 8,
          powerLvl: bm.enraged ? 3 : 2,
        });
        engine.playSfx('S_Explose');
        bm.skillCdMs = Math.round(3200 * cdFactor);
      }
    } else if (bm.bossId === 'omega_core') {
      const cycle = bm.skillIndex % 3;
      bm.skillIndex++;
      if (cycle === 0) {
        // 3-shot Rapid fan
        for (const spread of [-2, 0, 2]) {
          engine.spawnBullet({
            weapon: WeaponType.Rapid,
            dir: fireDir,
            team: 0,
            ownerId: tank.id,
            x: tank.x + 8,
            y: tank.y + 8,
            perpSpread: spread,
            speed: 9500,
          });
        }
        engine.playSfx('S_Rapid');
      } else if (cycle === 1) {
        // 2 targeted airstrikes near player
        for (let k = 0; k < (bm.phase >= 3 ? 3 : 2); k++) {
          const ox = (engine.rng.random(5) - 2) * 24;
          const oy = (engine.rng.random(5) - 2) * 24;
          run.blasts.push({
            id: run.nextLocalId++,
            x: Math.max(48, Math.min(608, target.x + 16 + ox)),
            y: Math.max(48, Math.min(448, target.y + 16 + oy)),
            radiusPx: 42,
            timerMs: 1100,
            maxTimerMs: 1100,
            level: 2,
            team: 0,
            ownerId: tank.id,
            kind: 'airstrike',
          });
        }
      } else {
        // 4-way AP nova
        for (let d = 0; d < 4; d++) {
          engine.spawnBullet({
            weapon: WeaponType.Armor,
            dir: d as Direction,
            team: 0,
            ownerId: tank.id,
            x: tank.x + 8,
            y: tank.y + 8,
            life: 4,
            speed: 7500,
          });
        }
        engine.playSfx('S_Armor');
      }
      bm.skillCdMs = Math.round(2800 * cdFactor);
    }
  }

  return true;
}


/** Main-cannon multi-shot (Twin) and Rapid Lv3 angled tracers on bullet spawn */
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

  const isHoriz = main.dir === Direction.Left || main.dir === Direction.Right;
  const clone = (dx: number, dy: number, perpSpread: number) =>
    engine.spawnBullet({
      weapon,
      dir: main.dir,
      team: main.team,
      ownerId: main.ownerId,
      x: main.x + dx,
      y: main.y + dy,
      powerLvl: main.powerLvl,
      life: main.life,
      speed: main.speed,
      maxSpeed: main.maxSpeed,
      lifetimeMs: main.lifetimeMs,
      perpSpread,
    });

  if (weapon === WeaponType.Normal) {
    const shells = getMainGunProfile(b.mainGun, b.mainLevel).shells;
    if (shells === 2) {
      const off = 5;
      if (isHoriz) main.y -= off;
      else main.x -= off;
      clone(isHoriz ? 0 : off * 2, isHoriz ? off * 2 : 0, 0);
    } else if (shells === 3) {
      for (const spread of [-2, 2]) {
        clone(isHoriz ? 0 : spread * 3, isHoriz ? spread * 3 : 0, spread);
      }
    }
  }

  if (weapon === WeaponType.Rapid && b.subLevel >= 3) {
    for (const sp of [-2, 2]) clone(0, 0, sp);
  }
}

/** Ricochet main cannon: reverse the shell instead of destroying it */
export function handleBulletHitWall(
  engine: GameEngine,
  run: RunState,
  bullet: { id: number; team: number; ownerId: number; weapon: WeaponType; dir: Direction; x: number; y: number; life: number }
): boolean {
  if (bullet.team <= 0 || bullet.weapon !== WeaponType.Normal) return false;
  const owner = engine.tanks.find((t) => t.id === bullet.ownerId && t.isPlayer);
  if (!owner) return false;
  const b = buildForPlayerTank(run, owner);
  const maxBounces = getMainGunProfile(b.mainGun, b.mainLevel).bounces;
  if (maxBounces <= 0) return false;

  const key = String(bullet.id);
  const used = run.ricochetCounts[key] ?? 0;
  if (used >= maxBounces) return false;

  run.ricochetCounts[key] = used + 1;
  bullet.dir = ((bullet.dir + 2) & 3) as Direction;
  bullet.x += DIR_DX[bullet.dir] * 6;
  bullet.y += DIR_DY[bullet.dir] * 6;
  engine.playSfx('HitWall');
  return true;
}

/** Impact effects: Incendiary Tip, Fire Lv3, AP Lv3 shockwave, Explose Lv3 echo blast */
export function handleBulletKill(
  engine: GameEngine,
  run: RunState,
  bullet: { id: number; team: number; ownerId: number; weapon: WeaponType; x: number; y: number; powerLvl: number }
): void {
  delete run.ricochetCounts[String(bullet.id)];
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
    } else if (bossMeta.bossId === 'twin_rail_striders') {
      const survivor = run.bosses[0];
      survivor.enraged = true;
      survivor.summonCdMs = Math.min(survivor.summonCdMs, BOSS_SUMMON_INTERVAL_MS);
      const st = engine.tanks.find((t) => t.id === survivor.tankId);
      if (st) {
        engine.spawnFloatingText('TWIN ENRAGED!', st.x - 20, st.y - 16, 'Text', {
          kind: 'localized',
          en: 'TWIN ENRAGED!',
          zh: '双子狂暴!',
        });
      }
    }
  }

  if (attackerTeam !== 1 && attackerTeam !== 2) {
    // Kills by neutral sources (turret, volatile blasts) still drop base gold
    spawnScrapCoin(run, tank.x + 16, tank.y + 16, bossMeta ? GOLD_PER_KILL.boss : eliteMeta ? GOLD_PER_KILL.elite : tank.isRed ? GOLD_PER_KILL.red : GOLD_PER_KILL.normal);
    return;
  }

  const b = getPlayerBuild(run, attackerTeam);
  if (hasRelic(b, 'adrenaline_injector')) b.speedBurstMs = 3000;
  const redGold = hasRelic(b, 'bounty_ledger') ? GOLD_PER_KILL.red * 2 : GOLD_PER_KILL.red;
  const baseGold = bossMeta ? GOLD_PER_KILL.boss : eliteMeta ? GOLD_PER_KILL.elite : tank.isRed ? redGold : GOLD_PER_KILL.normal;
  spawnScrapCoin(run, tank.x + 16, tank.y + 16, baseGold, attackerTeam);

  const attackerTank = engine.tanks.find((t) => t.id === attackerId && !t.dead);
  const stats = computeEffectiveBuildStats(run, b, engine, attackerTank);

  if (attackerTank && stats.ammoRegenPerKill > 0) {
    attackerTank.specialAmmo = Math.min(maxAmmoFor(b.subWeapon), attackerTank.specialAmmo + stats.ammoRegenPerKill);
    b.specialAmmo = attackerTank.specialAmmo;
  }

  if (eliteMeta && hasRelic(b, 'salvage_plating') && attackerTank) {
    if (repairHull(b, 1) > 0) {
      attackerTank.armor = b.hull;
      engine.spawnFloatingText('+1 HULL', attackerTank.x, attackerTank.y - 14, 'Text2', {
        kind: 'localized',
        en: '+1 HULL',
        zh: '+1 车体',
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
    for (const d of [Direction.Left, Direction.Right]) {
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

  if (hasRelic(b, 'mine_magnetizer') && run.stats.kills % 5 === 0) {
    spawnPlayerMine(engine, run, attackerTeam, attackerId, tank.x, tank.y, 2);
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
    if (perfect && hasRelic(b, 'repair_nanites')) repairHull(b, 1);
    b.shield = b.maxShield;
  }

  // Clear bonus goes to every player; leftover scrap goes to its owner (unowned scrap is split evenly)
  const bonus = GOLD_PER_BATTLE_CLEAR + (perfect ? GOLD_PERFECT_BONUS : 0);
  const nums = builds.map((b) => b.playerNum);
  for (const pn of nums) addGold(run, pn, bonus);
  let unowned = 0;
  for (const c of run.coins) {
    if (c.owner !== 0 && nums.includes(c.owner)) addGold(run, c.owner, c.value);
    else unowned += c.value;
  }
  const share = Math.floor(unowned / nums.length);
  for (const pn of nums) addGold(run, pn, share);
  addGold(run, nums[0], unowned - share * nums.length);
  run.coins = [];
}
