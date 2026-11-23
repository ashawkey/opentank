import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  AuxItem,
  COOKIE_NAMES,
  CookieType,
  DIFFICULTIES,
  Direction,
  FIXED_TICK_MS,
  HUD_LAYOUT,
  TILE_SIZE,
  WEAPONS,
  WeaponType,
} from '../../data/constants';
import { parseStageDat } from '../../data/stageLoader';
import { GameEngine } from '../gameEngine';
import { createEnemyTank } from '../entities';
import { emptyInput } from '../../input/inputManager';
import {
  formatScoreHud,
  getArmorBarGlyphs,
  getBulletSpriteFrame,
  getExplosionSpriteIndex,
  getTankOverlaySprite,
  getTankSpriteCol,
  getTankSpriteRow,
} from '../../render/renderer';

function loadOfficialStages() {
  const buf = readFileSync(resolve(__dirname, '../../../public/assets/data/Stage.dat'));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return parseStageDat(ab);
}

function startPlaying(difficulty = 2, seed = 100) {
  const sfxLog: string[] = [];
  const stages = loadOfficialStages();
  const engine = new GameEngine(stages, { onPlaySfx: (n) => sfxLog.push(n) }, seed);
  engine.options.difficulty = difficulty;
  engine.startNewGame(false);
  for (let i = 0; i < 25; i++) {
    engine.stepFixedTick(FIXED_TICK_MS, { ...emptyInput(), fireNormal: true }, emptyInput());
  }
  const p1 = engine.tanks.find((t) => t.isPlayer && t.playerNum === 1)!;
  p1.spawnAnimMs = 0;
  p1.invulnMs = 0;
  sfxLog.length = 0; // clear startup SignIn
  return { engine, p1, sfxLog };
}

describe('1:1 Fidelity — Dual-Button Controls (Normal vs Special Attack)', () => {
  it('fires Normal on fireNormal (U/Num4) without consuming specialAmmo, and Special on fireSpecial (I/Num5)', () => {
    const { engine, p1, sfxLog } = startPlaying(2);
    p1.specialWeapon = WeaponType.Explose;
    p1.specialAmmo = 5;
    p1.fireCooldownMs = 0;

    // 1. Press fireNormal -> fires Normal, specialAmmo unchanged
    engine.stepFixedTick(FIXED_TICK_MS, { ...emptyInput(), fireNormal: true }, emptyInput());
    expect(engine.bullets.length).toBe(1);
    expect(engine.bullets[0].weapon).toBe(WeaponType.Normal);
    expect(p1.specialAmmo).toBe(5);
    expect(sfxLog).toContain('S_Normal');

    // Clear cooldown & bullets
    p1.fireCooldownMs = 0;
    p1.activeSlots = 0;
    engine.bullets = [];
    sfxLog.length = 0;

    // 2. Press fireSpecial -> fires Explose directly without any toggle, consumes 1 ammo
    engine.stepFixedTick(FIXED_TICK_MS, { ...emptyInput(), fireSpecial: true }, emptyInput());
    expect(engine.bullets.length).toBe(1);
    expect(engine.bullets[0].weapon).toBe(WeaponType.Explose);
    expect(p1.specialAmmo).toBe(4);
    expect(sfxLog).toContain('S_Explose');

    // 3. When specialAmmo is 0, fireSpecial falls back to Normal cannon
    p1.specialAmmo = 0;
    p1.fireCooldownMs = 0;
    p1.activeSlots = 0;
    engine.bullets = [];
    sfxLog.length = 0;

    engine.stepFixedTick(FIXED_TICK_MS, { ...emptyInput(), fireSpecial: true }, emptyInput());
    expect(engine.bullets.length).toBe(1);
    expect(engine.bullets[0].weapon).toBe(WeaponType.Normal);
    expect(sfxLog).toContain('S_Normal');
  });

  it('gives free ammo on every 3rd Rapid LV3 shot (0x493475)', () => {
    const { engine, p1 } = startPlaying(2);
    p1.specialWeapon = WeaponType.Rapid;
    p1.specialAmmo = 10;
    p1.powerLvl = 3;
    p1.shotCounter = 2; // next shotCounter = 3 -> 3 % 3 === 0 -> free shot!

    engine.tryFireWeapon(p1, WeaponType.Rapid);
    expect(p1.specialAmmo).toBe(10); // +1 free, -1 fired = net 0
    p1.fireCooldownMs = 0;
    engine.tryFireWeapon(p1, WeaponType.Rapid);
    expect(p1.specialAmmo).toBe(9);
  });
});

describe('1:1 Fidelity — Sprite Frame & HUD Layout Invariants', () => {
  it('never shakes/toggles player tank column during movement; upgrades col only at speedLvl + powerLvl >= 3', () => {
    const baseP1 = { isPlayer: true, playerNum: 1 as const, spriteCol: 0, speedLvl: 0, powerLvl: 0 };
    expect(getTankSpriteCol(baseP1)).toBe(0);
    expect(getTankSpriteCol({ ...baseP1, speedLvl: 1, powerLvl: 1 })).toBe(0);
    expect(getTankSpriteCol({ ...baseP1, speedLvl: 2, powerLvl: 1 })).toBe(1);
    expect(getTankSpriteCol({ ...baseP1, speedLvl: 3, powerLvl: 0 })).toBe(1);

    const baseP2 = { isPlayer: true, playerNum: 2 as const, spriteCol: 2, speedLvl: 0, powerLvl: 0 };
    expect(getTankSpriteCol(baseP2)).toBe(2);
    expect(getTankSpriteCol({ ...baseP2, speedLvl: 1, powerLvl: 2 })).toBe(3);

    // Enemy keeps exact archetype spriteCol
    expect(getTankSpriteCol({ isPlayer: false, playerNum: 0, spriteCol: 17, speedLvl: 3, powerLvl: 3 })).toBe(17);
  });

  it('maps bullet sprite frames without 90-degree rotation across all 4 directions', () => {
    // 8-frame sheets (B_Normal, B_Repid, B_Fire): pairs per direction
    expect([getBulletSpriteFrame(Direction.Up, 0, 8), getBulletSpriteFrame(Direction.Up, 4, 8)]).toEqual([0, 1]);
    expect([getBulletSpriteFrame(Direction.Right, 0, 8), getBulletSpriteFrame(Direction.Right, 4, 8)]).toEqual([2, 3]);
    expect([getBulletSpriteFrame(Direction.Down, 0, 8), getBulletSpriteFrame(Direction.Down, 4, 8)]).toEqual([4, 5]);
    expect([getBulletSpriteFrame(Direction.Left, 0, 8), getBulletSpriteFrame(Direction.Left, 4, 8)]).toEqual([6, 7]);

    // 4-frame sheets (B_Armor, B_Explose): 1 frame per direction
    expect(getBulletSpriteFrame(Direction.Up, 4, 4)).toBe(0);
    expect(getBulletSpriteFrame(Direction.Right, 4, 4)).toBe(1);
    expect(getBulletSpriteFrame(Direction.Down, 4, 4)).toBe(2);
    expect(getBulletSpriteFrame(Direction.Left, 4, 4)).toBe(3);
  });

  it('places player status HUD at exact Tank.exe bottom-left (P1) / bottom-right (P2) coordinates', () => {
    // Verified from 0x49931d..0x4994b8 and ScreenHelp.jpg
    expect(HUD_LAYOUT.p1BaseX).toBe(12);
    expect(HUD_LAYOUT.p2BaseX).toBe(506);
    expect(HUD_LAYOUT.scoreY).toBe(10);
    expect(HUD_LAYOUT.livesY).toBe(38);
    expect(HUD_LAYOUT.armorY).toBe(418);
    expect(HUD_LAYOUT.weaponY).toBe(418);
    expect(HUD_LAYOUT.speedY).toBe(446);
    expect(HUD_LAYOUT.powerY).toBe(446);
    expect(HUD_LAYOUT.auxY).toBe(446);
    expect(HUD_LAYOUT.enemyX).toBe(288);
    expect(HUD_LAYOUT.enemyY).toBe(10);

    expect(formatScoreHud(0)).toBe('Sc  000000');
    expect(formatScoreHud(1250)).toBe('Sc  001250');
    expect(getArmorBarGlyphs(4)).toEqual([16, 16]);
    expect(getArmorBarGlyphs(3)).toEqual([16, 17]);
    expect(getArmorBarGlyphs(0)).toEqual([]);
  });
});

describe('1:1 Fidelity — Exact Sound Effect Trigger Matrix', () => {
  it('plays NO wall-hit SFX on brick/concrete/iron/crystal impact, and HitWall2 ONLY on hidden treasure', () => {
    const { engine, p1, sfxLog } = startPlaying(2);
    engine.map.clear();
    p1.x = 10 * TILE_SIZE;
    p1.y = 12 * TILE_SIZE;
    p1.dir = Direction.Up;

    // Place brick, steel, and crystal directly ahead
    for (const wallTile of [24, 40, 56, 60]) {
      engine.map.set1(10, 10, wallTile, false);
      engine.map.set1(11, 10, wallTile, false);
      sfxLog.length = 0;
      p1.fireCooldownMs = 0;
      p1.activeSlots = 0;
      engine.tryFireWeapon(p1, WeaponType.Normal);
      for (let i = 0; i < 20; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
      expect(sfxLog).not.toContain('HitWall');
      expect(sfxLog).not.toContain('HitWall2');
    }

    // Now hide a treasure inside tile (10, 10) and destroy it -> MUST play HitWall2!
    engine.map.set1(10, 10, 36, false); // quarter brick (destroyed in 1 shot)
    engine.map.treasures = [{ active: true, tileX: 10, tileY: 10, cookieId: CookieType.MaxSpeedPower }];
    sfxLog.length = 0;
    p1.fireCooldownMs = 0;
    p1.activeSlots = 0;
    engine.tryFireWeapon(p1, WeaponType.Normal);
    for (let i = 0; i < 20; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(sfxLog).toContain('HitWall2');
  });

  it('plays S_Normal for player Normal shots, NO SFX for enemy Normal shots, and HitTank2 on AP breaking Shield of Moon', () => {
    const { engine, p1, sfxLog } = startPlaying(2);
    engine.map.clear();

    const enemy = createEnemyTank(0, 10 * TILE_SIZE, 8 * TILE_SIZE, DIFFICULTIES[2], engine.rng);
    enemy.spawnAnimMs = 0;
    enemy.invulnMs = 0;
    enemy.dir = Direction.Down;
    enemy.auxItem = AuxItem.ShieldOfMoon;
    engine.tanks.push(enemy);

    // Enemy Normal shot is silent (0x49358d)
    sfxLog.length = 0;
    enemy.fireCooldownMs = 0;
    engine.tryFireWeapon(enemy, WeaponType.Normal);
    expect(sfxLog).not.toContain('S_Normal');

    // Clear enemy bullet & freeze enemy so it keeps facing Down toward P1's incoming shots
    engine.bullets = [];
    engine.holdEnemyMs = 5000;
    p1.x = 10 * TILE_SIZE;
    p1.y = 11 * TILE_SIZE;
    p1.dir = Direction.Up;
    p1.fireCooldownMs = 0;
    p1.activeSlots = 0;
    sfxLog.length = 0;
    engine.tryFireWeapon(p1, WeaponType.Normal);
    for (let i = 0; i < 20; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(sfxLog).toContain('S_Normal');
    expect(sfxLog).toContain('HitTank2'); // Exact 0x493953: ANY Shield of Moon block plays HitTank2!
    expect(enemy.auxItem).toBe(AuxItem.ShieldOfMoon);

    // Player fires AP (life >= 6) at enemy Shield of Moon -> breaks shield, plays HitTank2, grants 1500ms invuln!
    p1.specialWeapon = WeaponType.Armor;
    p1.specialAmmo = 5;
    p1.fireCooldownMs = 0;
    p1.activeSlots = 0;
    sfxLog.length = 0;
    engine.tryFireWeapon(p1, WeaponType.Armor);
    for (let i = 0; i < 40; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(sfxLog).toContain('S_Armor');
    expect(sfxLog).toContain('HitTank2');
    expect(enemy.auxItem).toBe(AuxItem.None);
    expect(enemy.invulnMs).toBeGreaterThan(0);
  });
});

describe('1:1 Fidelity — Exact 25-Cookie Mapping (0x4d2de4 & Cookie.png)', () => {
  it('matches all 25 cookie indices and applies player weapon replace vs stack rules', () => {
    expect(COOKIE_NAMES.length).toBe(25);
    expect(COOKIE_NAMES[CookieType.SpeedUp]).toBe('Speed Up');
    expect(COOKIE_NAMES[CookieType.ArmorUp]).toBe('Armor Up');
    expect(COOKIE_NAMES[CookieType.PowerUp]).toBe('Power Up');
    expect(COOKIE_NAMES[CookieType.LevelUp]).toBe('LEVEL UP');
    expect(COOKIE_NAMES[CookieType.Caisson]).toBe('Caisson');
    expect(COOKIE_NAMES[CookieType.WeaponRapid]).toBe('[ Rapid Gun ]');
    expect(COOKIE_NAMES[CookieType.WeaponMine]).toBe('[ Mine ]');

    const { engine, p1 } = startPlaying(2);
    p1.speedLvl = 0;
    p1.powerLvl = 0;
    p1.armor = 3;
    p1.specialWeapon = WeaponType.Rapid;
    p1.specialAmmo = 50;

    // Cookie 3 (LEVEL UP Star): +1 speed, +1 power, +1 armor
    engine.applyCookieEffect(p1, CookieType.LevelUp);
    expect(p1.speedLvl).toBe(1);
    expect(p1.powerLvl).toBe(1);
    expect(p1.armor).toBe(4);

    // Cookie 19 (Caisson): keeps Rapid, adds +50 ammo -> 100
    engine.applyCookieEffect(p1, CookieType.Caisson);
    expect(p1.specialWeapon).toBe(WeaponType.Rapid);
    expect(p1.specialAmmo).toBe(100);

    // Cookie 23 (Explosion Gun): replaces Rapid, resets ammo to 1x Explose (20)
    engine.applyCookieEffect(p1, CookieType.WeaponExplose);
    expect(p1.specialWeapon).toBe(WeaponType.Explose);
    expect(p1.specialAmmo).toBe(WEAPONS[WeaponType.Explose].ammoBase);

    // Second Cookie 23 (Explosion Gun): same weapon -> stacks +20 -> 40
    engine.applyCookieEffect(p1, CookieType.WeaponExplose);
    expect(p1.specialAmmo).toBe(WEAPONS[WeaponType.Explose].ammoBase * 2);

    // Cookie 18 (MAX Caisson & Armor): full armor 8 & 5x ammo (100)
    engine.applyCookieEffect(p1, CookieType.MaxCaissonArmor);
    expect(p1.armor).toBe(8);
    expect(p1.specialAmmo).toBe(WEAPONS[WeaponType.Explose].ammoBase * 5);

    // Cookie 15 (Hold Enemy): first activation sets 20,000ms, second adds +10,000ms
    engine.applyCookieEffect(p1, CookieType.HoldEnemy);
    expect(engine.holdEnemyMs).toBe(20000);
    engine.applyCookieEffect(p1, CookieType.HoldEnemy);
    expect(engine.holdEnemyMs).toBe(30000);
  });
});

describe('1:1 Fidelity — Ice Turning Inertia & Stage Win/Score Flow', () => {
  it('slides on ice before turning when lacking AntiSkid, but turns crisply with AntiSkid', () => {
    const { engine, p1 } = startPlaying(2);
    engine.map.clear();
    // Fill playfield with ice
    for (let y = 5; y <= 20; y++) {
      for (let x = 5; x <= 20; x++) engine.map.set0(x, y, 0);
    }
    p1.x = 12 * TILE_SIZE;
    p1.y = 12 * TILE_SIZE;
    p1.dir = Direction.Up;
    p1.speed = 650; // full speed
    p1.onIce = true;
    p1.auxItem = AuxItem.None;

    // Request Right turn on ice: speed is 650 (>200), so after 1 command tick it is still facing Up and decelerating!
    engine.stepFixedTick(FIXED_TICK_MS, { ...emptyInput(), right: true }, emptyInput());
    engine.stepFixedTick(FIXED_TICK_MS, { ...emptyInput(), right: true }, emptyInput());
    expect(p1.dir).toBe(Direction.Up);
    expect(p1.speed).toBeLessThan(650);

    // With AntiSkid, onIce becomes false and turn completes quickly
    p1.auxItem = AuxItem.AntiSkid;
    p1.speed = 250;
    for (let i = 0; i < 6; i++) {
      engine.stepFixedTick(FIXED_TICK_MS, { ...emptyInput(), right: true }, emptyInput());
    }
    expect(p1.dir).toBe(Direction.Right);
  });

  it('transitions through stage_out (playing StageWin music + 3s live cookie window + curtain) to stage_score with exact 1P bonus', () => {
    const { engine, p1, sfxLog } = startPlaying(2);
    engine.enemyPool = [];
    engine.enemiesRemainingToSpawn = 0;
    // Record 2 kills for P1 so totalKillPts > 0
    engine.players[0].stageKills[0] = 2;
    p1.spawnAnimMs = 0;

    // 1. Immediately enters stage_out and plays StageWin music at the start of the transition animation!
    engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(engine.state).toBe('stage_out');
    expect(engine.stageOut?.won).toBe(true);
    expect(sfxLog.filter((s) => s === 'StageWin').length).toBe(1);

    // 2. Player can still pick up cookies during the 3000ms live stage_out window!
    engine.spawnCookieAt(p1.x, p1.y, CookieType.SpeedUp, 30000);
    engine.cookies[0].targetX = p1.x;
    engine.cookies[0].targetY = p1.y;
    engine.cookies[0].ageMs = 1500;
    engine.cookies[0].collectible = true;
    const spdBefore = p1.speedLvl;
    engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(p1.speedLvl).toBe(spdBefore + 1);

    // 3. Step through remaining 4000ms stage_out duration (200 ticks) -> transitions to stage_score without re-playing StageWin
    for (let i = 0; i < 205; i++) {
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    }
    expect(engine.state).toBe('stage_score');
    expect(engine.stageScore?.won).toBe(true);
    expect(sfxLog.filter((s) => s === 'StageWin').length).toBe(1);
    // Exact 0x4c977e..0x4c97df & 0x4cb6c2: On Normal (enemyAmmoPct = 100), 1P bonus = 100 * 10 = 1000
    expect(engine.stageScore?.players[0].stageBonus).toBe(1000);
  });

  it('shows spider web Tank_T Row 1 (>5s) and Row 2 (1s..5s) on both frozen enemies AND frozen players, and Row 0 for invuln >=3s', () => {
    const enemy = { isPlayer: false, spawnAnimMs: 0, invulnMs: 0 };
    const player = { isPlayer: true, spawnAnimMs: 0, invulnMs: 5000 };

    // Frozen enemies show spider web Row 1 (>5s), Row 2 (1..5s), none (<=1s)
    expect(getTankOverlaySprite(enemy, 15000, 0, 0)?.row).toBe(1);
    expect(getTankOverlaySprite(enemy, 3000, 0, 0)?.row).toBe(2);
    expect(getTankOverlaySprite(enemy, 800, 0, 0)).toBeNull();

    // Player with 5000ms invuln (not frozen) shows Row 0 (invuln arcs), NEVER Row 1 spider web!
    expect(getTankOverlaySprite(player, 15000, 0, 0)?.row).toBe(0);

    // Frozen player (special enemy picked up spider web) shows spider web Row 1 (>5s) and Row 2 (1..5s)
    expect(getTankOverlaySprite(player, 0, 8000, 0)?.row).toBe(1);
    expect(getTankOverlaySprite(player, 0, 2500, 0)?.row).toBe(2);
    // Once holdPlayerMs <= 1000, falls back to Row 0 invuln shield if invulnMs >= 3000
    expect(getTankOverlaySprite(player, 0, 500, 0)?.row).toBe(0);
  });

  it('preserves current stage on ESC returnToTitle and resumes from current stage on Fire (0x4ca46e)', () => {
    const { engine } = startPlaying(2);
    // Advance to Stage 3 (Record 8 is valid for Normal difficulty 2)
    engine.stageIndex = 8;
    engine.stageNumber = 3;
    engine.players[0].speedLvl = 2;

    engine.returnToTitle();
    expect(engine.state).toBe('title');
    expect(engine.canContinueFromTitle()).toBe(true);
    expect(engine.stageNumber).toBe(3);
    expect(engine.stageIndex).toBe(8);

    // Pressing Fire on Title continues on Stage 3 (NOT resetting to Stage 1!)
    engine.startOrContinueFromTitle(1);
    expect(engine.state).toBe('stage_intro');
    expect(engine.stageNumber).toBe(3);
    expect(engine.stageIndex).toBe(8);
  });
});

describe('1:1 Fidelity — Cookie Flight/Grace, Tank Hit-Flash & Exact Brick Destruction', () => {
  it('flies cookie to target in 250ms and prevents pickup until 1500ms grace completes (0x495588..0x495683)', () => {
    const { engine, p1 } = startPlaying(2);
    engine.map.clear();
    engine.spawnCookieAt(100, 100, CookieType.SpeedUp, 30000);
    const c = engine.cookies[0];
    c.targetX = 320;
    c.targetY = 240;

    // Put player directly on the flight path AND then on the landing spot
    p1.x = 210;
    p1.y = 170;
    p1.speedLvl = 0;

    // Halfway through flight (120ms = 6 ticks): moving fast toward target, NOT collectible
    for (let i = 0; i < 6; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(c.x).toBeGreaterThan(180);
    expect(c.collectible).toBe(false);
    expect(c.dead).toBe(false);

    // At 260ms (13 ticks total): arrived at exact (targetX, targetY), STILL NOT collectible!
    p1.x = c.targetX;
    p1.y = c.targetY;
    for (let i = 0; i < 7; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(c.x).toBe(320);
    expect(c.y).toBe(240);
    expect(c.collectible).toBe(false);
    expect(c.dead).toBe(false);
    expect(p1.speedLvl).toBe(0);

    // At 1400ms (70 ticks total): STILL blinking & uncollectible even with tank sitting on it!
    for (let i = 0; i < 57; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(c.collectible).toBe(false);
    expect(c.dead).toBe(false);

    // Cross 1500ms (6 more ticks -> 1520ms): becomes collectible and picked up immediately!
    for (let i = 0; i < 6; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(c.dead).toBe(true);
    expect(p1.speedLvl).toBe(1);
  });

  it('never flashes enemies constantly; flashes yellow/red ONLY for 250ms when hit (0x492116 & 0x4926bf)', () => {
    const { engine, p1 } = startPlaying(2);
    engine.map.clear();
    engine.holdEnemyMs = 5000;

    // Archetype 13 (odd/red heavy tank, armor 5)
    const enemy = createEnemyTank(13, 10 * TILE_SIZE, 8 * TILE_SIZE, DIFFICULTIES[2], engine.rng);
    enemy.spawnAnimMs = 0;
    enemy.invulnMs = 0;
    enemy.dir = Direction.Down;
    engine.tanks.push(enemy);

    // Before being hit: NEVER uses flash row (4..7) across 50 ticks!
    for (let t = 0; t < 50; t++) {
      expect(getTankSpriteRow(enemy, t)).toBe(Direction.Down);
    }

    // Shoot enemy once (non-lethal, armor 5 -> 4): hitFlashMs becomes 250ms
    p1.x = 10 * TILE_SIZE;
    p1.y = 11 * TILE_SIZE;
    p1.dir = Direction.Up;
    p1.fireCooldownMs = 0;
    engine.tryFireWeapon(p1, WeaponType.Normal);
    for (let i = 0; i < 15; i++) {
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
      if (enemy.hitFlashMs > 0) break;
    }
    expect(enemy.armor).toBe(4);
    expect(enemy.hitFlashMs).toBeGreaterThan(0);
    // While hitFlashMs > 0: alternates between normal row and flash row (dir + 4)
    expect(getTankSpriteRow(enemy, 0)).toBe(Direction.Down);
    expect(getTankSpriteRow(enemy, 1)).toBe(Direction.Down + 4);

    // After 260ms (13 ticks): flash expires and returns to steady normal row
    for (let i = 0; i < 14; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(enemy.hitFlashMs).toBe(0);
    expect(getTankSpriteRow(enemy, 1)).toBe(Direction.Down);
  });

  it('chips full brick into exact directional half-brick even at Power LV3, and indexes _B_Explose as frame*9+shape', () => {
    const { engine, p1 } = startPlaying(2);
    engine.map.clear();
    p1.powerLvl = 3; // Max power Normal bullet STILL has life=1 (0x494088)!

    // Test all 4 directions chipping full brick (24) into directional half-bricks (28..35)
    const dirExpectedRange: [Direction, number, number][] = [
      [Direction.Up, 28, 29],
      [Direction.Right, 30, 31],
      [Direction.Down, 32, 33],
      [Direction.Left, 34, 35],
    ];
    for (const [dir, lo, hi] of dirExpectedRange) {
      engine.map.set1(15, 15, 24, false);
      const res = engine.map.damageWallByBullet(15, 15, dir, 1, engine.rng);
      expect(res.hit).toBe(true);
      expect(res.destroyed).toBe(false);
      const tile = engine.map.get1(15, 15);
      expect(tile).toBeGreaterThanOrEqual(lo);
      expect(tile).toBeLessThanOrEqual(hi);
    }

    // Concrete (40) takes exactly 4 hits of life=1: 40 -> 44 -> 48 -> 52 -> -1
    engine.map.set1(16, 15, 40, false);
    engine.map.damageWallByBullet(16, 15, Direction.Up, 1, engine.rng);
    expect(engine.map.get1(16, 15)).toBe(44);
    engine.map.damageWallByBullet(16, 15, Direction.Up, 1, engine.rng);
    expect(engine.map.get1(16, 15)).toBe(48);
    engine.map.damageWallByBullet(16, 15, Direction.Up, 1, engine.rng);
    expect(engine.map.get1(16, 15)).toBe(52);
    engine.map.damageWallByBullet(16, 15, Direction.Up, 1, engine.rng);
    expect(engine.map.get1(16, 15)).toBe(-1);

    // _B_Explose.png is 8 vertical 48x48 frames of 3x3 (9) tiles -> index = frame * 9 + shape
    expect(getExplosionSpriteIndex(0, 0)).toBe(0);
    expect(getExplosionSpriteIndex(0, 4)).toBe(4);
    expect(getExplosionSpriteIndex(1, 0)).toBe(9);
    expect(getExplosionSpriteIndex(7, 8)).toBe(71);
  });

  it('drops player aux item or downgrades higher stat + grants 750ms invuln on non-lethal hit (0x4926ec)', () => {
    const { engine, p1 } = startPlaying(2);
    engine.map.clear();
    p1.x = 10 * TILE_SIZE;
    p1.y = 12 * TILE_SIZE;
    p1.armor = 4;
    p1.speedLvl = 2;
    p1.powerLvl = 1;
    p1.auxItem = AuxItem.AmphiTank;
    p1.invulnMs = 0;

    // Enemy shoots player once
    const enemy = createEnemyTank(0, 10 * TILE_SIZE, 9 * TILE_SIZE, DIFFICULTIES[2], engine.rng);
    enemy.spawnAnimMs = 0;
    enemy.dir = Direction.Down;
    engine.holdEnemyMs = 5000;
    engine.tanks.push(enemy);
    engine.tryFireWeapon(enemy, WeaponType.Normal);

    for (let i = 0; i < 20; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(p1.armor).toBe(3);
    expect(p1.auxItem).toBe(AuxItem.None); // AmphiTank dropped!
    expect(p1.invulnMs).toBeGreaterThan(0); // +750ms invuln!
    expect(engine.cookies.some((c) => c.cookieType === CookieType.AmphiTank)).toBe(true);

    // Second hit (no aux left): downgrades speedLvl (2 -> 1) since speedLvl > powerLvl
    p1.invulnMs = 0;
    enemy.fireCooldownMs = 0;
    engine.tryFireWeapon(enemy, WeaponType.Normal);
    for (let i = 0; i < 20; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(p1.armor).toBe(2);
    expect(p1.speedLvl).toBe(1);
    expect(p1.powerLvl).toBe(1);
  });
});

describe('1:1 Fidelity — Disassembly Audit Fixes (Fire Rate, Memory of Sea, AP, Mines, Fire, Flag, Cookies)', () => {
  it('decrements fireCooldown by 60 per 25Hz tick (1.5x faster than ms) and starts with 4 lives & 5s/750ms spawn invuln', () => {
    const stages = loadOfficialStages();
    const engine = new GameEngine(stages, {}, 200);
    engine.startNewGame(false);
    expect(engine.players[0].lives).toBe(4);
    const p1 = engine.tanks.find((t) => t.isPlayer)!;
    expect(p1.invulnMs).toBe(5000);
    expect(engine.flag.invulnMs).toBe(20000);

    const enemy = createEnemyTank(0, 10 * TILE_SIZE, 10 * TILE_SIZE, DIFFICULTIES[2], engine.rng);
    expect(enemy.invulnMs).toBe(750);

    // Advance into playing and test Rapid LV0 cooldown: 75 * 6 = 450 units -> ready after 8 control ticks (320ms = 16 ticks)
    for (let i = 0; i < 25; i++) {
      engine.stepFixedTick(FIXED_TICK_MS, { ...emptyInput(), fireNormal: true }, emptyInput());
    }
    p1.spawnAnimMs = 0;
    p1.speedLvl = 0;
    p1.fireCooldownMs = 0;
    engine.tryFireWeapon(p1, WeaponType.Rapid);
    expect(p1.fireCooldownMs).toBe(450);
    for (let i = 0; i < 16; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(p1.fireCooldownMs).toBeLessThanOrEqual(0);
  });

  it('saves and restores loadout on death with Memory of Sea and drops 5s cookie when upgraded (0x49986c / 0x498f10)', () => {
    const { engine, p1 } = startPlaying(2);
    engine.map.clear();
    p1.auxItem = AuxItem.MemoryOfSea;
    p1.speedLvl = 2;
    p1.powerLvl = 2;
    p1.specialWeapon = WeaponType.Armor;
    p1.specialAmmo = 25;
    p1.armor = 1;
    engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());

    // Kill player via Enemy Bomb (bypasses invuln)
    const enemy = createEnemyTank(1, 100, 100, DIFFICULTIES[2], engine.rng);
    enemy.spawnAnimMs = 0;
    engine.tanks.push(enemy);
    engine.applyCookieEffect(enemy, CookieType.Bomb);

    expect(p1.dead).toBe(true);
    expect(engine.players[0].savedMemory).toEqual({
      specialWeapon: WeaponType.Armor,
      specialAmmo: 25,
      speedLvl: 2,
      powerLvl: 2,
    });
    // Upgraded hull (2+2 >= 3) dropped a 5000ms Memory of Sea cookie
    const dropped = engine.cookies.find((c) => c.cookieType === CookieType.MemoryOfSea);
    expect(dropped).toBeDefined();
    expect(dropped?.lifeMs).toBe(5000);

    // Wait 1500ms (76 ticks) for respawn -> loadout restored!
    for (let i = 0; i < 76; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    const respawned = engine.tanks.find((t) => t.isPlayer && !t.dead)!;
    expect(respawned).toBeDefined();
    expect(respawned.specialWeapon).toBe(WeaponType.Armor);
    expect(respawned.specialAmmo).toBe(25);
    expect(respawned.speedLvl).toBe(2);
    expect(respawned.powerLvl).toBe(2);
  });

  it('gives AP bullets 1:1 damage & piercing, Max multi-tile wall cost, and Rapid LV2 diagonal spread', () => {
    const { engine, p1 } = startPlaying(2);
    engine.map.clear();
    engine.holdEnemyMs = 5000;

    // Two 4-armor enemies lined up vertically; LV0 AP has life=8 -> should pierce first (4 dmg) and kill second (4 dmg)!
    const e1 = createEnemyTank(16, 10 * TILE_SIZE, 10 * TILE_SIZE, DIFFICULTIES[2], engine.rng);
    const e2 = createEnemyTank(16, 10 * TILE_SIZE, 7 * TILE_SIZE, DIFFICULTIES[2], engine.rng);
    e1.spawnAnimMs = 0; e1.invulnMs = 0; e1.armor = 4;
    e2.spawnAnimMs = 0; e2.invulnMs = 0; e2.armor = 4;
    engine.tanks.push(e1, e2);

    p1.x = 10 * TILE_SIZE;
    p1.y = 13 * TILE_SIZE;
    p1.dir = Direction.Up;
    p1.powerLvl = 0;
    p1.specialWeapon = WeaponType.Armor;
    p1.specialAmmo = 5;
    p1.fireCooldownMs = 0;
    engine.tryFireWeapon(p1, WeaponType.Armor);
    for (let i = 0; i < 60; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(e1.dead).toBe(true);
    expect(e2.dead).toBe(true);

    // Multi-tile wall cost uses Max (not Sum): LV0 AP (life=8) hitting 2 adjacent full bricks (cost 2 each) loses only 2 life!
    engine.map.set1(10, 11, 24, false);
    engine.map.set1(11, 11, 24, false);
    p1.fireCooldownMs = 0;
    p1.activeSlots = 0;
    engine.tryFireWeapon(p1, WeaponType.Armor);
    const apBullet = engine.bullets[engine.bullets.length - 1];
    for (let i = 0; i < 20; i++) {
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
      if (engine.map.get1(10, 11) === -1) break;
    }
    expect(engine.map.get1(10, 11)).toBe(-1);
    expect(apBullet.life).toBe(6); // 8 - Max(2, 2) = 6, NOT 8 - 4 = 4!

    // Rapid LV2 diagonal spread
    p1.powerLvl = 2;
    p1.specialWeapon = WeaponType.Rapid;
    p1.specialAmmo = 10;
    p1.shotCounter = 0; // next is 1 -> SHOT_OFFSET_LV2[1] = 1
    p1.fireCooldownMs = 0;
    p1.activeSlots = 0;
    engine.tryFireWeapon(p1, WeaponType.Rapid);
    const rapidB = engine.bullets[engine.bullets.length - 1];
    const startX = rapidB.x;
    engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(rapidB.x).not.toBe(startX); // drifted perpendicularly while flying Up!
  });

  it('places mines behind tank, grants AntiSkid LV0-LV2 immunity, permanent LV1+ slow, and non-lethal FlyingTank landing', () => {
    const { engine, p1 } = startPlaying(2);
    engine.map.clear();
    p1.x = 12 * TILE_SIZE;
    p1.y = 12 * TILE_SIZE;
    p1.dir = Direction.Up;
    p1.specialWeapon = WeaponType.Mine;
    p1.specialAmmo = 5;
    p1.fireCooldownMs = 0;
    p1.speed = 600;

    // Mine placed behind tank (y > tank.y when facing Up) and speed clamped <= 200
    expect(engine.tryFireWeapon(p1, WeaponType.Mine)).toBe(true);
    expect(p1.speed).toBe(200);
    expect(engine.mines[0].tileY).toBe(14); // 12 - (-2) = 14 (2 tiles behind!)
    expect(engine.mines[0].armMs).toBe(300);

    // AntiSkid ignores LV2 mine completely
    p1.auxItem = AuxItem.AntiSkid;
    engine.mines.push({
      id: 700,
      tileX: 12,
      tileY: 12,
      x: 12 * TILE_SIZE,
      y: 12 * TILE_SIZE,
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
    expect(engine.mines.some((m) => m.id === 700 && !m.dead)).toBe(true);
    expect(engine.flyingTanks.length).toBe(0);

    // Without AntiSkid, LV2 mine triggers permanent slow + 1 direct dmg + launches FlyingTank; landing keeps surviving tank alive!
    p1.auxItem = AuxItem.None;
    p1.armor = 4;
    p1.invulnMs = 0;
    engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(p1.slowed).toBe(true);
    expect(engine.flyingTanks.length).toBe(1);
    for (let i = 0; i < 120; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(engine.flyingTanks.length).toBe(0);
    expect(p1.dead).toBe(false); // survived landing (no invented 4/99 landing damage!)
    expect(p1.slowed).toBe(true); // still permanently slowed!
    // Picking up an Aux cookie clears permanent slowed status
    engine.applyCookieEffect(p1, CookieType.AmphiTank);
    expect(p1.slowed).toBe(false);
  });

  it('enforces exact cookie pickup rules, +100 base score +1s invuln, Flag Guard 1-tier upgrade, and Bomb non-scoring', () => {
    const { engine, p1 } = startPlaying(2);
    engine.map.clear();
    engine.holdEnemyMs = 5000;

    // Score200 gives exact +200 total (+100 base + 100) and +1000ms invuln
    const scoreBefore = engine.players[0].score;
    p1.invulnMs = 0;
    engine.applyCookieEffect(p1, CookieType.Score200);
    expect(engine.players[0].score - scoreBefore).toBe(200);
    expect(p1.invulnMs).toBe(1000);

    // Helmet gives 25,000ms (or +12,500ms if > 12,500ms) followed by shared +1,000ms cookie invuln at 0x4960ba!
    engine.applyCookieEffect(p1, CookieType.Helmet);
    expect(p1.invulnMs).toBe(26000);
    engine.applyCookieEffect(p1, CookieType.Helmet);
    expect(p1.invulnMs).toBe(39500);

    // Enemy pickup eligibility: no enemy picks up Score; non-red enemy picks up matching weapon
    const normalRapidEnemy = createEnemyTank(4, 100, 100, DIFFICULTIES[2], engine.rng);
    expect(engine.canTankPickupCookie(normalRapidEnemy, CookieType.Score2000)).toBe(false);
    expect(engine.canTankPickupCookie(normalRapidEnemy, CookieType.WeaponRapid)).toBe(true);
    expect(engine.canTankPickupCookie(normalRapidEnemy, CookieType.SpeedUp)).toBe(false);

    // Player Bomb kills invulnerable enemies with NO score or stageKills!
    normalRapidEnemy.spawnAnimMs = 0;
    normalRapidEnemy.invulnMs = 5000;
    engine.tanks.push(normalRapidEnemy);
    const scBeforeBomb = engine.players[0].score;
    engine.applyCookieEffect(p1, CookieType.Bomb);
    expect(normalRapidEnemy.dead).toBe(true);
    expect(engine.players[0].score - scBeforeBomb).toBe(100); // ONLY the +100 cookie base, NO kill score!
    expect(engine.players[0].stageKills[4]).toBe(0);

    // Flag Guard upgrades Brick -> Concrete -> Iron -> Crystal, and Enemy UnGuard fast-forwards 30s restoring saved tiles!
    engine.map.set1(19, 28, 24, false);
    engine.flag.invulnMs = 0;
    engine.applyCookieEffect(p1, CookieType.FlagGuard);
    expect(engine.flag.invulnMs).toBe(10000);
    expect(engine.map.get1(19, 28)).toBeGreaterThanOrEqual(40);
    expect(engine.map.get1(19, 28)).toBeLessThanOrEqual(43); // Concrete
    engine.applyCookieEffect(p1, CookieType.FlagGuard);
    expect(engine.map.get1(19, 28)).toBeGreaterThanOrEqual(56);
    expect(engine.map.get1(19, 28)).toBeLessThanOrEqual(59); // Iron

    const enemyPicker = createEnemyTank(7, 200, 200, DIFFICULTIES[2], engine.rng);
    engine.applyCookieEffect(enemyPicker, CookieType.FlagGuard);
    expect(engine.map.get1(19, 28)).toBe(24); // Restored saved brick (NOT stripped to -1!)
  });

  it('matches exact shadow TL neighbor bitmask (32..33 and 38, not 34..35 and 39)', () => {
    const { engine } = startPlaying(2);
    engine.map.clear();
    engine.map.set1(9, 9, 32, false); // bottom-half brick casts TL diagonal shadow
    expect(engine.map.computeShadowTile(10, 10)).toBe(1);
    engine.map.set1(9, 9, 38, false); // BR quarter brick casts TL diagonal shadow
    expect(engine.map.computeShadowTile(10, 10)).toBe(1);
    engine.map.set1(9, 9, 34, false); // left-half brick does NOT cast TL diagonal shadow
    expect(engine.map.computeShadowTile(10, 10)).toBe(-1);
    engine.map.set1(9, 9, 39, false); // BL quarter brick does NOT cast TL diagonal shadow
    expect(engine.map.computeShadowTile(10, 10)).toBe(-1);
  });
});

describe('1:1 Fidelity — Exact TEnemyTank AI & Special Attack Frequency (0x494c38..0x495080)', () => {
  it('initializes enemy AI state to exact Tank.exe defaults (aiSpecialFirePeriod=120, aiMoveDir in 1..4, aiTickCounter=0)', () => {
    const { engine } = startPlaying(2);
    for (let i = 0; i < 40; i++) {
      const e = createEnemyTank(16, 10 * TILE_SIZE, 10 * TILE_SIZE, DIFFICULTIES[2], engine.rng);
      expect(e.aiSpecialFirePeriod).toBe(120);
      expect(e.aiTickCounter).toBe(0);
      expect(e.aiMoveDir).toBeGreaterThanOrEqual(1);
      expect(e.aiMoveDir).toBeLessThanOrEqual(4);
    }
  });

  it('fires mostly Normal shots with periodic escalating Special bursts scaling monotonically across Difficulties 0..5', () => {
    // Archetype 16 = non-red Explose enemy (weapon=4), archetype 17 = red Explose enemy
    const simulateEnemy = (difficulty: number, archetypeId: number, controlTicks: number) => {
      const { engine, p1 } = startPlaying(difficulty, 777 + difficulty * 31 + archetypeId);
      engine.map.clear();
      // Wall off Flag with crystal (tile 60) so enemy never suicides on invulnerable Flag or destroys it
      for (let x = 19; x <= 22; x++) engine.map.set1(x, 28, 60, false);
      engine.map.set1(19, 29, 60, false);
      engine.map.set1(19, 30, 60, false);
      engine.map.set1(22, 29, 60, false);
      engine.map.set1(22, 30, 60, false);
      // Keep player out of the way and prevent enemy spawner / stage end
      p1.x = 38 * TILE_SIZE;
      p1.y = 28 * TILE_SIZE;
      p1.invulnMs = 999999;
      engine.enemyPool = [0];
      engine.enemiesRemainingToSpawn = 1;
      engine.enemySpawnTimerMs = 999999;

      const enemy = createEnemyTank(archetypeId, 10 * TILE_SIZE, 10 * TILE_SIZE, DIFFICULTIES[difficulty], engine.rng);
      enemy.spawnAnimMs = 0;
      enemy.invulnMs = 0;
      enemy.specialAmmo = 10000;
      enemy.aiSeekFlag = false;
      engine.tanks.push(enemy);

      let normalShots = 0;
      let specialShots = 0;
      let seenBurstStart = false;
      const expectedBurstStart = DIFFICULTIES[difficulty].fireDelayBonus + 6;

      for (let t = 0; t < controlTicks * 2; t++) {
        const prevCount = engine.bullets.length;
        engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
        if (enemy.aiSpecialFirePeriod === expectedBurstStart) {
          seenBurstStart = true;
        }
        for (let b = prevCount; b < engine.bullets.length; b++) {
          const bul = engine.bullets[b];
          if (bul.ownerId === enemy.id) {
            if (bul.weapon === WeaponType.Normal) normalShots++;
            else specialShots++;
            bul.dead = true;
            enemy.activeSlots = Math.max(0, enemy.activeSlots - bul.slotCost);
          }
        }
      }
      expect(enemy.dead).toBe(false);
      return { normalShots, specialShots, seenBurstStart };
    };

    const specialRates: number[] = [];
    for (let diff = 0; diff <= 5; diff++) {
      // 3000 control ticks = 120 seconds of gameplay per difficulty (Rapid enemy arch 4 shows full escalating bursts)
      const res = simulateEnemy(diff, 4, 3000);
      // Enemy MUST fire Normal shots even while holding plenty of specialAmmo (0x494fe0 Command 5)!
      expect(res.normalShots).toBeGreaterThan(15);
      expect(res.specialShots).toBeGreaterThan(0);
      expect(res.seenBurstStart).toBe(true);
      // Even Rapid enemy fires far fewer special shots than old 24%/tick bug (which fired ~400+ in 120s on Normal)
      if (diff <= 2) {
        expect(res.specialShots).toBeLessThan(150);
      }
      specialRates.push(res.specialShots);
    }

    // Hell (diff 5) must fire special attacks dramatically more often than Very Easy (diff 0)
    expect(specialRates[5]).toBeGreaterThan(specialRates[0] * 3);

    // Explose enemy (arch 16) fires mostly Normal shots & sparse Explose shots (old bug fired 0 Normal & ~70+ Explose)
    const exploseNormal = simulateEnemy(2, 16, 3000);
    expect(exploseNormal.normalShots).toBeGreaterThan(20);
    expect(exploseNormal.specialShots).toBeGreaterThan(0);
    expect(exploseNormal.specialShots).toBeLessThan(exploseNormal.normalShots);

    // Red enemy (archetype 17) uses 1.0x period vs non-red 1.5x period -> fires more often than non-red (archetype 16)
    const red = simulateEnemy(2, 17, 3000);
    expect(red.normalShots + red.specialShots).toBeGreaterThan(exploseNormal.normalShots + exploseNormal.specialShots);
  });

  it('makes Mine enemies fire mostly Normal bullets and lay Mines rarely (~1/5 of special triggers, 0x495016)', () => {
    const { engine, p1 } = startPlaying(2, 4242);
    engine.map.clear();
    for (let x = 19; x <= 22; x++) engine.map.set1(x, 28, 60, false);
    engine.map.set1(19, 29, 60, false);
    engine.map.set1(19, 30, 60, false);
    engine.map.set1(22, 29, 60, false);
    engine.map.set1(22, 30, 60, false);
    p1.x = 38 * TILE_SIZE;
    p1.y = 28 * TILE_SIZE;
    p1.invulnMs = 999999;
    engine.enemyPool = [0];
    engine.enemiesRemainingToSpawn = 1;
    engine.enemySpawnTimerMs = 999999;

    // Archetype 20 = non-red Mine enemy
    const enemy = createEnemyTank(20, 10 * TILE_SIZE, 10 * TILE_SIZE, DIFFICULTIES[2], engine.rng);
    enemy.spawnAnimMs = 0;
    enemy.invulnMs = 0;
    enemy.specialAmmo = 500;
    enemy.aiSeekFlag = false;
    engine.tanks.push(enemy);

    let normalShots = 0;
    let minesLaid = 0;
    for (let t = 0; t < 4000; t++) {
      const prevBullets = engine.bullets.length;
      const prevMines = engine.mines.length;
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
      for (let b = prevBullets; b < engine.bullets.length; b++) {
        if (engine.bullets[b].ownerId === enemy.id && engine.bullets[b].weapon === WeaponType.Normal) {
          normalShots++;
          engine.bullets[b].dead = true;
          enemy.activeSlots = Math.max(0, enemy.activeSlots - engine.bullets[b].slotCost);
        }
      }
      if (engine.mines.length > prevMines) {
        minesLaid += engine.mines.length - prevMines;
        engine.mines.length = 0;
      }
    }

    expect(enemy.dead).toBe(false);
    // Over 80 seconds (2000 25Hz ticks) on Normal: ~27 Normal shots from 1/75 + ~15 from 4/5 of special triggers; only ~2..12 mines!
    expect(normalShots).toBeGreaterThan(minesLaid * 3);
    expect(minesLaid).toBeLessThan(25);
  });

  it('triggers Red counter-burst (aiSpecialFirePeriod=6) and counter-turn aiMoveDir ONLY on surviving hit (0x493990..0x4939ea)', () => {
    const { engine, p1 } = startPlaying(2, 555);
    engine.map.clear();
    engine.holdEnemyMs = 5000;

    // Archetype 11 = Red Fire enemy with ShieldOfMoon (100% turn check on hit) and armor=3
    const enemy = createEnemyTank(11, 10 * TILE_SIZE, 8 * TILE_SIZE, DIFFICULTIES[2], engine.rng);
    enemy.spawnAnimMs = 0;
    enemy.invulnMs = 0;
    enemy.dir = Direction.Up; // facing away from P1 so shield doesn't block shot from below
    enemy.aiMoveDir = Direction.Up;
    enemy.aiSpecialFirePeriod = 150;
    engine.tanks.push(enemy);

    p1.x = 10 * TILE_SIZE;
    p1.y = 11 * TILE_SIZE;
    p1.dir = Direction.Up;
    p1.fireCooldownMs = 0;
    engine.tryFireWeapon(p1, WeaponType.Normal);

    for (let i = 0; i < 20; i++) {
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
      if (enemy.armor < 3) break;
    }
    expect(enemy.armor).toBe(2);
    expect(enemy.aiMoveDir).toBe(Direction.Down); // opposite of bullet dir Up (0 -> 2)
    expect(enemy.aiSpecialFirePeriod).toBe(6);    // exact 0x4939e0 counter-burst!
  });

  it('matches exact enemy cookie effects: cap armor at 8, +1000ms invuln, clear slow on 0..3, no Normal->Rapid on Caisson, and exact Max cookie behavior', () => {
    const { engine } = startPlaying(2, 888);
    engine.map.clear();

    // 1. Normal-weapon enemy (arch 0) picking up Caisson (19): stays Normal (does NOT become Rapid!) and gets +1000ms invuln
    const normalEnemy = createEnemyTank(0, 10 * TILE_SIZE, 10 * TILE_SIZE, DIFFICULTIES[2], engine.rng);
    normalEnemy.spawnAnimMs = 0;
    normalEnemy.invulnMs = 0;
    expect(engine.canTankPickupCookie(normalEnemy, CookieType.Caisson)).toBe(true);
    engine.applyCookieEffect(normalEnemy, CookieType.Caisson);
    expect(normalEnemy.specialWeapon).toBe(WeaponType.Normal);
    expect(normalEnemy.invulnMs).toBe(1000);

    // 2. Cookies 0..3 clear permanent Mine slowed status (0x495a1d) and ArmorUp caps enemy HP at 8 (0x4951bc)
    const heavyEnemy = createEnemyTank(15, 14 * TILE_SIZE, 10 * TILE_SIZE, DIFFICULTIES[2], engine.rng); // arch 15: armor 6, red
    heavyEnemy.spawnAnimMs = 0;
    heavyEnemy.invulnMs = 0;
    heavyEnemy.slowed = true;
    engine.applyCookieEffect(heavyEnemy, CookieType.SpeedUp);
    expect(heavyEnemy.slowed).toBe(false);
    expect(heavyEnemy.invulnMs).toBe(1000);

    engine.applyCookieEffect(heavyEnemy, CookieType.ArmorUp); // 6 -> 7
    engine.applyCookieEffect(heavyEnemy, CookieType.ArmorUp); // 7 -> 8
    engine.applyCookieEffect(heavyEnemy, CookieType.ArmorUp); // capped at 8!
    expect(heavyEnemy.armor).toBe(8);

    // 3. Enemy picking up MaxSpeedPower (4) turns even spriteCol enemies visually Red (+1 spriteCol) and does NOT max collector to 4/3
    const greyEnemy = createEnemyTank(16, 18 * TILE_SIZE, 10 * TILE_SIZE, DIFFICULTIES[2], engine.rng); // arch 16: spriteCol 20 (even)
    greyEnemy.spawnAnimMs = 0;
    greyEnemy.invulnMs = 0;
    greyEnemy.speedLvl = -1;
    greyEnemy.powerLvl = 0;
    const redCollector = createEnemyTank(17, 22 * TILE_SIZE, 10 * TILE_SIZE, DIFFICULTIES[2], engine.rng); // arch 17: spriteCol 21 (odd)
    redCollector.spawnAnimMs = 0;
    redCollector.invulnMs = 0;
    redCollector.speedLvl = -1;
    redCollector.powerLvl = 1;
    engine.tanks.push(greyEnemy, redCollector);

    engine.applyCookieEffect(redCollector, CookieType.MaxSpeedPower);
    expect(greyEnemy.spriteCol).toBe(21); // visually turned Red!
    expect(greyEnemy.isRed).toBe(true);
    expect(greyEnemy.auxItem).toBe(AuxItem.MemoryOfSea);
    expect(redCollector.speedLvl).toBe(0); // +1 only (NOT maxed to 4!)
    expect(redCollector.powerLvl).toBe(2); // +1 only (NOT maxed to 3!)
    expect(redCollector.invulnMs).toBe(1000);

    // 4. Enemy picking up MaxCaissonArmor (18) gives +2 armor (capped at 8) and +1x ammo only (NOT 5x max!)
    const ammoBefore = redCollector.specialAmmo;
    redCollector.armor = 7;
    engine.applyCookieEffect(redCollector, CookieType.MaxCaissonArmor);
    expect(redCollector.armor).toBe(8);
    expect(redCollector.specialAmmo).toBe(ammoBefore + WEAPONS[redCollector.specialWeapon].ammoBase);
  });
});
