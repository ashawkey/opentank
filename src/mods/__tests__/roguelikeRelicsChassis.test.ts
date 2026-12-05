import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AuxItem, CookieType, DIFFICULTIES, Direction, FIXED_TICK_MS, WeaponType } from '../../data/constants';
import { createEnemyTank, TankEntity } from '../../engine/entities';
import { BattleManager, ROGUELIKE_BATTLE_ID } from '../../data/battleManager';
import { GameEngine } from '../../engine/gameEngine';
import { DelphiRng } from '../../engine/rng';
import { emptyInput } from '../../input/inputManager';
import { ModHost } from '../modHost';
import { ironProtocolMod, ironProtocolTestOptions } from '../builtin/roguelike';
import { ELITE_AFFIX_LIST } from '../builtin/roguelike/content/affixes';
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
  getDisplayAuxCore,
  getRunState,
  grantRelicToBuild,
  maxAmmoFor,
  switchSubWeapon,
  syncBuildCapacities,
} from '../builtin/roguelike/state';
import { pushStrike, resolveStrike } from '../builtin/roguelike/systems/strikes';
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
  spawnScrapCoin,
} from '../builtin/roguelike/systems/lootSystem';
import {
  applyRunToMeta,
  createDefaultMetaProfile,
  formatChassisUnlockProgress,
  formatUnlockLabel,
  loadMetaProfile,
  unlockAllMetaForDebug,
} from '../builtin/roguelike/systems/metaProgression';
import { getDepotChoices, getDepotRepairAmount } from '../builtin/roguelike/systems/depotSystem';
import { resetBattlePassives } from '../builtin/roguelike/systems/playerPassives';
import { STORAGE_ROGUELIKE_META, type ChassisId, type RunState } from '../builtin/roguelike/types';

const NEW_CHASSIS: readonly ChassisId[] = ['falcon', 'scavenger', 'warden'];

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

  it('builds the expansion chassis with unique starting guns, sprites and unlock text', () => {
    expect(CHASSIS_LIST.length).toBe(12);
    const startGuns = CHASSIS_LIST.map((c) => c.startingMain);
    const cols = Object.values(CHASSIS_TANK_SPRITE_COL);
    expect(new Set(cols).size).toBe(cols.length);
    for (const c of CHASSIS_LIST) expect(CHASSIS_TANK_SPRITE_COL[c.id], c.id).toBeTypeOf('number');
    const expected: Record<string, { gun: string; hull: number; relics: string[] }> = {
      falcon: { gun: 'railgun', hull: 4, relics: [] },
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

  it('Scavenger: auto-picks coins from any distance on the field and adds 2 extra Black Market items', () => {
    const { engine, run, b, pTank } = bootRoguelike(110);
    b.chassisId = 'scavenger';
    resetBattlePassives(engine, run, b, pTank);
    expect(computeEffectiveBuildStats(run, b, engine, pTank).magnetRadiusPx).toBe(Infinity);
    // Coin spawned far across the map is pulled in and collected automatically
    b.gold = 0;
    pTank.x = 32;
    pTank.y = 32;
    spawnScrapCoin(run, 560, 400, 15, 1);
    const startX = run.coins[0].x;
    for (let i = 0; i < 200 && run.coins.length > 0; i++) {
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    }
    expect(run.coins.length).toBe(0);
    expect(b.gold).toBe(15);
    expect(startX).toBeGreaterThan(500);
    // Remaining coins are also collected on battle end
    spawnScrapCoin(run, 580, 420, 10, 1);
    const beforeEnd = b.gold;
    applyPostBattleRecovery(engine, run);
    expect(b.gold).toBeGreaterThanOrEqual(beforeEnd + 10);
    // Scrap Magnet is redundant and excluded from Scavenger's relic pool
    expect(getEligibleRelics(b, ['common', 'rare']).some((r) => r.id === 'scrap_magnet')).toBe(false);
    // Black Market stocks 2 extra relics (5 vs 3)
    const relicSlots = (r: RunState) => generateShopStock(r, new DelphiRng(5)).filter((i) => i.kind === 'relic').length;
    expect(relicSlots(createFreshRunState('scavenger', 0))).toBe(5);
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

  it('Vanguard baseline, Bastion post-battle repair, Sapper anti-skid, Pyromancer fireproof, Phantom Skiff amphibious', () => {
    const { engine, run, b, pTank, spawnEnemy } = bootRoguelike(111);
    spawnEnemy(600, 40, 99); // keeps the battle running
    engine.holdEnemyMs = 1e9;
    // Vanguard: no passive (+10% speed baseline); firing does not alter fire interval
    expect(getChassisDef('vanguard').passiveName).toBeUndefined();
    expect(getChassisDef('vanguard').speedBonusPct).toBe(10);
    b.chassisId = 'vanguard';
    resetBattlePassives(engine, run, b, pTank);
    const interval = () => computeEffectiveBuildStats(run, b, engine, pTank, WeaponType.Normal).fireIntervalMs;
    const base = interval();
    pTank.fireCooldownMs = 0;
    engine.tryFireWeapon(pTank, WeaponType.Normal);
    expect(interval()).toBe(base);

    // Bastion: -20% speed; repairs 1 Hull after each battle when damaged (capped at maxHull)
    expect(getChassisDef('bastion').speedBonusPct).toBe(-20);
    b.chassisId = 'bastion';
    b.maxHull = 7;
    pTank.armor = 5;
    applyPostBattleRecovery(engine, run);
    expect(b.hull).toBe(6);
    pTank.armor = 7;
    applyPostBattleRecovery(engine, run);
    expect(b.hull).toBe(7);

    // Sapper: starts with AntiSkid Core
    const sapper = createFreshRunState('sapper', 0).players['1'];
    expect(sapper.auxCores).toContain(AuxItem.AntiSkid);

    // Pyromancer: fireproof only (fire immunity is covered in roguelike.test.ts); no shell-melting rule
    expect(JSON.stringify(getChassisDef('pyromancer').passiveDesc)).not.toMatch(/shell/i);

    // Phantom Skiff: amphibious tracks (+10% speed, starts with the AmphiTank core), fires normally on water
    expect(getChassisDef('amphibian').speedBonusPct).toBe(10);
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
    expect(computeEffectiveBuildStats(run, b).maxSpeedMult).toBeCloseTo(1.5);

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

  it('displays Aux core on the tank by priority (ShieldOfMoon > AmphiTank > AntiSkid > MemoryOfSea) and falls back when shattered', () => {
    const { engine, run, b, pTank, spawnEnemy } = bootRoguelike(212);
    grantRelicToBuild(b, 'aux_memory_sea');
    expect(getDisplayAuxCore(b)).toBe(AuxItem.MemoryOfSea);
    grantRelicToBuild(b, 'aux_antiskid');
    expect(getDisplayAuxCore(b)).toBe(AuxItem.AntiSkid);
    grantRelicToBuild(b, 'aux_amphi');
    expect(getDisplayAuxCore(b)).toBe(AuxItem.AmphiTank);
    grantRelicToBuild(b, 'aux_moon_shield');
    expect(getDisplayAuxCore(b)).toBe(AuxItem.ShieldOfMoon);

    // Even if another core is acquired after Shield of Moon, Shield of Moon stays highest priority
    b.auxCores = [AuxItem.ShieldOfMoon, AuxItem.MemoryOfSea, AuxItem.AntiSkid, AuxItem.AmphiTank];
    expect(getDisplayAuxCore(b)).toBe(AuxItem.ShieldOfMoon);

    initRoguelikeBattleField(engine, run);
    expect(pTank.auxItem).toBe(AuxItem.ShieldOfMoon);
    expect(engine.hasTankAux(pTank, AuxItem.AmphiTank)).toBe(true);
    expect(engine.hasTankAux(pTank, AuxItem.AntiSkid)).toBe(true);
    expect(engine.hasTankAux(pTank, AuxItem.ShieldOfMoon)).toBe(true);
    expect(engine.hasTankAux(pTank, AuxItem.MemoryOfSea)).toBe(true);

    // Shattering Shield of Moon with a heavy AP shell falls back to AmphiTank (next highest priority)
    pTank.invulnMs = 0;
    pTank.dir = Direction.Up;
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
    engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(pTank.auxItem).toBe(AuxItem.AmphiTank);
    expect(engine.hasTankAux(pTank, AuxItem.ShieldOfMoon)).toBe(false);
    expect(engine.hasTankAux(pTank, AuxItem.AmphiTank)).toBe(true);
  });

  it('grants unified hit-flash and brief invulnerability on enemy mortar strikes (shield & hull) and removes cloak affix', () => {
    expect((ELITE_AFFIX_LIST as readonly string[]).includes('cloak')).toBe(false);

    const { engine, run, b, pTank } = bootRoguelike(213);
    // 1. Shield absorb from mortar strike gives hitFlashMs + brief invulnMs and blocks follow-up hits
    b.maxShield = 2;
    b.shield = 2;
    pTank.invulnMs = 0;
    pTank.hitFlashMs = 0;
    pushStrike(run, { x: pTank.x + 16, y: pTank.y + 16, radiusPx: 26, timerMs: 1, team: 0, ownerId: 99, damage: 1, kind: 'mortar' });
    resolveStrike(engine, run, run.blasts.pop()!);
    expect(b.shield).toBe(1);
    expect(pTank.hitFlashMs).toBeGreaterThanOrEqual(250);
    expect(pTank.invulnMs).toBeGreaterThanOrEqual(750);

    // Follow-up direct damage while invulnerable is cancelled centrally by beforeTankDamage
    engine.damageTank(pTank, 2, 0, 99, true);
    expect(b.shield).toBe(1);

    // 2. Hull hit from mortar strike also gives hitFlashMs + brief invulnMs
    b.shield = 0;
    pTank.invulnMs = 0;
    pTank.hitFlashMs = 0;
    const armorBefore = pTank.armor;
    pushStrike(run, { x: pTank.x + 16, y: pTank.y + 16, radiusPx: 26, timerMs: 1, team: 0, ownerId: 99, damage: 1, kind: 'mortar' });
    resolveStrike(engine, run, run.blasts.pop()!);
    expect(pTank.armor).toBe(armorBefore - 1);
    expect(pTank.hitFlashMs).toBeGreaterThanOrEqual(250);
    expect(pTank.invulnMs).toBeGreaterThanOrEqual(750);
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

    it('unlocks progression, active-feat and secret-quest chassis at their exact conditions', () => {
      // Natural progression: Amphibian (Act 1 boss) & Warden (Act 2 boss / win)
      const meta = createDefaultMetaProfile();
      let res = applyRunToMeta(meta, finishedRun({ bossesKilled: 0, goldEarned: 1999 }), false);
      expect(res.newUnlocks).toEqual([]);
      res = applyRunToMeta(meta, finishedRun({ bossesKilled: 1, act: 2 }), false);
      expect(res.newUnlocks).toEqual(['chassis:amphibian']);
      res = applyRunToMeta(meta, finishedRun({ bossesKilled: 2, act: 3 }), false);
      expect(res.newUnlocks).toEqual(['chassis:warden']);
      // A win unlocks Warden & Amphibian; unlocks never repeat
      const m2 = createDefaultMetaProfile();
      expect(applyRunToMeta(m2, finishedRun({}), true).newUnlocks).toContain('chassis:warden');
      expect(applyRunToMeta(m2, finishedRun({}), true).newUnlocks.filter((u) => u.startsWith('chassis:'))).toEqual([]);

      // Active feat: Sapper at 15 lifetime mine kills (with progress display)
      const m3 = createDefaultMetaProfile();
      expect(applyRunToMeta(m3, finishedRun({ mineKills: 14 }), false).newUnlocks).toEqual([]);
      expect(formatChassisUnlockProgress(m3, 'sapper', 'en')).toBe('Progress 14/15');
      expect(applyRunToMeta(m3, finishedRun({ mineKills: 1 }), false).newUnlocks).toEqual(['chassis:sapper']);

      // Active feat: Falcon on perfect Elite/Boss win; Scavenger on clearing a Black Market
      const mFeat = createDefaultMetaProfile();
      expect(applyRunToMeta(mFeat, finishedRun({ perfectEliteOrBoss: true }), false).newUnlocks).toContain('chassis:falcon');
      expect(applyRunToMeta(mFeat, finishedRun({ clearedShop: true }), false).newUnlocks).toContain('chassis:scavenger');

      // Active feat: Prism Striker at 10 lifetime Reflect elite kills
      const m4 = createDefaultMetaProfile();
      expect(applyRunToMeta(m4, finishedRun({ reflectElitesKilled: 9 }), false).newUnlocks).not.toContain('chassis:prism');
      expect(formatChassisUnlockProgress(m4, 'prism', 'zh')).toBe('进度 9/10');
      expect(applyRunToMeta(m4, finishedRun({ reflectElitesKilled: 1 }), false).newUnlocks).toContain('chassis:prism');
      expect(formatUnlockLabel('chassis:prism', 'zh')).toBe('棱镜号');
      expect(formatUnlockLabel('chassis:prism', 'en')).toBe('Prism Striker');

      // Secret quest A: Blackbox-00 unlocks on Act 3 win while carrying awakened_blackbox
      const mSec = createDefaultMetaProfile();
      const bbLose = finishedRun({});
      grantRelicToBuild(bbLose.players['1'], 'awakened_blackbox');
      expect(applyRunToMeta(mSec, bbLose, false).newUnlocks).not.toContain('chassis:blackbox');
      const bbWin = finishedRun({});
      grantRelicToBuild(bbWin.players['1'], 'awakened_blackbox');
      expect(applyRunToMeta(mSec, bbWin, true).newUnlocks).toContain('chassis:blackbox');

      // Secret quest B: Bloodpact Husk unlocks on Act 3 win while carrying bloodpact_sigil + a cursed relic
      const revRun = finishedRun({});
      grantRelicToBuild(revRun.players['1'], 'bloodpact_sigil');
      expect(applyRunToMeta(mSec, revRun, true).newUnlocks).not.toContain('chassis:revenant');
      grantRelicToBuild(revRun.players['1'], 'cursed_glass_cannon');
      expect(applyRunToMeta(mSec, revRun, true).newUnlocks).toContain('chassis:revenant');

      // Secret quest C: Chameleon-X unlocks on Act 3 win while carrying mimic_core
      const chamLose = finishedRun({});
      grantRelicToBuild(chamLose.players['1'], 'mimic_core');
      expect(applyRunToMeta(mSec, chamLose, false).newUnlocks).not.toContain('chassis:chameleon');
      const chamWin = finishedRun({});
      grantRelicToBuild(chamWin.players['1'], 'mimic_core');
      expect(applyRunToMeta(mSec, chamWin, true).newUnlocks).toContain('chassis:chameleon');

      // Secret chassis have secret: true and ??? unlock text
      const bbDef = CHASSIS_LIST.find((c) => c.id === 'blackbox')!;
      const revDef = CHASSIS_LIST.find((c) => c.id === 'revenant')!;
      const chamDef = CHASSIS_LIST.find((c) => c.id === 'chameleon')!;
      expect(bbDef.secret).toBe(true);
      expect(revDef.secret).toBe(true);
      expect(chamDef.secret).toBe(true);

      // Clear badges (chassisBestProtocol) & Boss Codex stats (bossStats)
      const mBadge = createDefaultMetaProfile();
      const winP5 = finishedRun({
        bossesEncountered: ['inferno_juggernaut', 'omega_core'],
        bossesDefeated: ['inferno_juggernaut', 'omega_core'],
        perfectBosses: ['inferno_juggernaut'],
      });
      winP5.protocol = 5;
      winP5.players['1'].chassisId = 'falcon';
      applyRunToMeta(mBadge, winP5, true);
      expect(mBadge.chassisBestProtocol?.falcon).toBe(5);
      expect(mBadge.bossStats?.inferno_juggernaut).toEqual({ seen: 1, kills: 1, perfect: true });
      expect(mBadge.bossStats?.omega_core).toEqual({ seen: 1, kills: 1 });
      // Lower protocol win must not overwrite higher badge
      const winP2 = finishedRun({});
      winP2.protocol = 2;
      winP2.players['1'].chassisId = 'falcon';
      applyRunToMeta(mBadge, winP2, true);
      expect(mBadge.chassisBestProtocol?.falcon).toBe(5);
    });

    it('Chameleon-X passive: +1 damage on main & sub weapons and shifts armament on battle start', () => {
      const run = createFreshRunState('chameleon', 0);
      const b = run.players['1'];
      const vanRun = createFreshRunState('vanguard', 0);
      const vanMain = computeEffectiveBuildStats(vanRun, vanRun.players['1'], undefined, undefined, WeaponType.Normal).bulletLifeBonus;
      const chamMain = computeEffectiveBuildStats(run, b, undefined, undefined, WeaponType.Normal).bulletLifeBonus;
      const chamSub = computeEffectiveBuildStats(run, b, undefined, undefined, WeaponType.Rapid).bulletLifeBonus;
      expect(chamMain).toBe(vanMain + 1);
      expect(chamSub).toBe(1);
    });

    it('unlockAllMetaForDebug unlocks every chassis, relic, boss codex entry, P10 and 9999 pts', () => {
      const m = createDefaultMetaProfile();
      unlockAllMetaForDebug(m);
      expect(m.unlockedChassis.length).toBe(CHASSIS_LIST.length);
      expect(m.discoveredRelics.length).toBe(RELICS.length);
      expect(m.maxProtocolUnlocked).toBe(10);
      expect(m.blackBoxPoints).toBeGreaterThanOrEqual(9999);
      expect(Object.keys(m.bossStats ?? {}).length).toBeGreaterThanOrEqual(13);
    });

    it('Bloodpact Husk passive: +1 main & sub damage per cursed relic and blocks Depot hull repair', () => {
      const run = createFreshRunState('revenant', 0);
      const b = run.players['1'];
      b.hull = 3;
      expect(getDepotRepairAmount(run, 1)).toBe(0);
      expect(getDepotChoices(run, 1)).not.toContain('heal');

      const baseMain = computeEffectiveBuildStats(run, b, undefined, undefined, WeaponType.Normal).bulletLifeBonus;
      const baseSub = computeEffectiveBuildStats(run, b, undefined, undefined, WeaponType.Fire).bulletLifeBonus;
      grantRelicToBuild(b, 'cursed_blood_gold');
      grantRelicToBuild(b, 'cursed_lead_tracks');
      expect(computeEffectiveBuildStats(run, b, undefined, undefined, WeaponType.Normal).bulletLifeBonus).toBe(baseMain + 2);
      expect(computeEffectiveBuildStats(run, b, undefined, undefined, WeaponType.Fire).bulletLifeBonus).toBe(baseSub + 2);
    });

    it('Prism Striker: starts with 4 Hull and refracts ~50% of enemy normal shells while special hits still land', () => {
      const { engine, b, pTank, spawnEnemy } = bootRoguelike(777);
      const shooter = spawnEnemy(pTank.x, pTank.y - 4 * 16, 99);
      engine.holdEnemyMs = 1e9;
      const freshPrism = createFreshRunState('prism', 0);
      expect(freshPrism.players['1'].maxHull).toBe(4);
      expect(freshPrism.players['1'].maxShield).toBe(0);

      b.chassisId = 'prism';
      b.maxHull = 4;
      b.hull = 4;
      pTank.armor = 4;

      let deflected = 0;
      const trials = 40;
      for (let i = 0; i < trials; i++) {
        b.hull = 4;
        pTank.armor = 4;
        pTank.invulnMs = 0;
        const bullet = engine.spawnBullet({
          weapon: WeaponType.Normal,
          dir: Direction.Down,
          team: 0,
          ownerId: shooter.id,
          x: pTank.x + 8,
          y: pTank.y + 8,
          life: 1,
          speed: 0,
          lifetimeMs: 500,
        });
        engine.damageTank(pTank, 1, 0, shooter.id);
        if (pTank.armor === 4) deflected++;
        bullet.dead = true;
      }
      expect(deflected).toBeGreaterThan(8);
      expect(deflected).toBeLessThan(trials - 8);

      // Special weapons (e.g. Armor) are never refracted
      b.hull = 4;
      pTank.armor = 4;
      pTank.invulnMs = 0;
      const ap = engine.spawnBullet({
        weapon: WeaponType.Armor,
        dir: Direction.Down,
        team: 0,
        ownerId: shooter.id,
        x: pTank.x + 8,
        y: pTank.y + 8,
        life: 3,
        speed: 0,
        lifetimeMs: 500,
      });
      engine.damageTank(pTank, 2, 0, shooter.id);
      expect(pTank.armor).toBe(2);
      ap.dead = true;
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
