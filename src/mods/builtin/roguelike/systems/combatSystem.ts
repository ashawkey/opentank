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
import { computeEffectiveBuildStats } from '../core/statPipeline';
import {
  getActivePlayerBuilds,
  getInstalledMod,
  getPlayerBuild,
  hasInstalledMod,
  hasRelic,
  isModUpgraded,
  syncBuildCapacities,
} from '../state';
import type { BossId, EliteAffixId, RunState } from '../types';
import { spawnScrapCoin, updateScrapCoins } from './lootSystem';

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
  run.flagRepairCdMs = 2500;
  run.battleSurvivalElapsedMs = 0;

  const isBlitz = run.battleNodeType === 'blitz';
  const isBoss = run.battleNodeType === 'boss';
  const isElite = run.battleNodeType === 'elite';
  const isVault = run.battleNodeType === 'vault';

  run.battleNoFlag = isBlitz || isBoss;
  run.battleSurvivalTargetMs = isBlitz ? 45000 : 0;

  // Hide/protect flag on no-flag nodes
  if (run.battleNoFlag) {
    engine.flag.invulnMs = 9999999;
  } else {
    engine.flag.invulnMs = isElite ? 10000 : 18000;
    if (run.flagModules.includes('flag_reinforced_core')) {
      // Reinforce flag ring with concrete at stage start
      for (let x = 19; x <= 22; x++) engine.map.set1(x, 28, 40, false);
      engine.map.set1(19, 29, 40, false);
      engine.map.set1(19, 30, 40, false);
      engine.map.set1(22, 29, 40, false);
      engine.map.set1(22, 30, 40, false);
    }
  }

  // Vault node: spawn bonus treasure caches inside central vault!
  if (isVault) {
    const vaultCoords: [number, number][] = [
      [18, 13], [22, 13], [20, 15], [18, 16], [22, 16],
    ];
    const cookies: CookieType[] = [
      CookieType.Score2000,
      CookieType.Score1000,
      CookieType.MaxSpeedPower,
      CookieType.MaxCaissonArmor,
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
    syncBuildCapacities(b, run);
    b.deathDefyUsedThisStage = false;
    b.shield = hasRelic(b, 'cursed_berserk_engine') ? 0 : b.maxShield;
    b.shieldRegenTimerMs = 0;
    b.overdrivePct = 0;
    b.stillTimerMs = 0;
    b.shieldCounterCdMs = 0;
    b.impactBlastCdMs = 0;

    // Ammo scavenger start-of-stage top-up
    const baseAmmo = WEAPONS[b.specialWeapon].ammoBase;
    const minStageAmmo = hasRelic(b, 'ammo_scavenger')
      ? Math.round(baseAmmo * 1.25)
      : Math.round(baseAmmo * 0.75);
    b.specialAmmo = Math.min(baseAmmo * 5, Math.max(b.specialAmmo, minStageAmmo));

    const tank = engine.tanks.find((t) => t.isPlayer && t.playerNum === p.playerNum && !t.dead);
    if (tank) {
      tank.maxArmor = b.maxArmor;
      tank.armor = Math.max(1, b.armor);
      tank.specialWeapon = b.specialWeapon;
      tank.specialAmmo = b.specialAmmo;
      tank.auxItem = b.auxCores[0] ?? AuxItem.None;
      tank.speedLvl = 1;
      tank.powerLvl = Math.min(3, run.act);
    }
  }

  // Spawn Act Boss(es) on Boss node!
  if (isBoss) {
    const bossId = run.battleBossId ?? getActBossId(run.act);
    run.battleBossId = bossId;
    spawnActBosses(engine, run, bossId);
  }

  // Spawn Elite(s) immediately at top center on Elite Ambush node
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

  const baseScale = 1 + (run.act - 1) * 0.4 + (run.protocol >= 2 ? 0.15 : 0);
  const armorMult = affixes.includes('armored') ? 2.6 : 1.7;
  const hp = Math.max(4, Math.round(tank.maxArmor * armorMult * baseScale));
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
          { tx: 6, ty: 6, hp: 5, maxHp: 5, alive: true },
          { tx: 35, ty: 6, hp: 5, maxHp: 5, alive: true },
          { tx: 6, ty: 24, hp: 5, maxHp: 5, alive: true },
          { tx: 35, ty: 24, hp: 5, maxHp: 5, alive: true },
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
    generators,
    ringShrinkStage: 0,
  });
}

/** Called every 50Hz tick during playing/stage_out */
export function updateRoguelikeTick(engine: GameEngine, run: RunState, dt: number): void {
  if (!run.active || run.phase !== 'in_battle') return;

  // 1. Update Scrap Coins magnet & pickup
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

  // 3. Player passives, timers, Overdrive decay, Sapper auto-mine, Shield Dynamo, Orbital Beacon
  for (const pt of engine.tanks) {
    if (!pt.isPlayer || pt.dead || pt.spawnAnimMs > 0) continue;
    const b = getPlayerBuild(run, pt.playerNum as 1 | 2);

    // Sync live armor/ammo back to build
    b.armor = pt.armor;
    b.specialAmmo = pt.specialAmmo;

    if (b.shieldCounterCdMs > 0) b.shieldCounterCdMs = Math.max(0, b.shieldCounterCdMs - dt);
    if (b.impactBlastCdMs > 0) b.impactBlastCdMs = Math.max(0, b.impactBlastCdMs - dt);

    // Overdrive gentle decay
    if (b.overdrivePct > 0) {
      b.overdrivePct = Math.max(0, b.overdrivePct - dt * 0.004);
    }

    // Static sniper timer
    if (pt.speed === 0) {
      b.stillTimerMs = Math.min(2000, b.stillTimerMs + dt);
    } else {
      b.stillTimerMs = 0;
      const moved = (pt.speed * dt) / 10000;
      b.distMovedPx += moved;
    }

    // Sapper chassis passive: drop a free tactical mine every 160px driven
    if (b.chassisId === 'sapper' && b.distMovedPx >= 160) {
      b.distMovedPx = 0;
      const myMines = engine.mines.filter((m) => !m.dead && m.team === pt.team).length;
      if (myMines < 4) {
        const tx = Math.max(2, Math.min(MAP_COLS - 3, Math.round(pt.x / TILE_SIZE)));
        const ty = Math.max(2, Math.min(MAP_ROWS - 3, Math.round(pt.y / TILE_SIZE)));
        engine.mines.push({
          id: engine.rng.random(1000000) + 500000,
          tileX: tx,
          tileY: ty,
          x: tx * TILE_SIZE + 8,
          y: ty * TILE_SIZE + 8,
          team: pt.team,
          ownerId: pt.id,
          level: 3,
          life: 3,
          armMs: 350,
          alpha: 1,
          animPhase: 0,
          dead: false,
        });
      }
    }

    // Pyromancer standing on fire regenerates Fire ammo
    if (b.chassisId === 'pyromancer' && engine.tickCount % 35 === 0) {
      const tx = Math.floor((pt.x + 16) / TILE_SIZE);
      const ty = Math.floor((pt.y + 16) / TILE_SIZE);
      const nearFire = engine.fires.some(
        (f) => !f.dead && Math.abs(f.tileX - tx) <= 1 && Math.abs(f.tileY - ty) <= 1
      );
      if (nearFire) {
        const maxAmmo = WEAPONS[b.specialWeapon].ammoBase * 5;
        pt.specialAmmo = Math.min(maxAmmo, pt.specialAmmo + 2);
        b.specialAmmo = pt.specialAmmo;
      }
    }

    // Aegis Dynamo shield regeneration (every 10s)
    if (hasRelic(b, 'shield_regenerator') && b.shield < b.maxShield) {
      b.shieldRegenTimerMs += dt;
      if (b.shieldRegenTimerMs >= 10000) {
        b.shieldRegenTimerMs = 0;
        b.shield = Math.min(b.maxShield, b.shield + 1);
        engine.spawnFloatingText('+1 SHIELD', pt.x, pt.y - 10, 'Text2', {
          kind: 'localized',
          en: '+1 SHIELD',
          zh: '+1 护盾',
        });
      }
    }

    // Upgrade player mines to LV3 if Bouncing Mines installed
    if (hasInstalledMod(b, 'bouncing_mines')) {
      for (const m of engine.mines) {
        if (!m.dead && m.ownerId === pt.id && m.level < 3) {
          m.level = 3;
        }
      }
    }
  }

  // 3b. Airborne enemy landing bonus (Sapper passive / Meteor Wreck Thruster / Forged Bouncing Mines)
  const p1ForAir = run.players['1'];
  const hasAirBonus =
    p1ForAir.chassisId === 'sapper' ||
    hasRelic(p1ForAir, 'orbital_wreck_booster') ||
    isModUpgraded(p1ForAir, 'bouncing_mines');
  if (hasAirBonus) {
    for (const ft of engine.flyingTanks) {
      if (ft.dead || ft.tank.isPlayer) continue;
      // Predict imminent landing tick (z + vz*dtSec <= 0)
      if (ft.vz < 0 && ft.z + (ft.vz * dt) / 1000 <= 2) {
        const cx = ft.x + 16;
        const cy = ft.y + 16;
        if (p1ForAir.chassisId === 'sapper' || hasRelic(p1ForAir, 'orbital_wreck_booster')) {
          engine.spawnExplosion(cx, cy, 1, ft.attackerId, 2);
        }
        if (isModUpgraded(p1ForAir, 'bouncing_mines')) {
          const tx = Math.floor(cx / TILE_SIZE);
          const ty = Math.floor(cy / TILE_SIZE);
          engine.spawnFire(tx + 1, ty, 1, ft.attackerId, 1);
          engine.spawnFire(tx - 1, ty, 1, ft.attackerId, 1);
          engine.spawnFire(tx, ty + 1, 1, ft.attackerId, 1);
          engine.spawnFire(tx, ty - 1, 1, ft.attackerId, 1);
        }
      }
    }
  }

  // 4. Boss Relic: Orbital Targeting Beacon (every 8s drops LV3 strike on random enemy)
  const p1Build = run.players['1'];
  if (hasRelic(p1Build, 'boss_orbital_strike') && engine.state === 'playing' && engine.tickCount % 400 === 200) {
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

  // 5. Flag Fortress Modules (Turret & Repair Aura)
  if (!run.battleNoFlag && engine.flag.alive && engine.state === 'playing') {
    if (run.flagModules.includes('flag_turret')) {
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
          run.flagTurretCdMs = 3200;
          const dir = dirToward(engine.flag.x, engine.flag.y, nearest.x, nearest.y);
          engine.spawnBullet({
            weapon: WeaponType.Armor,
            dir,
            team: 1,
            ownerId: -999,
            x: engine.flag.x + 8,
            y: engine.flag.y + 8,
            life: 4,
            speed: 9500,
            maxSpeed: 9500,
          });
          engine.playSfx('S_Armor');
        } else {
          run.flagTurretCdMs = 400;
        }
      }
    }

    if (run.flagModules.includes('flag_repair_aura')) {
      run.flagRepairCdMs -= dt;
      if (run.flagRepairCdMs <= 0) {
        run.flagRepairCdMs = 4000;
        for (const pt of engine.tanks) {
          if (!pt.isPlayer || pt.dead) continue;
          const d = Math.hypot(pt.x - engine.flag.x, pt.y - engine.flag.y);
          if (d <= 88) {
            const b = getPlayerBuild(run, pt.playerNum as 1 | 2);
            if (b.shield < b.maxShield) {
              b.shield += 1;
              engine.spawnFloatingText('+1 SHIELD', pt.x, pt.y - 10, 'Text2', {
                kind: 'localized',
                en: '+1 SHIELD',
                zh: '+1 护盾',
              });
            }
          }
        }
      }
    }
  }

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

/** Handle Weapon Mod multi-shot / Rapid Storm / Napalm on bullet spawn */
export function handleAfterBulletSpawn(
  engine: GameEngine,
  run: RunState,
  tank: TankEntity,
  bulletId: number,
  weapon: WeaponType
): void {
  if (!tank.isPlayer) return;
  const b = getPlayerBuild(run, tank.playerNum as 1 | 2);
  const main = engine.bullets.find((x) => x.id === bulletId);
  if (!main) return;

  const isHoriz = main.dir === Direction.Left || main.dir === Direction.Right;

  // Twin Barrel (Normal cannon)
  if (weapon === WeaponType.Normal && hasInstalledMod(b, 'twin_barrel')) {
    const forged = isModUpgraded(b, 'twin_barrel');
    if (forged) {
      for (const spread of [-2, 2]) {
        engine.spawnBullet({
          weapon: WeaponType.Normal,
          dir: main.dir,
          team: main.team,
          ownerId: main.ownerId,
          x: main.x + (isHoriz ? 0 : spread * 3),
          y: main.y + (isHoriz ? spread * 3 : 0),
          powerLvl: main.powerLvl,
          life: main.life,
          speed: main.speed,
          maxSpeed: main.maxSpeed,
          lifetimeMs: main.lifetimeMs,
          perpSpread: spread,
        });
      }
    } else {
      // Shift main slightly and spawn twin parallel shot
      const off = 5;
      if (isHoriz) main.y -= off;
      else main.x -= off;
      engine.spawnBullet({
        weapon: WeaponType.Normal,
        dir: main.dir,
        team: main.team,
        ownerId: main.ownerId,
        x: main.x + (isHoriz ? 0 : off * 2),
        y: main.y + (isHoriz ? off * 2 : 0),
        powerLvl: main.powerLvl,
        life: main.life,
        speed: main.speed,
        maxSpeed: main.maxSpeed,
        lifetimeMs: main.lifetimeMs,
      });
    }
  }

  // Rapid Storm (Rapid Gun)
  if (weapon === WeaponType.Rapid && hasInstalledMod(b, 'rapid_storm')) {
    const forged = isModUpgraded(b, 'rapid_storm');
    const spreads = forged ? [-2, 2] : [engine.rng.random(2) === 0 ? -2 : 2];
    for (const sp of spreads) {
      engine.spawnBullet({
        weapon: WeaponType.Rapid,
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

/** Handle Ricochet Rifling when a player Normal shell hits a wall */
export function handleBulletHitWall(
  engine: GameEngine,
  run: RunState,
  bullet: { id: number; team: number; ownerId: number; weapon: WeaponType; dir: Direction; x: number; y: number; life: number }
): boolean {
  if (bullet.team <= 0 || bullet.weapon !== WeaponType.Normal) return false;
  const owner = engine.tanks.find((t) => t.id === bullet.ownerId && t.isPlayer);
  if (!owner) return false;
  const b = getPlayerBuild(run, owner.playerNum as 1 | 2);
  const mod = getInstalledMod(b, 'ricochet_rifling');
  if (!mod) return false;

  const maxBounces = mod.upgraded ? 2 : 1;
  const key = String(bullet.id);
  const used = run.ricochetCounts[key] ?? 0;
  if (used >= maxBounces) return false;

  run.ricochetCounts[key] = used + 1;
  // Reverse direction and nudge back 6px out of wall
  bullet.dir = ((bullet.dir + 2) & 3) as Direction;
  bullet.x += DIR_DX[bullet.dir] * 6;
  bullet.y += DIR_DY[bullet.dir] * 6;
  engine.playSfx('HitWall');
  return true;
}

/** Handle Incendiary Tip, Forged HE Micro-Fuse, Cluster Warhead, Napalm on bullet kill */
export function handleBulletKill(
  engine: GameEngine,
  run: RunState,
  bullet: { id: number; team: number; ownerId: number; weapon: WeaponType; x: number; y: number; powerLvl: number }
): void {
  delete run.ricochetCounts[String(bullet.id)];
  if (bullet.team <= 0) return;

  const owner = engine.tanks.find((t) => t.id === bullet.ownerId && t.isPlayer);
  if (!owner) return;
  const b = getPlayerBuild(run, owner.playerNum as 1 | 2);
  const tx = Math.floor((bullet.x + 8) / TILE_SIZE);
  const ty = Math.floor((bullet.y + 8) / TILE_SIZE);

  // Incendiary Tip on Normal
  if (bullet.weapon === WeaponType.Normal && hasInstalledMod(b, 'incendiary_tip')) {
    const forged = isModUpgraded(b, 'incendiary_tip');
    engine.spawnFire(tx, ty, bullet.team, bullet.ownerId, forged ? 2 : 1);
    if (forged) {
      engine.spawnFire(tx + 1, ty, bullet.team, bullet.ownerId, 1);
      engine.spawnFire(tx - 1, ty, bullet.team, bullet.ownerId, 1);
      engine.spawnFire(tx, ty + 1, bullet.team, bullet.ownerId, 1);
      engine.spawnFire(tx, ty - 1, bullet.team, bullet.ownerId, 1);
    }
  }

  // Forged HE Micro-Fuse: detonate on ANY impact (0.5s CD)
  if (
    bullet.weapon === WeaponType.Normal &&
    isModUpgraded(b, 'explosive_fuse') &&
    b.impactBlastCdMs <= 0
  ) {
    b.impactBlastCdMs = 500;
    engine.spawnExplosion(bullet.x + 8, bullet.y + 8, bullet.team, bullet.ownerId, 1);
  }

  // Cluster Warhead on Explose
  if (bullet.weapon === WeaponType.Explose && hasInstalledMod(b, 'cluster_warhead')) {
    engine.spawnFire(tx, ty, bullet.team, bullet.ownerId, 1);
    if (isModUpgraded(b, 'cluster_warhead')) {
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
    }
  }

  // Forged Napalm Gel on Fire
  if (bullet.weapon === WeaponType.Fire && isModUpgraded(b, 'napalm_gel')) {
    engine.spawnExplosion(bullet.x + 8, bullet.y + 8, bullet.team, bullet.ownerId, 1);
  }

  // Forged Railgun Accelerator on AP Gun: leaves shockwave blast
  if (bullet.weapon === WeaponType.Armor && isModUpgraded(b, 'railgun_coil')) {
    engine.spawnExplosion(bullet.x + 8, bullet.y + 8, bullet.team, bullet.ownerId, 1);
  }
}

/** Handle kill rewards, Elite/Boss death triggers, ammo regen, shrapnel & siphon relics */
export function handleRoguelikeTankKilled(
  engine: GameEngine,
  run: RunState,
  tank: TankEntity,
  attackerTeam: number,
  attackerId: number
): void {
  if (tank.isPlayer) return;

  run.stats.kills += 1;

  // Check if Elite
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

  // Check if Boss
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
      // Clear remaining escorts dramatically
      for (const e of engine.tanks) {
        if (!e.isPlayer && !e.dead && e.id !== tank.id) {
          e.dead = true;
          engine.spawnFx('_B_48', e.x + 16, e.y + 16);
        }
      }
      engine.enemyPool = [];
      engine.enemiesRemainingToSpawn = 0;
    } else if (bossMeta.bossId === 'twin_rail_striders') {
      // Enrage the surviving twin!
      run.bosses[0].enraged = true;
      const survivor = engine.tanks.find((t) => t.id === run.bosses[0].tankId);
      if (survivor) {
        engine.spawnFloatingText('TWIN ENRAGED!', survivor.x - 20, survivor.y - 16, 'Text', {
          kind: 'localized',
          en: 'TWIN ENRAGED!',
          zh: '双子狂暴!',
        });
      }
    }
  }

  // Spawn Scrap Gold coin(s)
  const baseGold = bossMeta ? 120 : eliteMeta ? 55 : tank.isRed ? 28 : 11;
  const p1 = run.players['1'];
  const redBonus = tank.isRed && hasRelic(p1, 'bounty_ledger') ? 1.5 : 1;
  spawnScrapCoin(run, tank.x + 16, tank.y + 16, Math.round(baseGold * redBonus));

  // Attacker-specific build triggers
  if (attackerTeam === 1 || attackerTeam === 2) {
    const b = getPlayerBuild(run, attackerTeam);
    const attackerTank = engine.tanks.find((t) => t.id === attackerId && !t.dead);
    const stats = computeEffectiveBuildStats(run, b, engine, attackerTank);

    // Special ammo regen
    const extraVanguard = b.chassisId === 'vanguard' && b.specialWeapon === WeaponType.Rapid ? 3 : 0;
    const regen = stats.ammoRegenPerKill + extraVanguard;
    if (regen > 0 && attackerTank) {
      const maxAmmo = WEAPONS[b.specialWeapon].ammoBase * 5;
      attackerTank.specialAmmo = Math.min(maxAmmo, attackerTank.specialAmmo + regen);
      b.specialAmmo = attackerTank.specialAmmo;
    }

    // Overdrive build
    const prevOd = b.overdrivePct;
    const odGain = hasRelic(b, 'combo_battery') ? 18 : 11;
    b.overdrivePct = Math.min(100, b.overdrivePct + odGain);
    if (prevOd < 100 && b.overdrivePct >= 100 && hasRelic(b, 'overdrive_siphon')) {
      if (b.shield < b.maxShield) {
        b.shield += 1;
        if (attackerTank) {
          engine.spawnFloatingText('OVERDRIVE +1 SHD', attackerTank.x - 10, attackerTank.y - 14, 'Text2', {
            kind: 'localized',
            en: 'OVERDRIVE +1 SHD',
            zh: '狂热 +1护盾',
          });
        }
      }
    }

    // Wildfire Accelerant: kills ignite friendly fire at enemy wreck
    if (hasRelic(b, 'wildfire_accelerant')) {
      const tx = Math.floor((tank.x + 16) / TILE_SIZE);
      const ty = Math.floor((tank.y + 16) / TILE_SIZE);
      engine.spawnFire(tx, ty, attackerTeam, attackerId, 1);
    }

    // Chain Reaction Core: every 4th kill triggers LV2 blast + 4-tile fire
    if (hasRelic(b, 'chain_reaction_fuse') && run.stats.kills % 4 === 0) {
      engine.spawnExplosion(tank.x + 16, tank.y + 16, attackerTeam, attackerId, 2);
      const tx = Math.floor((tank.x + 16) / TILE_SIZE);
      const ty = Math.floor((tank.y + 16) / TILE_SIZE);
      engine.spawnFire(tx + 1, ty, attackerTeam, attackerId, 1);
      engine.spawnFire(tx - 1, ty, attackerTeam, attackerId, 1);
      engine.spawnFire(tx, ty + 1, attackerTeam, attackerId, 1);
      engine.spawnFire(tx, ty - 1, attackerTeam, attackerId, 1);
    }

    // Siphon Rounds: every 6 (or 3 forged) kills -> +1 Shield
    if (hasInstalledMod(b, 'vampire_shell')) {
      const interval = isModUpgraded(b, 'vampire_shell') ? 3 : 6;
      if (run.stats.kills % interval === 0 && b.shield < b.maxShield) {
        b.shield += 1;
        if (attackerTank) {
          engine.spawnFloatingText('+1 SHIELD', attackerTank.x, attackerTank.y - 12, 'Text2', {
            kind: 'localized',
            en: '+1 SHIELD',
            zh: '+1 护盾',
          });
        }
      }
    }

    // Crimson Salvage Core: Elite/Boss -> +3 Armor, every 12 kills -> +1 Armor
    if (hasRelic(b, 'epic_vampire_core') && attackerTank) {
      const heal = eliteMeta || bossMeta ? 3 : run.stats.kills % 12 === 0 ? 1 : 0;
      if (heal > 0) {
        b.armor = Math.min(b.maxArmor, b.armor + heal);
        attackerTank.armor = b.armor;
        engine.spawnFloatingText(`+${heal} ARMOR`, attackerTank.x, attackerTank.y - 14, 'Text2', {
          kind: 'localized',
          en: `+${heal} ARMOR`,
          zh: `+${heal} 装甲`,
        });
      }
    }

    // HE Micro-Fuse Lv1: on-kill LV0 blast
    if (hasInstalledMod(b, 'explosive_fuse') && !isModUpgraded(b, 'explosive_fuse')) {
      engine.spawnExplosion(tank.x + 16, tank.y + 16, attackerTeam, attackerId, 0);
    }

    // Shrapnel Core: burst perpendicular / 4-way shrapnel on kill
    if (hasInstalledMod(b, 'shrapnel_pierce')) {
      const forged = isModUpgraded(b, 'shrapnel_pierce');
      const dirs: Direction[] = forged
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
          life: forged ? 3 : 1,
          speed: 9000,
          lifetimeMs: 900,
        });
      }
    }

    // Thermobaric Resonator: secondary blast if killed enemy was near fire
    if (hasRelic(b, 'pyro_detonator')) {
      const tx = Math.floor((tank.x + 16) / TILE_SIZE);
      const ty = Math.floor((tank.y + 16) / TILE_SIZE);
      const nearFire = engine.fires.some(
        (f) => !f.dead && Math.abs(f.tileX - tx) <= 2 && Math.abs(f.tileY - ty) <= 2
      );
      if (nearFire) {
        engine.spawnExplosion(tank.x + 16, tank.y + 16, attackerTeam, attackerId, 1);
      }
    }

    // Seismic Detonator: every 5th kill drops a free mine at wreck
    if (hasRelic(b, 'mine_magnetizer') && run.stats.kills % 5 === 0) {
      const tx = Math.max(2, Math.min(MAP_COLS - 3, Math.round(tank.x / TILE_SIZE)));
      const ty = Math.max(2, Math.min(MAP_ROWS - 3, Math.round(tank.y / TILE_SIZE)));
      engine.mines.push({
        id: run.nextLocalId++ + 600000,
        tileX: tx,
        tileY: ty,
        x: tx * TILE_SIZE + 8,
        y: ty * TILE_SIZE + 8,
        team: attackerTeam,
        ownerId: attackerId,
        level: 3,
        life: 3,
        armMs: 300,
        alpha: 1,
        animPhase: 0,
        dead: false,
      });
    }
  }
}

/** Sync surviving player armor & Repair Nanites after winning a battle */
export function applyPostBattleRecovery(engine: GameEngine, run: RunState): void {
  const builds = getActivePlayerBuilds(engine, run);
  for (const b of builds) {
    const tank = engine.tanks.find((t) => t.isPlayer && t.playerNum === b.playerNum && !t.dead);
    if (tank) {
      b.armor = Math.min(b.maxArmor, Math.max(1, tank.armor));
      b.specialAmmo = tank.specialAmmo;
    } else {
      // Revive fallen 2P ally at 30% armor if partner cleared the room
      b.armor = Math.max(2, Math.round(b.maxArmor * 0.3));
    }
    if (hasRelic(b, 'repair_nanites')) {
      const stacks = b.relics['repair_nanites'] ?? 1;
      b.armor = Math.min(b.maxArmor, b.armor + 2 * stacks);
    }
    if (hasRelic(b, 'flag_bunker_kits')) {
      const stacks = b.relics['flag_bunker_kits'] ?? 1;
      run.flagHp = Math.min(run.flagMaxHp, run.flagHp + stacks);
    }
    if (hasRelic(b, 'merc_insurance')) {
      const stacks = b.relics['merc_insurance'] ?? 1;
      const bonus = 25 * stacks;
      run.gold += bonus;
      run.stats.goldEarned += bonus;
    }
    b.shield = b.maxShield;
  }

  // Auto-collect any leftover Scrap Gold coins on field at victory
  for (const c of run.coins) {
    run.gold += c.value;
    run.stats.goldEarned += c.value;
  }
  run.coins = [];
}
