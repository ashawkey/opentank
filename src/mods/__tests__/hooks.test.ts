import { describe, expect, it } from 'vitest';
import { AuxItem, CookieType, DIFFICULTIES, Direction, FIXED_TICK_MS, WeaponType } from '../../data/constants';
import { StageData } from '../../data/stageLoader';
import { createEnemyTank } from '../../engine/entities';
import { GameEngine, PlayerInputState } from '../../engine/gameEngine';
import { HookRegistry } from '../hooks';

function emptyInput(): PlayerInputState {
  return {
    up: false,
    down: false,
    left: false,
    right: false,
    fireNormal: false,
    fireSpecial: false,
    join: false,
  };
}

function makeMinimalStage(caption = 'Test Stage', enemyCounts?: number[]): StageData {
  const counts = enemyCounts ? enemyCounts.slice() : new Array(24).fill(0);
  if (!enemyCounts) counts[0] = 2;
  return {
    index: 0,
    caption,
    bgBitmap: '',
    bgColor: '#000000',
    bgHTile: false,
    bgVTile: false,
    enemyCounts: counts,
    enemyAppearMax: 4,
    difficultyExcludeMask: 0,
    includeMaxSpeedPower: false,
    includeMaxCaissonArmor: false,
    siBitmap: '',
    layer0: new Int16Array(40 * 30),
    layer1: new Int16Array(40 * 30),
  };
}

describe('HookRegistry core behavior', () => {
  it('executes listeners in deterministic (priority, insertionOrder) order and supports owner cleanup', () => {
    const registry = new HookRegistry();
    const order: string[] = [];

    expect(registry.has('beforeTick')).toBe(false);

    registry.on('beforeTick', () => order.push('p0-first'), { priority: 0, owner: 'modA' });
    registry.on('beforeTick', () => order.push('p10'), { priority: 10, owner: 'modB' });
    registry.on('beforeTick', () => order.push('p-5'), { priority: -5, owner: 'modA' });
    registry.on('beforeTick', () => order.push('p0-second'), { priority: 0, owner: 'modB' });

    expect(registry.has('beforeTick')).toBe(true);
    expect(registry.count('beforeTick')).toBe(4);

    const dummyCtx = {
      engine: null as unknown as GameEngine,
      dt: 20,
      p1Input: emptyInput(),
      p2Input: emptyInput(),
    };
    registry.emit('beforeTick', dummyCtx);
    expect(order).toEqual(['p-5', 'p0-first', 'p0-second', 'p10']);

    registry.unregisterByOwner('modA');
    expect(registry.count('beforeTick')).toBe(2);

    order.length = 0;
    registry.emit('beforeTick', dummyCtx);
    expect(order).toEqual(['p0-second', 'p10']);

    registry.unregisterByOwner('modB');
    expect(registry.has('beforeTick')).toBe(false);
  });

  it('safely handles unsubscribing during emit', () => {
    const registry = new HookRegistry();
    const calls: string[] = [];
    let unsubFirst = () => {};

    unsubFirst = registry.on('onStateChange', () => {
      calls.push('first');
      unsubFirst();
    });
    registry.on('onStateChange', () => {
      calls.push('second');
    });

    const ctx = {
      engine: null as unknown as GameEngine,
      prevState: 'title' as const,
      nextState: 'playing' as const,
    };
    registry.emit('onStateChange', ctx);
    registry.emit('onStateChange', ctx);

    expect(calls).toEqual(['first', 'second', 'second']);
  });
});

describe('GameEngine Hook integration (Roguelike Mod scenarios)', () => {
  it('supports beforeStageGenerate & afterStageLoad for custom map/wave generation', () => {
    const engine = new GameEngine([makeMinimalStage('Vanilla 1')], {}, 12345);
    let afterLoadCaption = '';

    engine.hooks.on('beforeStageGenerate', (ctx) => {
      const customCounts = new Array(24).fill(0);
      customCounts[1] = 3; // 3 red enemies
      ctx.stage = makeMinimalStage(`Roguelike Floor ${ctx.stageNumber}`, customCounts);
    });

    engine.hooks.on('afterStageLoad', (ctx) => {
      afterLoadCaption = ctx.stage.caption;
      ctx.engine.enemyAppearMax = 2;
    });

    engine.startNewGame(false);
    expect(engine.currentStage?.caption).toBe('Roguelike Floor 1');
    expect(afterLoadCaption).toBe('Roguelike Floor 1');
    expect(engine.enemyAppearMax).toBe(2);
    expect(engine.enemyPool.every((id) => id === 1)).toBe(true);
  });

  it('supports onTankSpawn, computeTankMovementStats, and computeFireStats for tank stat mods', () => {
    const engine = new GameEngine([makeMinimalStage()], {}, 999);

    engine.hooks.on('onTankSpawn', (ctx) => {
      if (ctx.isPlayer) {
        ctx.tank.maxArmor = 12;
        ctx.tank.armor = 10;
      }
    });

    engine.hooks.on('computeTankMovementStats', (ctx) => {
      if (ctx.tank.isPlayer) {
        ctx.maxSpeed = Math.trunc(ctx.maxSpeed * 1.5);
        ctx.accel = Math.trunc(ctx.accel * 2);
      }
    });

    engine.hooks.on('computeFireStats', (ctx) => {
      if (ctx.tank.isPlayer) {
        ctx.cooldownDelta = Math.trunc(ctx.cooldownDelta * 0.5);
        ctx.bulletLife += 2;
        ctx.bulletSpeed += 2000;
      }
    });

    engine.startNewGame(false);
    // Enter playing state
    for (let i = 0; i < 140; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(engine.state).toBe('playing');

    const pTank = engine.tanks.find((t) => t.isPlayer)!;
    expect(pTank.armor).toBe(10);
    expect(pTank.maxArmor).toBe(12);

    // Finish spawn animation
    pTank.spawnAnimMs = 0;
    const moveUp = { ...emptyInput(), up: true };
    for (let i = 0; i < 40; i++) engine.stepFixedTick(FIXED_TICK_MS, moveUp, emptyInput());
    // Vanilla player speedLvl 0 maxSpeed is 650; 1.5x should reach 975
    expect(pTank.speed).toBe(975);

    // Fire normal shot and verify modified bullet stats & cooldown
    pTank.fireCooldownMs = 0;
    const fired = engine.tryFireWeapon(pTank, WeaponType.Normal);
    expect(fired).toBe(true);
    const bullet = engine.bullets[engine.bullets.length - 1];
    expect(bullet.life).toBe(3); // base 1 + 2
    expect(bullet.speed).toBe(9000); // base 7000 + 2000
    expect(pTank.fireCooldownMs).toBe(375); // base 125 * 6 = 750 -> halved to 375
  });

  it('supports beforeTankDamage, afterTankDamage, onTankKilled, beforeEnemyDrop, and cookie pickup hooks', () => {
    const engine = new GameEngine([makeMinimalStage()], {}, 42);
    engine.startNewGame(false);
    for (let i = 0; i < 140; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());

    const pTank = engine.tanks.find((t) => t.isPlayer)!;
    pTank.spawnAnimMs = 0;
    pTank.invulnMs = 0;
    pTank.dir = Direction.Up;

    // Place a red enemy (archetype 1, armor 1 -> buff to 2) right in front of player
    const enemy = createEnemyTank(1, pTank.x, pTank.y - 36, DIFFICULTIES[2], engine.rng);
    enemy.spawnAnimMs = 0;
    enemy.invulnMs = 0;
    enemy.armor = 2;
    engine.tanks.push(enemy);

    const events: string[] = [];

    // Double player damage (crit!)
    engine.hooks.on('beforeTankDamage', (ctx) => {
      if (ctx.attackerTeam === 1) {
        ctx.damage *= 2;
      }
    });

    engine.hooks.on('afterTankDamage', (ctx) => {
      events.push(`dmg:${ctx.damage}:killed=${ctx.killed}`);
    });

    // Award Roguelike gold on kill
    engine.hooks.on('onTankKilled', (ctx) => {
      if (!ctx.tank.isPlayer) {
        const data = engine.getModData('roguelike', () => ({ gold: 0 }));
        data.gold += ctx.tank.isRed ? 30 : 10;
        events.push(`killed:gold=${data.gold}`);
      }
    });

    // Override enemy drop to always drop ExtraLife
    engine.hooks.on('beforeEnemyDrop', (ctx) => {
      ctx.cookieType = CookieType.ExtraLife;
      ctx.lifeMs = 15000;
    });

    // Fire at enemy
    pTank.fireCooldownMs = 0;
    engine.tryFireWeapon(pTank, WeaponType.Normal);
    for (let i = 0; i < 20 && !enemy.dead; i++) {
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    }

    expect(enemy.dead).toBe(true);
    expect(events).toEqual(['dmg:2:killed=true', 'killed:gold=30']);
    expect(engine.cookies.length).toBe(1);
    expect(engine.cookies[0].cookieType).toBe(CookieType.ExtraLife);
    expect(engine.cookies[0].lifeMs).toBe(15000);

    // Intercept cookie pickup
    let pickupIntercepted = false;
    engine.hooks.on('beforeCookiePickup', (ctx) => {
      if (ctx.cookie === CookieType.ExtraLife) {
        pickupIntercepted = true;
        ctx.cancel = true;
      }
    });
    const livesBefore = engine.players[0].lives;
    engine.applyCookieEffect(pTank, CookieType.ExtraLife);
    expect(pickupIntercepted).toBe(true);
    expect(engine.players[0].lives).toBe(livesBefore);
  });

  it('supports beforeStageAdvance deferral for Roguelike Shop UI and resumes via advanceToNextStage()', () => {
    const engine = new GameEngine([makeMinimalStage('Stage 1'), makeMinimalStage('Stage 2')], {}, 77);
    let shopOpenedCount = 0;

    engine.hooks.on('beforeStageAdvance', (ctx) => {
      shopOpenedCount++;
      ctx.cancel = true; // Pause progression to open shop
    });

    engine.startNewGame(false);
    // Enter playing
    for (let i = 0; i < 140; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(engine.state).toBe('playing');

    // Clear all enemies to win stage
    engine.enemyPool = [];
    engine.enemiesRemainingToSpawn = 0;
    engine.tanks = engine.tanks.filter((t) => t.isPlayer);

    // Step through stage_out (4000ms) + stage_score (6000ms) + extra ticks
    for (let i = 0; i < 600; i++) {
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    }

    // Should have fired beforeStageAdvance exactly ONCE and stayed at stageNumber 1
    expect(shopOpenedCount).toBe(1);
    expect(engine.state).toBe('stage_score');
    expect(engine.stageNumber).toBe(1);

    // Player finishes shopping -> mod resumes progression
    engine.advanceToNextStage();
    expect(engine.stageNumber).toBe(2);
    expect(engine.state).toBe('stage_intro');
  });

  it('persists modData across SaveSlot export/load, Restart Stage, and reflects in computeSyncHash()', () => {
    const engine = new GameEngine([makeMinimalStage()], {}, 555);
    engine.startNewGame(false);

    const hashWithoutModData = engine.computeSyncHash();
    const state = engine.getModData('roguelike', () => ({ gold: 50, relics: ['vampire'] }));
    const hashWithGold50 = engine.computeSyncHash();
    expect(hashWithGold50).not.toBe(hashWithoutModData);

    // Export save slot
    let exportHookCalled = false;
    let loadHookCalled = false;
    engine.hooks.on('onExportSave', () => {
      exportHookCalled = true;
    });
    engine.hooks.on('onLoadSave', () => {
      loadHookCalled = true;
    });

    const slot = engine.exportSaveSlot('Roguelike Run');
    expect(exportHookCalled).toBe(true);
    expect(slot.modData).toEqual({ roguelike: { gold: 50, relics: ['vampire'] } });

    // Mutate modData mid-stage and verify restartCurrentStage restores snapshot (which had empty modData at stage start)
    state.gold = 999;
    engine.restartCurrentStage();
    expect(engine.modData).toEqual({});

    // Load save slot and verify modData restored
    engine.loadSaveSlot(slot);
    expect(loadHookCalled).toBe(true);
    expect(engine.getModData('roguelike')).toEqual({ gold: 50, relics: ['vampire'] });
  });

  it('supports Phase 0 hooks: onNewGame, checkTankAux, afterBulletSpawn, onBulletHitWall, onBulletKill, beforeFlagDestroy, beforeEnemyAiControl, onPlayerDeath, checkStageOutcome', () => {
    const engine = new GameEngine([makeMinimalStage()], {}, 2026);
    let newGameDeferred = false;

    engine.hooks.on('onNewGame', (ctx) => {
      newGameDeferred = true;
      ctx.cancelBeginStage = true;
    });
    engine.startNewGame(false);
    expect(newGameDeferred).toBe(true);
    expect(engine.state).toBe('title'); // beginStage deferred!

    engine.beginStage();
    for (let i = 0; i < 140; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(engine.state).toBe('playing');

    const pTank = engine.tanks.find((t) => t.isPlayer)!;
    pTank.spawnAnimMs = 0;
    pTank.invulnMs = 0;

    // 1. checkTankAux enables stacking multiple Aux capabilities simultaneously
    engine.hooks.on('checkTankAux', (ctx) => {
      if (ctx.tank.isPlayer && (ctx.aux === AuxItem.AmphiTank || ctx.aux === AuxItem.ShieldOfMoon)) {
        ctx.hasAux = true;
      }
    });
    expect(engine.hasTankAux(pTank, AuxItem.AmphiTank)).toBe(true);
    expect(engine.hasTankAux(pTank, AuxItem.ShieldOfMoon)).toBe(true);
    expect(engine.hasTankAux(pTank, AuxItem.AntiSkid)).toBe(false);

    // 2. afterBulletSpawn & spawnBullet (multi-shot)
    let afterSpawnCount = 0;
    engine.hooks.on('afterBulletSpawn', (ctx) => {
      if (ctx.tank.isPlayer) {
        afterSpawnCount++;
        ctx.engine.spawnBullet({
          weapon: WeaponType.Normal,
          dir: ctx.bullet.dir,
          team: ctx.bullet.team,
          ownerId: ctx.bullet.ownerId,
          x: ctx.bullet.x + 8,
          y: ctx.bullet.y,
        });
      }
    });
    pTank.fireCooldownMs = 0;
    engine.tryFireWeapon(pTank, WeaponType.Normal);
    expect(afterSpawnCount).toBe(1);
    expect(engine.bullets.length).toBe(2);

    // 3. onBulletHitWall (ricochet) & onBulletKill
    let wallRicocheted = false;
    let bulletKilledCount = 0;
    engine.hooks.on('onBulletHitWall', (ctx) => {
      if (!wallRicocheted) {
        wallRicocheted = true;
        ctx.bullet.dir = ((ctx.bullet.dir + 2) & 3) as Direction;
        ctx.cancel = true;
      }
    });
    engine.hooks.on('onBulletKill', () => {
      bulletKilledCount++;
    });
    // Place a brick directly above bullet[0]
    const b0 = engine.bullets[0];
    b0.dir = Direction.Up;
    const tx = Math.trunc(b0.x / 16);
    const ty = Math.trunc(b0.y / 16);
    engine.map.set1(tx, Math.max(1, ty - 1), 60, false); // crystal wall
    for (let i = 0; i < 12; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(wallRicocheted).toBe(true);
    expect(b0.dir).toBe(Direction.Down);

    // 4. beforeFlagDestroy (multi-HP Flag)
    let flagHp = 2;
    engine.flag.invulnMs = 0;
    engine.hooks.on('beforeFlagDestroy', (ctx) => {
      flagHp--;
      if (flagHp > 0) ctx.cancel = true;
    });
    engine.spawnBullet({
      weapon: WeaponType.Normal,
      dir: Direction.Down,
      team: 0,
      ownerId: 999,
      x: engine.flag.x + 8,
      y: engine.flag.y - 4,
    });
    for (let i = 0; i < 6; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(flagHp).toBe(1);
    expect(engine.flag.alive).toBe(true);
    expect(bulletKilledCount).toBeGreaterThan(0);

    // 5. beforeEnemyAiControl (Boss AI override)
    let bossAiTicks = 0;
    const boss = createEnemyTank(14, 160, 160, DIFFICULTIES[2], engine.rng);
    boss.spawnAnimMs = 0;
    engine.tanks.push(boss);
    engine.hooks.on('beforeEnemyAiControl', (ctx) => {
      if (ctx.tank.id === boss.id) {
        bossAiTicks++;
        ctx.engine.commandTank(ctx.tank, Direction.Right);
        ctx.cancel = true;
      }
    });
    for (let i = 0; i < 6; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(bossAiTicks).toBeGreaterThan(0);

    // 6. onPlayerDeath (death-defy)
    let deathDefied = false;
    engine.hooks.on('onPlayerDeath', (ctx) => {
      if (!deathDefied) {
        deathDefied = true;
        ctx.tank.dead = false;
        ctx.tank.armor = 1;
        ctx.tank.invulnMs = 3000;
        ctx.cancel = true;
      }
    });
    const livesBefore = engine.players[0].lives;
    engine.damageTank(pTank, 99, 0, boss.id);
    expect(deathDefied).toBe(true);
    expect(pTank.dead).toBe(false);
    expect(pTank.armor).toBe(1);
    expect(engine.players[0].lives).toBe(livesBefore);

    // 7. checkStageOutcome (custom instant win)
    engine.hooks.on('checkStageOutcome', (ctx) => {
      ctx.outcome = 'win';
      ctx.handled = true;
    });
    engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(engine.state).toBe('stage_out');
    expect(engine.stageOut?.won).toBe(true);
  });

  it('emits onBulletBlocked when the Shield of Moon stops a shell (the vanilla block is unchanged)', () => {
    const engine = new GameEngine([makeMinimalStage()], {}, 4242);
    engine.startNewGame(false);
    for (let i = 0; i < 140; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    const pTank = engine.tanks.find((t) => t.isPlayer)!;
    pTank.spawnAnimMs = 0;
    pTank.invulnMs = 0;
    for (const e of engine.tanks) if (!e.isPlayer) e.dead = true;
    engine.tanks = engine.tanks.filter((t) => !t.dead);
    engine.enemyPool = [];
    engine.enemiesRemainingToSpawn = 0;
    engine.bullets = [];

    // A shield tank 4 tiles above the player, shield facing down; its AI is held so the facing never changes
    const shield = createEnemyTank(0, pTank.x, pTank.y - 4 * 16, DIFFICULTIES[2], engine.rng);
    shield.spawnAnimMs = 0;
    shield.invulnMs = 0;
    shield.armor = 10;
    shield.maxArmor = 10;
    shield.isRed = false;
    shield.auxItem = AuxItem.ShieldOfMoon;
    shield.dir = Direction.Down;
    engine.tanks.push(shield);
    engine.hooks.on('beforeEnemyAiControl', (ctx) => {
      if (ctx.tank.id === shield.id) ctx.cancel = true;
    });

    let blocked = 0;
    engine.hooks.on('onBulletBlocked', (ctx) => {
      expect(ctx.tank.id).toBe(shield.id);
      blocked++;
    });

    engine.spawnBullet({ weapon: WeaponType.Rapid, dir: Direction.Up, team: 1, ownerId: pTank.id, x: pTank.x + 8, y: pTank.y - 8 });
    for (let i = 0; i < 40 && engine.bullets.some((b) => !b.dead); i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(blocked).toBe(1);
    expect(shield.armor).toBe(10); // damage still blocked
    expect(engine.bullets.some((b) => !b.dead && b.ownerId === pTank.id)).toBe(false); // shell destroyed
  });
});
