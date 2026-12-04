import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  AuxItem,
  CookieType,
  DIFFICULTIES,
  Direction,
  ENEMY_ARCHETYPES,
  FIXED_TICK_MS,
  TILE_SIZE,
  WEAPONS,
  WeaponType,
} from '../../data/constants';
import { parseStageDat, scaleStageEnemies, isStageExcluded, generateRandomStage } from '../../data/stageLoader';
import { DelphiRng } from '../rng';
import { TileMap, isHalfBrick, isQuarterBrick } from '../tileMap';
import { createExplosion, applyExplosionWallDamage, getExplosionIntensityAt } from '../entities';
import { GameEngine } from '../gameEngine';
import { emptyInput } from '../../input/inputManager';

function loadOfficialStages() {
  const buf = readFileSync(resolve(__dirname, '../../../public/assets/data/Stage.dat'));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return parseStageDat(ab);
}

describe('Stage.dat Binary Loader & Random Generator', () => {
  it('parses all 52 official stages with valid headers and maps', () => {
    const stages = loadOfficialStages();
    expect(stages.length).toBe(52);
    expect(stages[0].layer0.length).toBe(40 * 30);
    expect(stages[0].layer1.length).toBe(40 * 30);
    expect(stages[0].enemyCounts.length).toBe(24);
    const totalEnemiesS1 = stages[0].enemyCounts.reduce((a, b) => a + b, 0);
    expect(totalEnemiesS1).toBeGreaterThan(0);
    expect(stages[0].enemyAppearMax).toBeGreaterThanOrEqual(4);
  });

  it('scales enemy counts and max-appear count by difficulty', () => {
    const stages = loadOfficialStages();
    const rngEasy = new DelphiRng(42);
    const rngHard = new DelphiRng(42);
    const easy = scaleStageEnemies(stages[0], DIFFICULTIES[0], rngEasy);
    const hard = scaleStageEnemies(stages[0], DIFFICULTIES[5], rngHard);
    expect(hard.total).toBeGreaterThan(easy.total);
    expect(easy.appearMax).toBeGreaterThanOrEqual(4);
    expect(hard.appearMax).toBeLessThanOrEqual(20);
  });

  it('checks difficulty exclusion masks accurately', () => {
    const stages = loadOfficialStages();
    const mock = { ...stages[0], difficultyExcludeMask: 0b000101 };
    expect(isStageExcluded(mock, 0)).toBe(true);
    expect(isStageExcluded(mock, 1)).toBe(false);
    expect(isStageExcluded(mock, 2)).toBe(true);
  });

  it('generates playable enhanced random stages', () => {
    const rng = new DelphiRng(12345);
    const st = generateRandomStage(1, rng);
    expect(st.layer0.length).toBe(1200);
    expect(st.enemyCounts.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    expect(st.enemyAppearMax).toBeGreaterThanOrEqual(4);
    expect(st.enemyAppearMax).toBeLessThanOrEqual(20);
    expect(st.includeMaxSpeedPower).toBe(true);
    expect(st.includeMaxCaissonArmor).toBe(true);
  });
});

describe('TileMap Walls, Shadows, Hidden Treasures & Pathfinding', () => {
  it('progresses full brick -> half brick -> quarter/empty and protects crystal', () => {
    const map = new TileMap();
    const rng = new DelphiRng(99);
    map.set1(10, 10, 24, false); // full brick

    const r1 = map.damageWallByBullet(10, 10, Direction.Up, 1, rng);
    expect(r1.hit).toBe(true);
    expect(isHalfBrick(map.get1(10, 10))).toBe(true);

    // Hit from Right on Top-half brick (28..29) -> HALF_BRICK_DESTROY[1][0] = 37 (quarter)
    const r2 = map.damageWallByBullet(10, 10, Direction.Right, 1, rng);
    expect(r2.hit).toBe(true);
    expect(isQuarterBrick(map.get1(10, 10))).toBe(true);

    const r3 = map.damageWallByBullet(10, 10, Direction.Up, 1, rng);
    expect(r3.destroyed).toBe(true);
    expect(map.get1(10, 10)).toBe(-1);

    // Iron requires bullet life >= 6 (AP bullet)
    map.set1(12, 10, 56, false);
    const ironNormal = map.damageWallByBullet(12, 10, Direction.Up, 1, rng);
    expect(ironNormal.destroyed).toBe(false);
    expect(map.get1(12, 10)).toBe(56);

    const ironAP = map.damageWallByBullet(12, 10, Direction.Up, 8, rng);
    expect(ironAP.destroyed).toBe(true);
    expect(map.get1(12, 10)).toBe(-1);

    // Crystal is indestructible even by AP
    map.set1(14, 10, 60, false);
    const crys = map.damageWallByBullet(14, 10, Direction.Up, 14, rng);
    expect(crys.destroyed).toBe(false);
    expect(map.get1(14, 10)).toBe(60);
  });

  it('reveals hidden treasure when its hiding wall is destroyed', () => {
    const map = new TileMap();
    let revealed: { x: number; y: number; id: number } | null = null;
    map.onTreasureRevealed = (x, y, id) => {
      revealed = { x, y, id };
    };
    map.set1(15, 15, 24, false);
    map.treasures.push({ active: true, tileX: 15, tileY: 15, cookieId: CookieType.MaxSpeedPower });
    map.set1(15, 15, -1, true);
    expect(revealed).toEqual({ x: 15, y: 15, id: CookieType.MaxSpeedPower });
  });

  it('builds 3 BFS pathfields where AmphiTank crosses water while Normal routes around', () => {
    const map = new TileMap();
    // Place horizontal water barrier across row 20
    for (let x = 1; x <= 40; x++) {
      if (x !== 2) map.set0(x, 20, 4); // gap only at x=2
    }
    map.rebuildDistanceField(0);
    map.rebuildDistanceField(1);
    const dNormal = map.get2x2Distance(0, 20, 10);
    const dAmphi = map.get2x2Distance(1, 20, 10);
    expect(dAmphi).toBeLessThan(dNormal);
  });
});

describe('Raycasted Explosions (TExploseSprite)', () => {
  it('chips surrounding bricks at 150ms, leaves iron intact, and is occluded by walls', () => {
    const map = new TileMap();
    const rng = new DelphiRng(77);
    // Put full brick at (11,10), iron at (9,10), and crystal barrier at (10,11) blocking (10,12)
    map.set1(11, 10, 24, false);
    map.set1(9, 10, 56, false);  // iron
    map.set1(10, 11, 60, false); // crystal directly south
    map.set1(10, 12, 24, false); // brick hidden behind crystal

    const exp = createExplosion(10 * TILE_SIZE + 8, 10 * TILE_SIZE + 8, 1, 1, 2, map);
    applyExplosionWallDamage(exp, map, rng);
    expect(isHalfBrick(map.get1(11, 10))).toBe(true); // full brick chipped to half-brick (0x4970f2)
    expect(map.get1(9, 10)).toBe(56);  // iron NEVER destroyed by explosions (0x4970b5)
    expect(map.get1(10, 11)).toBe(60); // crystal survives
    expect(getExplosionIntensityAt(exp, 10 * TILE_SIZE + 8, 12 * TILE_SIZE + 8)).toBe(0);
    expect(map.get1(10, 12)).toBe(24); // brick behind crystal spared!
  });
});

describe('GameEngine Combat, Weapons, Mines, Cookies & Easter Eggs', () => {
  it('applies classic Leonardo and River Easter Egg loadouts', () => {
    const stages = loadOfficialStages();
    const engine = new GameEngine(stages, {}, 7);
    engine.options.p1Name = 'Leonardo';
    engine.options.p2Name = 'River';
    engine.startNewGame(true, 1);

    expect(engine.players[0].specialWeapon).toBe(WeaponType.Explose);
    expect(engine.players[0].specialAmmo).toBe(WEAPONS[WeaponType.Explose].ammoBase * 2);
    expect(engine.players[0].auxItem).toBe(AuxItem.AntiSkid);
    expect(engine.players[0].speedLvl).toBeGreaterThanOrEqual(2);
    expect(engine.players[0].powerLvl).toBeGreaterThanOrEqual(2);

    expect(engine.players[1].specialWeapon).toBe(WeaponType.Fire);
    expect(engine.players[1].auxItem).toBe(AuxItem.AmphiTank);
    expect(engine.players[1].specialAmmo).toBe(WEAPONS[WeaponType.Fire].ammoBase * 3);
  });

  it('enforces enemy cookie effects (Bomb, Hold Enemy, Helmet)', () => {
    const stages = loadOfficialStages();
    const engine = new GameEngine(stages, {}, 11);
    engine.startNewGame(false, 1);
    // Skip intro
    for (let k = 0; k < 25; k++) {
      engine.stepFixedTick(FIXED_TICK_MS, { ...emptyInput(), fireNormal: true }, emptyInput());
    }
    expect(engine.state).toBe('playing');

    const p1Tank = engine.tanks.find((t) => t.isPlayer)!;
    p1Tank.spawnAnimMs = 0;
    p1Tank.invulnMs = 0;

    // Spawn an enemy tank
    const enemy = {
      ...p1Tank,
      id: 999,
      isPlayer: false,
      playerNum: 0 as const,
      team: 0,
      archetypeId: 1,
      spriteCol: 5,
      isRed: true,
      x: 100,
      y: 100,
      armor: 2,
      auxItem: AuxItem.None,
    };
    engine.tanks.push(enemy);

    // Enemy Hold Enemy freezes players for 10s
    engine.applyCookieEffect(enemy, CookieType.HoldEnemy);
    expect(engine.holdPlayerMs).toBe(10000);

    // Enemy Helmet grants Shield of Moon to all enemies
    engine.applyCookieEffect(enemy, CookieType.Helmet);
    expect(enemy.auxItem).toBe(AuxItem.ShieldOfMoon);

    // Enemy Bomb destroys non-invulnerable player tanks
    engine.applyCookieEffect(enemy, CookieType.Bomb);
    expect(p1Tank.dead).toBe(true);
  });

  it('launches FlyingTank on LV2+ mine unless target has Memory of Sea', () => {
    const stages = loadOfficialStages();
    const engine = new GameEngine(stages, {}, 21);
    engine.startNewGame(false, 1);
    for (let k = 0; k < 25; k++) {
      engine.stepFixedTick(FIXED_TICK_MS, { ...emptyInput(), fireNormal: true }, emptyInput());
    }

    const p1 = engine.tanks.find((t) => t.isPlayer)!;
    p1.spawnAnimMs = 0;
    p1.invulnMs = 0;
    p1.x = 160;
    p1.y = 160;
    p1.auxItem = AuxItem.None;

    // Place armed enemy LV2 mine under player
    engine.mines.push({
      id: 888,
      tileX: 10,
      tileY: 10,
      x: 160,
      y: 160,
      team: 0,
      ownerId: 999,
      level: 2,
      life: 3,
      armMs: 0,
      alpha: 1,
      animPhase: 0,
      dead: false,
    });

    engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(engine.flyingTanks.length).toBe(1);
    expect(engine.flyingTanks[0].mineLevel).toBe(2);

    // Step until FlyingTank lands and explodes
    for (let i = 0; i < 120; i++) {
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    }
    expect(engine.flyingTanks.length).toBe(0);
  });

  it('maps Difficulty 0..5 Stage 1 to exact Stage.dat Records 1..6 (never Rec 0 Splash Stage)', () => {
    const stages = loadOfficialStages();
    expect(stages[0].caption).toContain('Splash Stage');

    const expectedCaptions = [
      'Tourist',
      'Yesterday Once More',
      'Be  Careful of ICE',
      'Great Wall',
      'Evil Gate',
      'Hell Gate',
    ];
    for (let diff = 0; diff <= 5; diff++) {
      const engine = new GameEngine(stages, {}, 42);
      engine.options.difficulty = diff;
      engine.startNewGame(false);
      expect(engine.currentStage?.index).toBe(diff + 1);
      expect(engine.currentStage?.caption).toContain(expectedCaptions[diff]);
    }

    // Splash demo loads Record 0
    const splashEngine = new GameEngine(stages, {}, 42);
    splashEngine.startSplashDemo();
    expect(splashEngine.state).toBe('splash');
    expect(splashEngine.currentStage?.index).toBe(0);
  });

  it('stays on Title and High Scores while idle (no attract cycling; demo is a menu entry)', () => {
    const engine = new GameEngine(loadOfficialStages(), {}, 42);
    engine.returnToTitle();
    for (let i = 0; i < 2000; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput()); // 40s
    expect(engine.state).toBe('title');
    engine.showHiscore();
    for (let i = 0; i < 2000; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(engine.state).toBe('hiscore');
  });

  it('runs 300 ticks (6 seconds) of active headless gameplay cleanly', () => {
    const stages = loadOfficialStages();
    const engine = new GameEngine(stages, {}, 1337);
    engine.startNewGame(true, 1);
    // Start playing (advance past 400ms intro guard + fire)
    for (let k = 0; k < 25; k++) {
      engine.stepFixedTick(FIXED_TICK_MS, { ...emptyInput(), fireNormal: true }, emptyInput());
    }
    expect(engine.state).toBe('playing');

    for (let i = 0; i < 300; i++) {
      const p1 = { ...emptyInput(), up: i % 40 < 20, fireNormal: i % 10 === 0 };
      const p2 = { ...emptyInput(), left: i % 30 < 15, fireSpecial: i % 15 === 0 };
      engine.stepFixedTick(FIXED_TICK_MS, p1, p2);
    }

    expect(ENEMY_ARCHETYPES.length).toBe(24);
    expect(engine.tanks.length).toBeGreaterThan(0);
    for (const t of engine.tanks) {
      expect(Number.isFinite(t.x)).toBe(true);
      expect(Number.isFinite(t.y)).toBe(true);
    }
  });
});

describe('Co-op run reverts to single player (settings action)', () => {
  const startCoop = (seed = 7) => {
    const engine = new GameEngine(loadOfficialStages(), {}, seed);
    engine.options.difficulty = 2;
    engine.startNewGame(true, 1);
    return engine;
  };

  it('removes P2 from the field, clears the co-op flags and saves as single player', () => {
    const engine = startCoop();
    expect(engine.twoPlayerMode).toBe(true);
    expect(engine.tanks.filter((t) => t.isPlayer).length).toBe(2);
    const creditsBefore = engine.creditsLeft;

    expect(engine.leaveCoopMode()).toBe(true);
    expect(engine.twoPlayerMode).toBe(false);
    expect(engine.players[1].joined).toBe(false);
    expect(engine.tanks.some((t) => t.isPlayer && t.playerNum === 2)).toBe(false);
    expect(engine.tanks.filter((t) => t.isPlayer && t.playerNum === 1).length).toBe(1);
    expect(engine.creditsLeft).toBe(creditsBefore); // leaving never costs a credit

    const slot = engine.exportSaveSlot();
    expect(slot.twoPlayerMode).toBe(false);
    expect(slot.players[1].joined).toBe(false);

    // No P2 tank reappears over the following seconds
    for (let i = 0; i < 200; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(engine.tanks.some((t) => t.isPlayer && t.playerNum === 2)).toBe(false);
  });

  it('is a no-op without an active co-op run', () => {
    const engine = new GameEngine(loadOfficialStages(), {}, 3);
    expect(engine.leaveCoopMode()).toBe(false);
    engine.startNewGame(false);
    expect(engine.leaveCoopMode()).toBe(false);
    expect(engine.players[0].joined).toBe(true);
  });

  it('keeps Restart Stage solo while vanilla drop-in join can still bring P2 back', () => {
    const engine = startCoop();
    expect(engine.leaveCoopMode()).toBe(true);

    engine.restartCurrentStage();
    expect(engine.twoPlayerMode).toBe(false);
    expect(engine.players[1].joined).toBe(false);
    expect(engine.tanks.some((t) => t.isPlayer && t.playerNum === 2)).toBe(false);

    // Advance past the 400ms stage-intro guard
    for (let k = 0; k < 25; k++) {
      engine.stepFixedTick(FIXED_TICK_MS, { ...emptyInput(), fireNormal: true }, emptyInput());
    }
    expect(engine.state).toBe('playing');

    // P2 pressing Fire with credits left re-joins exactly like a 1P run (0x4ce344 path)
    const creditsBefore = engine.creditsLeft;
    for (let i = 0; i < 5; i++) {
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), { ...emptyInput(), fireNormal: true });
    }
    expect(engine.players[1].joined).toBe(true);
    expect(engine.creditsLeft).toBe(creditsBefore - 1);
    expect(engine.tanks.some((t) => t.isPlayer && t.playerNum === 2)).toBe(true);
  });

  it('protects Flag from friendly bullets by default and honors friendlyFlagDamage toggle', () => {
    const stages = loadOfficialStages();
    const engine = new GameEngine(stages);
    engine.startNewGame(false, 1);
    for (let i = 0; i < 25; i++) {
      engine.stepFixedTick(FIXED_TICK_MS, { ...emptyInput(), fireNormal: true }, emptyInput());
    }
    expect(engine.state).toBe('playing');
    expect(engine.options.friendlyFlagDamage).toBe(false);

    engine.flag.invulnMs = 0;
    const p1 = engine.tanks.find((t) => t.isPlayer && t.playerNum === 1)!;

    // Friendly bullet passes harmlessly when friendlyFlagDamage is false
    engine.spawnBullet({
      weapon: WeaponType.Normal,
      dir: Direction.Down,
      team: 1,
      ownerId: p1.id,
      x: engine.flag.x + 8,
      y: engine.flag.y + 8,
    });
    engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(engine.flag.alive).toBe(true);

    // Enabling friendlyFlagDamage allows friendly bullets to destroy the Flag
    engine.options.friendlyFlagDamage = true;
    engine.spawnBullet({
      weapon: WeaponType.Normal,
      dir: Direction.Down,
      team: 1,
      ownerId: p1.id,
      x: engine.flag.x + 8,
      y: engine.flag.y + 8,
    });
    engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(engine.flag.alive).toBe(false);
  });
});
