import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AuxItem, CookieType, DIFFICULTIES, Direction, FIXED_TICK_MS, WeaponType } from '../../data/constants';
import { createEnemyTank, TankEntity } from '../../engine/entities';
import { BattleManager, ROGUELIKE_BATTLE_ID } from '../../data/battleManager';
import { GameEngine } from '../../engine/gameEngine';
import { DelphiRng } from '../../engine/rng';
import { emptyInput } from '../../input/inputManager';
import { ModHost } from '../modHost';
import { ironProtocolMod, ironProtocolTestOptions } from '../builtin/roguelike';
import { CHASSIS_LIST, getChassisDef } from '../builtin/roguelike/content/chassis';
import { RELICS, getRelicDef } from '../builtin/roguelike/content/relics';
import { BASE_RELICS } from '../builtin/roguelike/content/relics/base';
import { EXPANSION_RELICS } from '../builtin/roguelike/content/relics/expansion';
import { advanceToNextAct } from '../builtin/roguelike/core/runDirector';
import { computeEffectiveBuildStats } from '../builtin/roguelike/core/statPipeline';
import { AMMO_SCAVENGER_KILLS, SUB_MORTAR, SUB_WEAPONS, ammoPrinterTicks, ammoScavengerKillsPerRound, shellRecyclerShots, subAmmoBase } from '../builtin/roguelike/content/weapons';
import { RL_GLYPH } from '../builtin/roguelike/render/iconAtlas';
import { CHASSIS_TANK_SPRITE_COL } from '../builtin/roguelike/render/visualRegistry';
import {
  ammoCookieRefillFor,
  createFreshRunState,
  getRunState,
  grantRelicToBuild,
  maxAmmoFor,
  switchSubWeapon,
  syncBuildCapacities,
} from '../builtin/roguelike/state';
import {
  applyPostBattleRecovery,
  handleBulletHitWall,
  handleRoguelikeTankKilled,
  initRoguelikeBattleField,
  updateRoguelikeTick,
} from '../builtin/roguelike/systems/combatSystem';
import {
  generateDraftOptions,
  generateShopStock,
  getBuildTags,
  getEligibleRelics,
  getShopPriceMult,
  handleRoguelikeCookiePickup,
  relicWeight,
} from '../builtin/roguelike/systems/lootSystem';
import {
  applyRunToMeta,
  createDefaultMetaProfile,
  formatUnlockLabel,
  loadMetaProfile,
} from '../builtin/roguelike/systems/metaProgression';
import { resetBattlePassives } from '../builtin/roguelike/systems/playerPassives';
import { STORAGE_ROGUELIKE_META, type ChassisId, type RunState } from '../builtin/roguelike/types';

const NEW_CHASSIS: readonly ChassisId[] = ['falcon', 'tempest', 'scavenger', 'warden'];

function bootRoguelike(seed: number) {
  const engine = new GameEngine([], {}, seed);
  const bm = new BattleManager();
  engine.setBattle(bm.getBattle(ROGUELIKE_BATTLE_ID)!);
  const host = new ModHost(engine);
  host.register(ironProtocolMod, { defaultEnabled: true });
  engine.startNewGame(false);
  for (let i = 0; i < 140; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
  const run = getRunState(engine);
  const b = run.players['1'];
  const pTank = engine.tanks.find((t) => t.isPlayer && t.playerNum === 1)!;
  pTank.spawnAnimMs = 0;
  pTank.invulnMs = 0;
  // Empty arena: no stray enemies / shells / fires
  for (const e of engine.tanks) if (!e.isPlayer) e.dead = true;
  engine.tanks = engine.tanks.filter((t) => !t.dead);
  engine.enemyPool = [];
  engine.enemiesRemainingToSpawn = 0;
  engine.bullets = [];
  engine.fires = [];
  engine.mines = [];
  const spawnEnemy = (x: number, y: number, armor = 10): TankEntity => {
    const e = createEnemyTank(0, x, y, DIFFICULTIES[2], engine.rng);
    e.spawnAnimMs = 0;
    e.invulnMs = 0;
    e.armor = armor;
    e.maxArmor = armor;
    e.isRed = false;
    engine.tanks.push(e);
    return e;
  };
  /** Sub-weapon style kill (no main shell near the wreck) credited to P1 */
  const kill = (e: TankEntity) => {
    engine.bullets = [];
    e.armor = 1;
    engine.damageTank(e, 5, 1, pTank.id);
  };
  /** One main-cannon shot from a ready (full-magazine) cannon */
  const fireMain = () => {
    pTank.fireCooldownMs = 0;
    b.magReloading = false;
    if ((b.magAmmo ?? 1) <= 0) b.magAmmo = undefined;
    engine.tryFireWeapon(pTank, WeaponType.Normal);
    return engine.bullets[engine.bullets.length - 1];
  };
  return { engine, host, run, b, pTank, spawnEnemy, kill, fireMain };
}

function pushFire(engine: GameEngine, tileX: number, tileY: number): void {
  engine.fires.push({
    id: 900000 + engine.fires.length,
    tileX,
    tileY,
    team: 1,
    ownerId: 0,
    level: 1,
    lifeMs: 60000,
    spreadCooldownMs: 1e9,
    igniteTimerMs: 1e9,
    igniteDone: true,
    activeDelayMs: 0,
    animPhase: 0,
    dead: false,
  });
}

function tankTile(t: TankEntity): [number, number] {
  return [Math.floor((t.x + 16) / 16), Math.floor((t.y + 16) / 16)];
}

function clearAround(engine: GameEngine, t: TankEntity, r = 3): void {
  const [tx, ty] = tankTile(t);
  for (let y = ty - r; y <= ty + r; y++) for (let x = tx - r; x <= tx + r; x++) engine.map.set1(x, y, -1, false);
}

const mainStats = (run: RunState, b: RunState['players']['1'], engine?: GameEngine, tank?: TankEntity) =>
  computeEffectiveBuildStats(run, b, engine, tank, WeaponType.Normal);

describe('Iron Protocol: expansion relics, chassis & meta unlocks', () => {
  beforeAll(() => {
    ironProtocolTestOptions.quickStart = true;
  });
  afterAll(() => {
    ironProtocolTestOptions.quickStart = false;
  });

  // ------------------------------------------------------------------ catalog

  it('validates the relic catalog: ids, one sentence, boss "but", glyphs, tags and rarity spread', () => {
    expect(RELICS.length).toBeGreaterThanOrEqual(100);
    expect(new Set(RELICS.map((r) => r.id)).size).toBe(RELICS.length);
    for (const r of RELICS) {
      const en = typeof r.description === 'string' ? r.description : r.description.en;
      const zh = typeof r.description === 'string' ? r.description : r.description.zh;
      expect(en.split('. ').length, r.id).toBe(1);
      expect(zh.length, r.id).toBeGreaterThan(0);
      if (r.rarity === 'boss' && r.id !== 'aux_memory_sea') expect(en, r.id).toMatch(/but/);
      expect(RL_GLYPH[r.id], r.id).toBeTypeOf('number');
    }
    for (const r of [...BASE_RELICS, ...EXPANSION_RELICS]) expect(r.tags?.length ?? 0, r.id).toBeGreaterThan(0);
    const count = (rarity: string) => EXPANSION_RELICS.filter((r) => r.rarity === rarity).length;
    expect(count('common')).toBeGreaterThanOrEqual(15);
    expect(count('rare')).toBeGreaterThanOrEqual(15);
    expect(count('boss')).toBeGreaterThanOrEqual(9);
    expect(count('cursed')).toBeGreaterThanOrEqual(5);
  });

  it('never offers cursed relics in drafts / shops, and co-op relics only in 2-player runs', () => {
    const solo = createFreshRunState('vanguard', 0);
    const offered = new Set<string>();
    for (let seed = 0; seed < 150; seed++) {
      solo.battlePerfect = seed % 2 === 0;
      for (const o of generateDraftOptions(solo, false, seed % 3 === 0, new DelphiRng(seed))) if (o.kind === 'relic') offered.add(o.refId);
      for (const o of generateDraftOptions(solo, true, false, new DelphiRng(seed + 7))) if (o.kind === 'relic') offered.add(o.refId);
      for (const o of generateShopStock(solo, new DelphiRng(seed + 13))) if (o.kind === 'relic') offered.add(o.refId);
    }
    for (const id of offered) {
      expect(getRelicDef(id)?.rarity, id).not.toBe('cursed');
      expect(getRelicDef(id)?.tags?.includes('coop'), id).toBeFalsy();
    }
    const coop = createFreshRunState('vanguard', 0);
    coop.playerCount = 2;
    const coopIds = getEligibleRelics(coop.players['1'], ['common', 'rare'], coop).map((r) => r.id);
    expect(coopIds).toContain('buddy_beacon');
    expect(coopIds).toContain('tandem_link');
    expect(getEligibleRelics(solo.players['1'], ['common', 'rare'], solo).map((r) => r.id)).not.toContain('buddy_beacon');
  });

  it('weights drafts toward relics sharing an archetype tag, deterministically, keeping stack halving', () => {
    const run = createFreshRunState('vanguard', 0);
    const b = run.players['1'];
    const scorch = getRelicDef('scorch_marker')!;
    const plain = relicWeight(b, scorch);
    grantRelicToBuild(b, 'incendiary_tip', true, run);
    expect(getBuildTags(b).has('fire')).toBe(true);
    expect(relicWeight(b, scorch)).toBe(Math.floor((plain * 150) / 100));
    // Owned copies still halve the (boosted) weight
    const purse = getRelicDef('coin_purse')!;
    grantRelicToBuild(b, 'coin_purse', true, run);
    expect(relicWeight(b, purse)).toBe(Math.floor((70 * 150) / 100) >> 1);
    // Chassis / main gun tags count too; gun-specific relics for another gun are damped
    const falcon = createFreshRunState('falcon', 0).players['1'];
    expect(relicWeight(falcon, getRelicDef('rail_capacitor')!)).toBe(45);
    expect(relicWeight(createFreshRunState('vanguard', 0).players['1'], getRelicDef('rail_capacitor')!)).toBe(15);

    // Same seed -> same draft; a fire build sees more fire relics over many drafts
    const fireRun = createFreshRunState('vanguard', 0);
    grantRelicToBuild(fireRun.players['1'], 'incendiary_tip', true, fireRun);
    const fireClone = JSON.parse(JSON.stringify(fireRun)) as RunState;
    expect(generateDraftOptions(fireRun, false, false, new DelphiRng(42))).toEqual(
      generateDraftOptions(fireClone, false, false, new DelphiRng(42))
    );
    const plainRun = createFreshRunState('vanguard', 0);
    grantRelicToBuild(plainRun.players['1'], 'reactive_armor', true, plainRun);
    const fireOffers = (r: RunState) => {
      let n = 0;
      for (let seed = 0; seed < 400; seed++) {
        for (const o of generateDraftOptions(r, false, false, new DelphiRng(1000 + seed))) {
          if (o.kind === 'relic' && getRelicDef(o.refId)?.tags?.includes('fire')) n++;
        }
      }
      return n;
    };
    expect(fireOffers(fireRun)).toBeGreaterThan(fireOffers(plainRun) * 1.2);
  });

  // ------------------------------------------------------------------ chassis

  it('builds the 4 new chassis with unique starting guns, sprites and unlock text', () => {
    expect(CHASSIS_LIST.length).toBe(9);
    const startGuns = CHASSIS_LIST.map((c) => c.startingMain);
    const cols = Object.values(CHASSIS_TANK_SPRITE_COL);
    expect(new Set(cols).size).toBe(cols.length);
    for (const c of CHASSIS_LIST) expect(CHASSIS_TANK_SPRITE_COL[c.id], c.id).toBeTypeOf('number');
    const expected: Record<string, { gun: string; hull: number; relics: string[] }> = {
      falcon: { gun: 'railgun', hull: 4, relics: [] },
      tempest: { gun: 'gatling', hull: 5, relics: [] },
      scavenger: { gun: 'scatter', hull: 4, relics: [] },
      warden: { gun: 'standard', hull: 7, relics: [] },
    };
    for (const id of NEW_CHASSIS) {
      const c = CHASSIS_LIST.find((x) => x.id === id)!;
      const req = c.unlockRequirement as { en: string; zh: string } | undefined;
      expect(req?.en, id).toMatch(/Unlock/);
      expect(req?.zh.length, id).toBeGreaterThan(0);
      const run = createFreshRunState(id, 0);
      const b = run.players['1'];
      expect(b.mainGun).toBe(expected[id].gun);
      expect(b.maxHull).toBe(expected[id].hull);
      expect(b.hull).toBe(b.maxHull);
      expect(Object.keys(b.relics)).toEqual(expected[id].relics);
      if (id !== 'warden') expect(startGuns.filter((g) => g === c.startingMain).length, id).toBe(1);
    }
    expect(createFreshRunState('warden', 0).flagMaxHp).toBe(4);
    expect(createFreshRunState('warden', 4).flagMaxHp).toBe(3);
  });

  it('Falcon: Long Shot damage grows with distance (2 tiles +1, 4 tiles +2, 8 tiles +3)', () => {
    const { engine, b, pTank, spawnEnemy } = bootRoguelike(101);
    spawnEnemy(600, 40, 99); // keeps the battle running
    engine.holdEnemyMs = 1e9;
    b.chassisId = 'falcon';
    // Fires from the hull: the shell is alive next to the target when the hit lands
    const hitAt = (tiles: number) => {
      const e = spawnEnemy(pTank.x, pTank.y - tiles * 16, 20);
      engine.bullets = [];
      engine.spawnBullet({ weapon: WeaponType.Normal, dir: Direction.Up, team: 1, ownerId: pTank.id, x: e.x + 8, y: e.y + 8, speed: 1 });
      engine.damageTank(e, 1, 1, pTank.id);
      const dealt = 20 - e.armor;
      e.dead = true;
      engine.tanks = engine.tanks.filter((t) => !t.dead);
      return dealt;
    };
    expect(hitAt(1)).toBe(1);
    expect(hitAt(2)).toBe(2);
    expect(hitAt(5)).toBe(3);
    expect(hitAt(9)).toBe(4);
    // The main cannon fires normally (no hold-to-charge)
    pTank.dir = Direction.Up;
    pTank.fireCooldownMs = 0;
    expect(engine.tryFireWeapon(pTank, WeaponType.Normal)).toBe(true);
    // Spotter Scope is never offered to the Falcon
    expect(getEligibleRelics(b, ['common', 'rare']).some((r) => r.id === 'spotter_scope')).toBe(false);
  });

  it('Tempest: no magazine; heat speeds up fire, full heat locks the cannon, heat drains when idle', () => {
    const { engine, run, b, pTank, fireMain } = bootRoguelike(102);
    b.chassisId = 'tempest';
    b.mainGun = 'gatling';
    fireMain();
    expect(b.heat ?? 0).toBeGreaterThan(0);
    const firstGap = pTank.fireCooldownMs;
    for (let i = 0; i < 8; i++) fireMain();
    // Hotter barrels cycle faster
    expect(pTank.fireCooldownMs).toBeLessThan(firstGap);
    for (let i = 0; i < 60 && (b.overheatMs ?? 0) <= 0; i++) fireMain();
    expect(b.overheatMs ?? 0).toBeGreaterThan(0);
    pTank.fireCooldownMs = 0;
    const n = engine.bullets.length;
    engine.tryFireWeapon(pTank, WeaponType.Normal);
    expect(engine.bullets.length).toBe(n); // locked
    for (let i = 0; i < 200; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(b.overheatMs).toBe(0);
    expect(b.heat).toBe(0);
    void run;
  });

  it('Scavenger: Gilded Hull buys off 2 hits per battle (40G, then 80G), and one extra Black Market relic slot', () => {
    const { engine, run, b, pTank } = bootRoguelike(110);
    b.chassisId = 'scavenger';
    resetBattlePassives(engine, run, b, pTank);
    b.gold = 150;
    const hull = pTank.armor;
    const hit = () => {
      pTank.invulnMs = 0;
      engine.damageTank(pTank, 1, 0, 0);
    };
    hit();
    expect(pTank.armor).toBe(hull);
    expect(b.gold).toBe(110);
    hit();
    expect(pTank.armor).toBe(hull);
    expect(b.gold).toBe(30);
    // Out of uses this battle: Hull takes it even with Gold left
    b.gold = 500;
    hit();
    expect(pTank.armor).toBe(hull - 1);
    expect(b.gold).toBe(500);
    // A new battle refreshes the uses; can't afford the price -> Hull takes it
    resetBattlePassives(engine, run, b, pTank);
    b.gold = 39;
    hit();
    expect(pTank.armor).toBe(hull - 2);
    expect(b.gold).toBe(39);
    const relicSlots = (r: RunState) => generateShopStock(r, new DelphiRng(5)).filter((i) => i.kind === 'relic').length;
    expect(relicSlots(createFreshRunState('scavenger', 0))).toBe(4);
    expect(relicSlots(createFreshRunState('vanguard', 0))).toBe(3);
  });

  it('Warden: Taunt pulls enemies within 7 tiles onto the Warden instead of the base; Bulwark freezes', () => {
    const { engine, run, b, pTank, spawnEnemy } = bootRoguelike(103);
    b.chassisId = 'warden';
    resetBattlePassives(engine, run, b, pTank);
    const near = spawnEnemy(pTank.x + 5 * 16, pTank.y, 10);
    const far = spawnEnemy(pTank.x + 15 * 16, pTank.y, 10);
    const taunted = (e: TankEntity) => engine.hooks.emit('beforeEnemyAiControl', { engine, tank: e, cancel: false }).cancel;
    expect(taunted(near)).toBe(true);
    expect(taunted(far)).toBe(false);
    // Turns toward the Warden once lined up (same row, Warden to the left)
    near.aiMoveDir = Direction.Up;
    taunted(near);
    expect(near.aiMoveDir).toBe(Direction.Left);
    // Other chassis do not taunt
    b.chassisId = 'vanguard';
    expect(taunted(near)).toBe(false);
    b.chassisId = 'warden';

    grantRelicToBuild(b, 'bulwark_generator', true, run);
    engine.holdEnemyMs = 0;
    engine.hooks.emit('beforeFlagDestroy', { engine, flag: engine.flag, cancel: false });
    expect(engine.holdEnemyMs).toBeGreaterThanOrEqual(2000);
  });

  it('Vanguard spin-up, Bastion buffer, Pyromancer fireproof, Phantom Skiff amphibious', () => {
    const { engine, run, b, pTank, spawnEnemy, kill } = bootRoguelike(111);
    spawnEnemy(600, 40, 99); // keeps the battle running
    engine.holdEnemyMs = 1e9;
    // Vanguard: consecutive shots shorten the fire interval (capped at -30%); a 1s pause resets it
    b.chassisId = 'vanguard';
    resetBattlePassives(engine, run, b, pTank);
    const interval = () => computeEffectiveBuildStats(run, b, engine, pTank, WeaponType.Normal).fireIntervalMs;
    const base = interval();
    pTank.fireCooldownMs = 0;
    engine.tryFireWeapon(pTank, WeaponType.Normal);
    expect(interval()).toBeLessThan(base);
    for (let i = 0; i < 8; i++) {
      pTank.fireCooldownMs = 0;
      b.magAmmo = 8;
      engine.tryFireWeapon(pTank, WeaponType.Normal);
    }
    expect(interval()).toBe(Math.round(base * 0.7));
    for (let i = 0; i < 55; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(interval()).toBe(base);

    // Bastion: hull damage is buffered for 3s; a kill in that window cancels 1
    b.chassisId = 'bastion';
    resetBattlePassives(engine, run, b, pTank);
    pTank.invulnMs = 0;
    const hull = pTank.armor;
    engine.damageTank(pTank, 2, 0, 0);
    expect(pTank.armor).toBe(hull);
    kill(spawnEnemy(200, 100));
    for (let i = 0; i < 160; i++) {
      pTank.invulnMs = Math.max(pTank.invulnMs, 0);
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    }
    expect(pTank.armor).toBe(hull - 1);

    // Pyromancer: fireproof only (fire immunity is covered in roguelike.test.ts); no shell-melting rule
    expect(JSON.stringify(getChassisDef('pyromancer').passiveDesc)).not.toMatch(/shell/i);

    // Phantom Skiff: amphibious tracks only (starts with the AmphiTank core), fires normally on water
    const skiff = createFreshRunState('amphibian', 0).players['1'];
    expect(skiff.auxCores).toContain(AuxItem.AmphiTank);
    b.chassisId = 'amphibian';
    const [px, py] = tankTile(pTank);
    for (let y = py - 1; y <= py + 1; y++) for (let x = px - 1; x <= px + 1; x++) engine.map.set0(x, y, 4);
    engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    pTank.fireCooldownMs = 0;
    b.magReloading = false;
    b.magAmmo = 8;
    expect(engine.tryFireWeapon(pTank, WeaponType.Normal)).toBe(true);
  });

  // ------------------------------------------------------------------ situational relics

  it('stat relics: Ember Tracks, Run-and-Gun, Tandem Link, Minefield Dividend, gun-specific mods, Hot-Loaded, Satchel, Ammo Printer', () => {
    const { engine, run, b, pTank } = bootRoguelike(201);
    const speed = () => computeEffectiveBuildStats(run, b, engine, pTank).maxSpeedMult;
    grantRelicToBuild(b, 'ember_tracks');
    const s0 = speed();
    const [tx, ty] = tankTile(pTank);
    pushFire(engine, tx + 1, ty);
    expect(speed()).toBeCloseTo(s0 + 0.3);
    engine.fires = [];

    grantRelicToBuild(b, 'run_and_gun');
    pTank.speed = 0;
    const still = mainStats(run, b, engine, pTank).fireIntervalMs;
    pTank.speed = 500;
    expect(mainStats(run, b, engine, pTank).fireIntervalMs).toBe(Math.round(still * 0.8));
    pTank.speed = 0;

    grantRelicToBuild(b, 'tandem_link');
    const alone = mainStats(run, b, engine, pTank).magReloadMs;
    const partner = { ...pTank, id: 4242, playerNum: 2 as const, x: pTank.x + 32 };
    engine.tanks.push(partner);
    expect(mainStats(run, b, engine, pTank).magReloadMs).toBe(Math.round(alone * 0.75));
    partner.dead = true;

    grantRelicToBuild(b, 'minefield_dividend');
    const g0 = computeEffectiveBuildStats(run, b, engine).goldMult;
    for (let i = 0; i < 3; i++) {
      engine.mines.push({ id: 1 + i, tileX: 5 + i, tileY: 5, x: 0, y: 0, team: 1, ownerId: pTank.id, level: 1, life: 3, armMs: 0, alpha: 1, animPhase: 0, dead: false });
    }
    expect(computeEffectiveBuildStats(run, b, engine).goldMult).toBeCloseTo(g0 + 0.3);

    // Gun-specific relics only work with their gun mounted
    for (const [id, gun] of [['twin_linkage', 'twin'], ['choke_bore', 'scatter'], ['cooling_jacket', 'gatling'], ['tungsten_mandrel', 'tungsten']] as const) {
      const r = createFreshRunState('vanguard', 0);
      const pb = r.players['1'];
      pb.mainGun = gun;
      const before = computeEffectiveBuildStats(r, pb, undefined, undefined, WeaponType.Normal);
      grantRelicToBuild(pb, id);
      const after = computeEffectiveBuildStats(r, pb, undefined, undefined, WeaponType.Normal);
      expect(after, id).not.toEqual(before);
      pb.mainGun = 'standard';
      const offGun = computeEffectiveBuildStats(r, pb, undefined, undefined, WeaponType.Normal);
      delete pb.relics[id];
      expect(computeEffectiveBuildStats(r, pb, undefined, undefined, WeaponType.Normal), id).toEqual(offGun);
    }

    const r2 = createFreshRunState('vanguard', 0);
    const b2 = r2.players['1'];
    grantRelicToBuild(b2, 'hot_loaded_rounds');
    expect(computeEffectiveBuildStats(r2, b2, undefined, undefined, WeaponType.Rapid).bulletLifeBonus).toBe(1);
    expect(computeEffectiveBuildStats(r2, b2, undefined, undefined, WeaponType.Normal).bulletLifeBonus).toBe(0);
    const mines = maxAmmoFor(WeaponType.Mine, b2);
    grantRelicToBuild(b2, 'mine_satchel');
    expect(maxAmmoFor(WeaponType.Mine, b2)).toBe(mines * 2);
    expect(maxAmmoFor(WeaponType.Rapid, b2)).toBe(maxAmmoFor(WeaponType.Rapid));
    grantRelicToBuild(b2, 'boss_ammo_printer', true, r2);
    expect(maxAmmoFor(WeaponType.Rapid, b2)).toBe(Math.floor(maxAmmoFor(WeaponType.Rapid) / 2));

    // Numeric expansion relics
    grantRelicToBuild(b2, 'coin_purse');
    grantRelicToBuild(b2, 'boss_golden_idol', true, r2);
    expect(computeEffectiveBuildStats(r2, b2).goldMult).toBeCloseTo(1.95);
    expect(getShopPriceMult(r2, b2)).toBeCloseTo(1.2);
    const shieldRun = createFreshRunState('vanguard', 0);
    grantRelicToBuild(shieldRun.players['1'], 'cursed_cracked_reactor', true, shieldRun);
    expect(shieldRun.players['1'].maxShield).toBe(2);
    expect(shieldRun.players['1'].maxHull).toBe(4);
  });

  it('shield relics: Capacitive Breech reloads and Recoil Barrier strikes back on absorb; Momentum Barrier recharges', () => {
    const { engine, run, b, pTank, spawnEnemy, kill } = bootRoguelike(202);
    grantRelicToBuild(b, 'capacitor_cell', true, run);
    grantRelicToBuild(b, 'capacitive_breech');
    grantRelicToBuild(b, 'recoil_barrier');
    const e = spawnEnemy(160, 160, 8);
    b.shield = 1;
    pTank.fireCooldownMs = 600;
    b.magAmmo = 0;
    b.magReloading = true;
    engine.damageTank(pTank, 1, 0, e.id);
    expect(b.shield).toBe(0);
    expect(pTank.fireCooldownMs).toBe(0);
    expect(b.magReloading).toBe(false);
    expect(b.magAmmo).toBe(mainStats(run, b).magSize);
    expect(e.armor).toBe(3);

    grantRelicToBuild(b, 'momentum_barrier');
    engine.players[0].combos = 2;
    kill(spawnEnemy(200, 100));
    expect(engine.players[0].combos).toBe(3);
    expect(b.shield).toBe(1);
  });

  it('ricochet relics: Rubber Shells, Seeker Ricochet, Splinter Ricochet, Pinball Core', () => {
    const { engine, run, b, pTank, spawnEnemy } = bootRoguelike(203);
    const shell = (dir: Direction) =>
      engine.spawnBullet({ weapon: WeaponType.Normal, dir, team: 1, ownerId: pTank.id, x: 200, y: 200, life: 1 });

    b.mainGun = 'ricochet';
    grantRelicToBuild(b, 'rubber_shells');
    const s1 = shell(Direction.Up);
    expect(handleBulletHitWall(engine, run, s1, [])).toBe(true);
    expect(s1.life).toBe(2);
    expect(s1.dir).toBe(Direction.Down);

    grantRelicToBuild(b, 'ricochet_seeker');
    spawnEnemy(500, 200);
    const s2 = shell(Direction.Up);
    handleBulletHitWall(engine, run, s2, []);
    expect(s2.dir).toBe(Direction.Right);

    grantRelicToBuild(b, 'splinter_ricochet');
    const s3 = shell(Direction.Left);
    const n0 = engine.bullets.length;
    handleBulletHitWall(engine, run, s3, []);
    expect(engine.bullets.length).toBe(n0 + 1);
    const splinter = engine.bullets[engine.bullets.length - 1];
    expect(handleBulletHitWall(engine, run, splinter, [])).toBe(false); // splinters never bounce / split again

    const r = createFreshRunState('vanguard', 0);
    const pb = r.players['1'];
    r.players['1'] = pb;
    run.players['1'] = pb; // standard gun: no bounces of its own
    const s4 = shell(Direction.Up);
    expect(handleBulletHitWall(engine, run, s4, [])).toBe(false);
    grantRelicToBuild(pb, 'boss_pinball', true, run);
    const s5 = shell(Direction.Up);
    const bounces = [0, 1, 2, 3].map(() => handleBulletHitWall(engine, run, s5, []));
    expect(bounces).toEqual([true, true, true, false]);
  });

  it('main-cannon trigger relics: Shell Recycler, Hair Trigger, Berserker Chip, Rail Capacitor', () => {
    const { engine, b, pTank, spawnEnemy, kill, fireMain } = bootRoguelike(204);
    grantRelicToBuild(b, 'shell_recycler');
    b.mainShotCount = 0;
    pTank.specialAmmo = 0;
    for (let i = 0; i < 6; i++) fireMain();
    expect(pTank.specialAmmo).toBe(1);

    // Hair Trigger: x0.6 fire interval
    const interval = mainStats(getRunState(engine), b).fireIntervalMs;
    grantRelicToBuild(b, 'cursed_hair_trigger');
    expect(mainStats(getRunState(engine), b).fireIntervalMs).toBe(Math.round(interval * 0.6));
    delete b.relics['cursed_hair_trigger'];
    delete b.relics['shell_recycler'];

    b.mainShotCount = 1;
    engine.players[0].combos = 0;
    const lifeCalm = fireMain().life;
    grantRelicToBuild(b, 'boss_berserker_chip');
    b.mainShotCount = 1;
    engine.players[0].combos = 5;
    expect(fireMain().life).toBe(lifeCalm + 2);
    // ...but the combo window is 25% shorter
    engine.players[0].combos = 0;
    kill(spawnEnemy(160, 100));
    expect(engine.players[0].comboTimerMs).toBe(2700);
    delete b.relics['boss_berserker_chip'];
    grantRelicToBuild(b, 'streak_banner');
    kill(spawnEnemy(160, 100));
    expect(engine.players[0].comboTimerMs).toBe(5400);

    grantRelicToBuild(b, 'rail_capacitor');
    pTank.fireCooldownMs = 500;
    kill(spawnEnemy(160, 100));
    expect(pTank.fireCooldownMs).toBe(500); // standard gun: no effect
    b.mainGun = 'railgun';
    b.magReloading = true;
    b.magAmmo = 0;
    kill(spawnEnemy(160, 100));
    expect(pTank.fireCooldownMs).toBe(0);
    expect(b.magReloading).toBe(false);
  });

  it('Shell Recycler and Ammo Printer refill slower for crowd-clearing sub-weapons', () => {
    const { engine, run, b, pTank, fireMain } = bootRoguelike(222);
    grantRelicToBuild(b, 'shell_recycler');
    b.mainShotCount = 0;
    b.subWeapon = SUB_MORTAR;
    pTank.specialAmmo = 0;
    b.specialAmmo = 0;
    const mortarShots = shellRecyclerShots(SUB_MORTAR);
    expect(mortarShots).toBeGreaterThan(shellRecyclerShots(WeaponType.Rapid));
    for (let i = 0; i < mortarShots - 1; i++) fireMain();
    expect(pTank.specialAmmo).toBe(0);
    fireMain(); // the Nth shot pays out
    expect(pTank.specialAmmo).toBe(1);
  });

  it('Ammo Printer prints slower for crowd-clearing sub-weapons', () => {
    const { engine, run, b, pTank } = bootRoguelike(223);
    grantRelicToBuild(b, 'boss_ammo_printer', true, run);
    expect(ammoPrinterTicks(SUB_MORTAR)).toBe(200);
    expect(ammoPrinterTicks(WeaponType.Rapid)).toBe(100);
    b.subWeapon = SUB_MORTAR;
    pTank.specialAmmo = 0;
    b.specialAmmo = 0;
    engine.tickCount = 399; // 2s in: a Rapid printer would have paid out, a mortar one has not
    updateRoguelikeTick(engine, run, FIXED_TICK_MS);
    expect(pTank.specialAmmo).toBe(0);
    engine.tickCount = 400;
    updateRoguelikeTick(engine, run, FIXED_TICK_MS);
    expect(pTank.specialAmmo).toBe(1);

    b.subWeapon = WeaponType.Rapid;
    pTank.specialAmmo = 0;
    b.specialAmmo = 0;
    engine.tickCount = 500;
    updateRoguelikeTick(engine, run, FIXED_TICK_MS);
    expect(pTank.specialAmmo).toBe(1);
  });

  it('Ammo Scavenger banks kills per sub-weapon: no sub-weapon gets a round per kill', () => {
    const { b, pTank, spawnEnemy, kill } = bootRoguelike(221);
    pTank.specialAmmo = 0;
    b.specialAmmo = 0;
    kill(spawnEnemy(200, 100));
    expect(pTank.specialAmmo).toBe(0); // no base regen any more

    // Every sub-weapon costs at least 3 kills per round, even at max stacks (crowd clearers 8+)
    for (const weapon of SUB_WEAPONS) {
      for (let stacks = 1; stacks <= 3; stacks++) expect(ammoScavengerKillsPerRound(weapon, stacks), `${weapon}/${stacks}`).toBeGreaterThanOrEqual(3);
    }
    for (const w of [SUB_MORTAR, 7] as const) expect(AMMO_SCAVENGER_KILLS[w][2], `aoe ${w}`).toBeGreaterThanOrEqual(6);

    // Rapid: 5 kills per round at 1 stack
    b.subWeapon = WeaponType.Rapid;
    pTank.specialWeapon = WeaponType.Rapid;
    grantRelicToBuild(b, 'ammo_scavenger');
    for (let i = 0; i < 4; i++) kill(spawnEnemy(200, 100));
    expect(pTank.specialAmmo).toBe(0);
    kill(spawnEnemy(200, 100)); // 5th kill
    expect(pTank.specialAmmo).toBe(1);

    // Mortar clears crowds with one shell, so the same round costs 12 kills
    b.subWeapon = SUB_MORTAR;
    pTank.specialWeapon = WeaponType.Explose;
    b.subKillCredit = 0;
    for (let i = 0; i < 11; i++) kill(spawnEnemy(200, 100));
    expect(pTank.specialAmmo).toBe(1);
    kill(spawnEnemy(200, 100)); // 12th kill
    expect(pTank.specialAmmo).toBe(2);

    // Stacks lower the cost: 3 stacks bring the mortar down to 8 kills per round
    grantRelicToBuild(b, 'ammo_scavenger');
    grantRelicToBuild(b, 'ammo_scavenger');
    expect(ammoScavengerKillsPerRound(SUB_MORTAR, 3)).toBe(8);
    b.subKillCredit = 0;
    for (let i = 0; i < 7; i++) kill(spawnEnemy(200, 100));
    expect(pTank.specialAmmo).toBe(2);
    kill(spawnEnemy(200, 100)); // 8th kill
    expect(pTank.specialAmmo).toBe(3);
    expect(b.specialAmmo).toBe(3);
  });

  it('kill relics: Tax Collector, Streak Bounty, Gambler\'s Die, Leech Rounds, Minelord, Buddy Beacon', () => {
    const { engine, run, b, pTank, spawnEnemy, kill } = bootRoguelike(205);
    const lastCoin = () => run.coins[run.coins.length - 1];

    grantRelicToBuild(b, 'tax_collector');
    const elite = spawnEnemy(160, 100);
    run.elites.push({ tankId: elite.id, affixes: [], sapperCdMs: 0, auraCdMs: 0, maxHp: 10 });
    kill(elite);
    expect(lastCoin().value).toBe(60);

    grantRelicToBuild(b, 'streak_bounty');
    engine.players[0].combos = 2;
    kill(spawnEnemy(160, 100));
    expect(lastCoin().value).toBe(6);

    grantRelicToBuild(b, 'cursed_gamblers_die');
    kill(spawnEnemy(160, 100));
    expect(lastCoin().lifeMs).toBe(7000);

    grantRelicToBuild(b, 'boss_leech_rounds', true, run);
    pTank.armor = 2;
    b.hull = 2;
    run.stats.kills = 11;
    kill(spawnEnemy(160, 100));
    expect(pTank.armor).toBe(3);
    const drops = Array.from({ length: 60 }, () =>
      engine.hooks.emit('beforeEnemyDrop', { engine, enemy: pTank, cookieType: null, lifeMs: 0, cancel: false }).cookieType
    );
    expect(drops.includes(CookieType.ArmorUp)).toBe(false);

    grantRelicToBuild(b, 'boss_minelord', true, run);
    const wreck1 = spawnEnemy(160, 160);
    kill(wreck1);
    const wreck2 = spawnEnemy(160, 160);
    kill(wreck2);
    expect(engine.mines.some((m) => !m.dead && m.team === 1)).toBe(true);

    run.playerCount = 2;
    grantRelicToBuild(run.players['2'], 'buddy_beacon');
    const g2 = run.players['2'].gold;
    const e = spawnEnemy(160, 100);
    e.dead = true;
    handleRoguelikeTankKilled(engine, run, e, 1, pTank.id);
    expect(run.players['2'].gold).toBe(g2 + 3);
  });

  it('battle-start / post-battle relics: Nitro, Bandolier, Interest Ledger, Field Medic Kit, base HP relics, Citadel', () => {
    const { engine, run, b } = bootRoguelike(206);
    grantRelicToBuild(b, 'nitro_canister');
    grantRelicToBuild(b, 'bandolier');
    b.subWeapon = WeaponType.Rapid;
    b.specialAmmo = 0;
    initRoguelikeBattleField(engine, run);
    expect(b.speedBurstMs).toBe(4000);
    // Bandolier is now the only battle-start top-up: one Ammo Crate refill (= 1 full base load) per stack, no base floor
    expect(ammoCookieRefillFor(WeaponType.Rapid)).toBe(50);
    expect(b.specialAmmo).toBe(50);
    expect(b.specialAmmo).toBeLessThan(maxAmmoFor(WeaponType.Rapid, b));
    expect(computeEffectiveBuildStats(run, b).maxSpeedMult).toBeCloseTo(1.45);

    // Different sub-weapons get different Bandolier refill amounts matching Caisson cookie
    b.subWeapon = WeaponType.Armor;
    b.specialAmmo = 0;
    initRoguelikeBattleField(engine, run);
    expect(ammoCookieRefillFor(WeaponType.Armor)).toBe(10);
    expect(b.specialAmmo).toBe(10);

    b.subWeapon = WeaponType.Mine;
    b.specialAmmo = 0;
    initRoguelikeBattleField(engine, run);
    expect(ammoCookieRefillFor(WeaponType.Mine)).toBe(15);
    expect(b.specialAmmo).toBe(15);

    // Without Bandolier the leftover ammo carries over unchanged (no free refill to base)
    delete b.relics['bandolier'];
    b.specialAmmo = 7;
    initRoguelikeBattleField(engine, run);
    expect(b.specialAmmo).toBe(7);
    b.specialAmmo = 0;
    initRoguelikeBattleField(engine, run);
    expect(b.specialAmmo).toBe(0);

    // Still caps at maxAmmoFor when starting near full
    grantRelicToBuild(b, 'bandolier');
    b.specialAmmo = maxAmmoFor(WeaponType.Mine, b) - 2;
    initRoguelikeBattleField(engine, run);
    expect(b.specialAmmo).toBe(maxAmmoFor(WeaponType.Mine, b));

    grantRelicToBuild(b, 'interest_ledger');
    run.battlePerfect = false;
    b.gold = 200;
    applyPostBattleRecovery(engine, run);
    expect(b.gold).toBe(200 + 20 + 20);
    b.gold = 1000;
    applyPostBattleRecovery(engine, run);
    expect(b.gold).toBe(1000 + 20 + 30);

    run.playerCount = 2;
    grantRelicToBuild(b, 'field_medic_kit');
    applyPostBattleRecovery(engine, run); // P2 has no tank: limps back with 1 Hull, then gets patched up
    expect(run.players['2'].hull).toBe(2);
    run.playerCount = 1;

    const r = createFreshRunState('vanguard', 0);
    grantRelicToBuild(r.players['1'], 'sandbag_wall', true, r);
    expect(r.flagMaxHp).toBe(4);
    expect(r.flagHp).toBe(4);
    r.flagHp = 1;
    advanceToNextAct(r, new DelphiRng(1));
    expect(r.flagHp).toBe(2);
    grantRelicToBuild(r.players['1'], 'boss_citadel', true, r);
    expect(r.flagMaxHp).toBe(7);
    r.flagHp = 1;
    advanceToNextAct(r, new DelphiRng(2));
    expect(r.flagHp).toBe(1);
  });

  it('tick relics: Trail Dispenser, Afterburner, Ammo Printer, Restless Engine; Heart relics', () => {
    const { engine, run, b, pTank } = bootRoguelike(207);
    pTank.x = 320;
    pTank.y = 240;
    clearAround(engine, pTank);
    pTank.dir = Direction.Up;
    grantRelicToBuild(b, 'trail_dispenser');
    b.mineTrailPx = 240;
    pTank.speed = 1;
    updateRoguelikeTick(engine, run, FIXED_TICK_MS);
    expect(engine.mines.filter((m) => !m.dead && m.team === 1).length).toBe(1);

    grantRelicToBuild(b, 'boss_afterburner', true, run);
    pTank.speed = 1000;
    engine.tickCount = 800;
    updateRoguelikeTick(engine, run, FIXED_TICK_MS);
    expect(engine.fires.some((f) => !f.dead && f.team === 1)).toBe(true);

    grantRelicToBuild(b, 'boss_ammo_printer', true, run);
    pTank.specialAmmo = 0;
    engine.tickCount = 1000;
    updateRoguelikeTick(engine, run, FIXED_TICK_MS);
    expect(pTank.specialAmmo).toBe(1);

    grantRelicToBuild(b, 'cursed_restless_engine', true, run);
    pTank.speed = 0;
    pTank.armor = 3;
    b.restlessMs = 2990;
    engine.tickCount = 1001;
    updateRoguelikeTick(engine, run, FIXED_TICK_MS);
    expect(pTank.armor).toBe(2);

    // Hearts: Spare Parts Crate +1, Rusted Hull blocks repairs
    grantRelicToBuild(b, 'spare_parts');
    pTank.armor = 1;
    b.hull = 1;
    handleRoguelikeCookiePickup(engine, run, pTank, CookieType.ArmorUp);
    expect(pTank.armor).toBe(3);
    grantRelicToBuild(b, 'cursed_rusted_hull', true, run);
    syncBuildCapacities(b);
    pTank.armor = 1;
    b.hull = 1;
    handleRoguelikeCookiePickup(engine, run, pTank, CookieType.ArmorUp);
    expect(pTank.armor).toBe(1);
  });

  it('hidden vault-cache cookies (yellow treasure) refill ammo for every sub-weapon, including Mortar / Arc / Frost', () => {
    const { engine, run, b, pTank } = bootRoguelike(209);
    for (const w of SUB_WEAPONS) {
      switchSubWeapon(b, w);
      for (const cookie of [CookieType.MaxSpeedPower, CookieType.MaxCaissonArmor]) {
        pTank.specialAmmo = 0;
        b.specialAmmo = 0;
        expect(() => handleRoguelikeCookiePickup(engine, run, pTank, cookie), `sub ${w}`).not.toThrow();
        expect(pTank.specialAmmo, `sub ${w}`).toBeGreaterThan(0);
      }
    }
  });

  it('heavy AP shells shatter a player Shield of Moon and remove the aux_moon_shield relic', () => {
    const { engine, b, pTank, spawnEnemy } = bootRoguelike(211);
    grantRelicToBuild(b, 'aux_moon_shield');
    pTank.auxItem = AuxItem.ShieldOfMoon;
    pTank.invulnMs = 0;
    pTank.dir = Direction.Up;
    expect(b.relics['aux_moon_shield']).toBe(1);
    expect(b.auxCores).toContain(AuxItem.ShieldOfMoon);

    // Enemy fires a heavy AP shell (life >= 6) straight down into the player's frontal Moon Shield
    const foe = spawnEnemy(pTank.x, pTank.y - 4 * 16);
    foe.dir = Direction.Down;
    engine.spawnBullet({
      weapon: WeaponType.Armor,
      dir: Direction.Down,
      team: 0,
      ownerId: foe.id,
      x: pTank.x + 8,
      y: pTank.y - 12,
      life: 8,
      speed: 7500,
      maxSpeed: 7500,
      lifetimeMs: 2000,
    });
    for (let i = 0; i < 15 && engine.bullets.some((bl) => !bl.dead); i++) {
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    }

    expect(b.relics['aux_moon_shield']).toBeUndefined();
    expect(b.auxCores).not.toContain(AuxItem.ShieldOfMoon);
    expect(pTank.auxItem).toBe(AuxItem.None);
    expect(engine.hasTankAux(pTank, AuxItem.ShieldOfMoon)).toBe(false);
  });

  it('Ammo Crate cookies hand out one full base load, capped by the ammo cap', () => {
    const { engine, run, b, pTank } = bootRoguelike(210);
    for (const w of SUB_WEAPONS) {
      switchSubWeapon(b, w);
      pTank.specialAmmo = 0;
      b.specialAmmo = 0;
      handleRoguelikeCookiePickup(engine, run, pTank, CookieType.Caisson);
      expect(pTank.specialAmmo, `sub ${w}`).toBe(subAmmoBase(w));

      // At the cap the crate clamps instead of overflowing
      pTank.specialAmmo = maxAmmoFor(w, b) - 2;
      b.specialAmmo = pTank.specialAmmo;
      handleRoguelikeCookiePickup(engine, run, pTank, CookieType.Caisson);
      expect(pTank.specialAmmo, `cap ${w}`).toBe(maxAmmoFor(w, b));
    }
  });

  it('Scorch Marker: hits on burning enemies deal +1', () => {
    const { engine, b, pTank, spawnEnemy } = bootRoguelike(208);
    grantRelicToBuild(b, 'scorch_marker');
    const e = spawnEnemy(160, 160, 10);
    engine.damageTank(e, 1, 1, pTank.id);
    expect(e.armor).toBe(9);
    const [tx, ty] = tankTile(e);
    pushFire(engine, tx, ty);
    engine.damageTank(e, 1, 1, pTank.id);
    expect(e.armor).toBe(7);
  });

  // ------------------------------------------------------------------ meta unlocks

  describe('meta unlocks', () => {
    const finishedRun = (patch: Partial<RunState['stats']> & { act?: number }) => {
      const run = createFreshRunState('vanguard', 0);
      Object.assign(run.stats, patch);
      if (patch.act) run.act = patch.act;
      return run;
    };

    it('unlocks the expansion chassis at their thresholds (lifetime counters accumulate)', () => {
      const meta = createDefaultMetaProfile();
      let res = applyRunToMeta(meta, finishedRun({ elitesKilled: 14, goldEarned: 1999, bossesKilled: 0 }), false);
      expect(res.newUnlocks).toEqual([]);
      res = applyRunToMeta(meta, finishedRun({ elitesKilled: 1, goldEarned: 1, bossesKilled: 1, act: 2 }), false);
      expect(res.newUnlocks).toEqual(expect.arrayContaining(['chassis:falcon', 'chassis:tempest', 'chassis:scavenger', 'chassis:amphibian']));
      expect(res.newUnlocks).not.toContain('chassis:warden');
      expect(meta.totalElitesKilled).toBe(15);
      expect(meta.totalGoldEarned).toBe(2000);
      res = applyRunToMeta(meta, finishedRun({ bossesKilled: 2, act: 3 }), false);
      expect(res.newUnlocks).toEqual(['chassis:warden']);
      // A win unlocks Warden on its own; unlocks never repeat
      const m2 = createDefaultMetaProfile();
      expect(applyRunToMeta(m2, finishedRun({}), true).newUnlocks).toContain('chassis:warden');
      expect(applyRunToMeta(m2, finishedRun({}), true).newUnlocks.filter((u) => u.startsWith('chassis:'))).toEqual([]);
      // Existing unlocks unchanged: Sapper at 40 lifetime kills
      const m3 = createDefaultMetaProfile();
      expect(applyRunToMeta(m3, finishedRun({ kills: 39 }), false).newUnlocks).toEqual([]);
      expect(applyRunToMeta(m3, finishedRun({ kills: 1 }), false).newUnlocks).toEqual(['chassis:sapper']);
    });

    it('renders unlock codes as localized chassis and protocol names', () => {
      expect(formatUnlockLabel('chassis:falcon', 'zh')).toBe('猎隼');
      expect(formatUnlockLabel('chassis:falcon', 'en')).toBe('Falcon Lancer');
      expect(formatUnlockLabel('protocol:3', 'zh')).toBe('协议 P3');
      expect(formatUnlockLabel('protocol:3', 'en')).toBe('PROTOCOL P3');
      expect(formatUnlockLabel('unknown:thing', 'en')).toBe('unknown:thing');
    });

    describe('with localStorage', () => {
      const store = new Map<string, string>();
      beforeAll(() => {
        (globalThis as { localStorage?: unknown }).localStorage = {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => void store.set(k, v),
          removeItem: (k: string) => void store.delete(k),
        };
      });
      afterEach(() => store.clear());
      afterAll(() => {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      });

      it('loads old profiles without the new counters', () => {
        store.set(
          STORAGE_ROGUELIKE_META,
          JSON.stringify({ version: 1, runsPlayed: 3, runsWon: 0, totalKills: 50, bestAct: 1, bestFloors: 5, maxProtocolUnlocked: 0, unlockedChassis: ['vanguard', 'sapper'], discoveredRelics: [], blackBoxPoints: 10 })
        );
        const meta = loadMetaProfile();
        expect(meta.totalElitesKilled).toBe(0);
        expect(meta.totalGoldEarned).toBe(0);
        expect(meta.unlockedChassis).toEqual(['vanguard', 'sapper']);
      });
    });
  });
});
