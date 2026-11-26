import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuxItem, CookieType, Direction, FIXED_TICK_MS, WeaponType } from '../../data/constants';
import { BattleManager, ROGUELIKE_BATTLE_ID } from '../../data/battleManager';
import { GameEngine } from '../../engine/gameEngine';
import { DelphiRng } from '../../engine/rng';
import { emptyInput } from '../../input/inputManager';
import { ModHost } from '../modHost';
import { ironProtocolMod, ironProtocolTestOptions, ROGUELIKE_MOD_ID } from '../builtin/roguelike';
import { generateSectorMap, getSelectableNodeIds } from '../builtin/roguelike/core/runDirector';
import { computeEffectiveBuildStats } from '../builtin/roguelike/core/statPipeline';
import {
  createFreshRunState,
  getRunState,
  grantRelicToBuild,
  switchMainGun,
  upgradeWeapon,
} from '../builtin/roguelike/state';
import { CHASSIS_LIST } from '../builtin/roguelike/content/chassis';
import { FIELD_EVENTS } from '../builtin/roguelike/content/events';
import { RELICS } from '../builtin/roguelike/content/relics';
import { MAIN_GUNS } from '../builtin/roguelike/content/weapons';
import { RL_GLYPH, RL_NODE_ICON, SUB_WEAPON_GLYPH } from '../builtin/roguelike/render/iconAtlas';
import { SUB_WEAPONS } from '../builtin/roguelike/content/weapons';
import { NODE_VISUALS } from '../builtin/roguelike/render/visualRegistry';
import { ROGUELIKE_MOD_ID as MOD_ID, RUN_STATE_VERSION } from '../builtin/roguelike/types';
import {
  applyOffer,
  generateDraftOptions,
  generateShopStock,
  resolveFieldEventChoice,
} from '../builtin/roguelike/systems/lootSystem';

function bootRoguelike(seed: number) {
  const engine = new GameEngine([], {}, seed);
  const bm = new BattleManager();
  engine.setBattle(bm.getBattle(ROGUELIKE_BATTLE_ID)!);
  const host = new ModHost(engine);
  host.register(ironProtocolMod, { defaultEnabled: true });
  engine.startNewGame(false);
  for (let i = 0; i < 140; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
  return { engine, host };
}

describe('Iron Protocol (Built-in Roguelike Mod)', () => {
  beforeAll(() => {
    ironProtocolTestOptions.quickStart = true;
  });
  afterAll(() => {
    ironProtocolTestOptions.quickStart = false;
  });

  it('registers the built-in Roguelike battle in BattleManager', () => {
    const bm = new BattleManager();
    const rogue = bm.getBattle(ROGUELIKE_BATTLE_ID);
    expect(rogue).toBeDefined();
    expect(rogue?.mode).toBe('roguelike');
    expect(rogue?.source).toBe('builtin');
  });

  it('generates deterministic, non-crossing 12-floor DAG Sector Maps with Slay-the-Spire spacing rules', () => {
    const mapA = generateSectorMap(1, 0, new DelphiRng(123456));
    const mapB = generateSectorMap(1, 0, new DelphiRng(123456));
    expect(mapA).toEqual(mapB);
    expect(mapA.floors).toBe(12);

    const f0 = mapA.nodes.filter((n) => n.floor === 0);
    const f10 = mapA.nodes.filter((n) => n.floor === 10);
    const f11 = mapA.nodes.filter((n) => n.floor === 11);

    expect(f0.length).toBeGreaterThanOrEqual(2);
    expect(f0.every((n) => n.type === 'skirmish')).toBe(true);
    expect(f10.length).toBeGreaterThanOrEqual(1);
    expect(f10.every((n) => n.type === 'depot')).toBe(true);
    expect(f11.length).toBe(1);
    expect(f11[0].type).toBe('boss');
    expect(f11[0].bossId).toBe('inferno_juggernaut');

    // Every non-boss node must have at least one forward edge to floor + 1
    const byId = new Map(mapA.nodes.map((n) => [n.id, n]));
    for (const n of mapA.nodes) {
      if (n.floor < 11) {
        expect(n.nextIds.length).toBeGreaterThan(0);
        for (const nid of n.nextIds) {
          const target = byId.get(nid);
          expect(target).toBeDefined();
          expect(target!.floor).toBe(n.floor + 1);
        }
      }
    }

    // Selectable start nodes match floor 0
    const run = createFreshRunState('vanguard', 0);
    run.sectorMap = mapA;
    expect(getSelectableNodeIds(run).sort()).toEqual(f0.map((n) => n.id).sort());
  });

  it('uses one upgradable main + sub weapon slot and integer-only stats', () => {
    const run = createFreshRunState('vanguard', 0);
    const b = run.players['1'];
    expect(b.mainGun).toBe('standard');
    expect(b.mainLevel).toBe(1);
    expect(b.subWeapon).toBe(WeaponType.Rapid);

    // Levels cap at 3
    expect(upgradeWeapon(b, 'main')).toBe(true);
    expect(upgradeWeapon(b, 'main')).toBe(true);
    expect(upgradeWeapon(b, 'main')).toBe(false);
    expect(b.mainLevel).toBe(3);

    // Standard Lv3: -50% reload & +1 damage/pierce, only on the main cannon
    const mainStats = computeEffectiveBuildStats(run, b, undefined, undefined, WeaponType.Normal);
    expect(mainStats.fireCooldownMult).toBeCloseTo(0.5);
    expect(mainStats.bulletLifeBonus).toBe(1);
    const subStats = computeEffectiveBuildStats(run, b, undefined, undefined, WeaponType.Rapid);
    expect(subStats.fireCooldownMult).toBe(1);
    expect(subStats.bulletLifeBonus).toBe(0);

    // Swapping the main gun keeps the slot level
    switchMainGun(b, 'tungsten');
    expect(b.mainLevel).toBe(3);
    expect(computeEffectiveBuildStats(run, b, undefined, undefined, WeaponType.Normal).bulletLifeBonus).toBe(5);

    // Relics never stack
    expect(grantRelicToBuild(b, 'reactive_armor', true, run)).toBe(true);
    expect(grantRelicToBuild(b, 'reactive_armor', true, run)).toBe(false);
    expect(b.maxHull).toBe(7);

    // Modular Turret: +1 level to both weapons, Max Hull -1
    const run2 = createFreshRunState('bastion', 0);
    const b2 = run2.players['1'];
    grantRelicToBuild(b2, 'boss_modular_turret', true, run2);
    expect(b2.mainLevel).toBe(2);
    expect(b2.subLevel).toBe(2);
    expect(b2.maxHull).toBe(6);
  });

  it('makes main-cannon reload the fire-rate limit: slow at Lv1, near-seamless at Standard Lv3, relics stack', () => {
    const { engine } = bootRoguelike(777);
    const run = getRunState(engine);
    const b = run.players['1'];
    const pTank = engine.tanks.find((t) => t.isPlayer)!;
    for (const e of engine.tanks) if (!e.isPlayer) e.dead = true;
    pTank.invulnMs = 1e9;
    const hold = { ...emptyInput(), fireNormal: true };
    const avgGapMs = (level: number) => {
      b.mainLevel = level;
      pTank.fireCooldownMs = 0;
      const shots: number[] = [];
      let seen = new Set(engine.bullets.map((x) => x.id));
      for (let i = 0; i < 250; i++) {
        engine.stepFixedTick(FIXED_TICK_MS, hold, emptyInput());
        if (engine.bullets.some((x) => x.ownerId === pTank.id && !seen.has(x.id))) shots.push(i * FIXED_TICK_MS);
        seen = new Set(engine.bullets.map((x) => x.id));
      }
      return (shots[shots.length - 1] - shots[0]) / (shots.length - 1);
    };
    const lv1 = avgGapMs(1);
    const lv3 = avgGapMs(3);
    expect(lv1).toBeGreaterThan(740); // 800ms base reload (quantized to the 25Hz control tick)
    expect(lv3).toBeLessThan(420); // Standard Lv3 -50% -> ~400ms, no bullet-slot stalls
    grantRelicToBuild(b, 'autoloader');
    expect(avgGapMs(3)).toBeLessThan(lv3 - 30); // reload relics still matter on top of Lv3
  });

  it('makes move speed a run stat: wide chassis spread, speed relics, 2x cap, and unlimited Sapper mines', () => {
    const run = createFreshRunState('vanguard', 0);
    const speedOf = (id: Parameters<typeof createFreshRunState>[0]) =>
      computeEffectiveBuildStats(run, createFreshRunState(id, 0).players['1']).maxSpeedMult;
    expect(speedOf('sapper')).toBeCloseTo(1.35);
    expect(speedOf('bastion')).toBeCloseTo(0.75);

    const b = run.players['1'];
    grantRelicToBuild(b, 'turbo_tracks');
    grantRelicToBuild(b, 'boss_overdrive_engine');
    expect(computeEffectiveBuildStats(run, b).maxSpeedMult).toBeCloseTo(1.8);
    b.speedBurstMs = 1000;
    grantRelicToBuild(b, 'adrenaline_injector');
    expect(computeEffectiveBuildStats(run, b).maxSpeedMult).toBe(2); // capped

    // Sapper: no active-mine limit (one per 10 tiles driven)
    const { engine } = bootRoguelike(2468);
    const r = getRunState(engine);
    const sb = r.players['1'];
    sb.chassisId = 'sapper';
    const pTank = engine.tanks.find((t) => t.isPlayer)!;
    pTank.spawnAnimMs = 0;
    for (const e of engine.tanks) if (!e.isPlayer) e.dead = true;
    let placed = 0;
    for (let i = 0; i < 6; i++) {
      pTank.x = 64 + i * 48; // distinct tiles
      pTank.speed = 1;
      sb.distMovedPx = 160;
      const before = engine.mines.filter((m) => !m.dead && m.team === pTank.team).length;
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
      placed += engine.mines.filter((m) => !m.dead && m.team === pTank.team).length - before;
    }
    expect(placed).toBe(6);
  });

  it('keeps Hull & Shield scarce: only the glass-hull chassis starts with shields', () => {
    for (const c of CHASSIS_LIST) {
      if (c.baseShield > 0) {
        expect(c.baseHull).toBeLessThanOrEqual(3);
      }
    }
    expect(CHASSIS_LIST.filter((c) => c.baseShield > 0).map((c) => c.id)).toEqual(['amphibian']);

    const run = createFreshRunState('vanguard', 0);
    expect(run.version).toBe(RUN_STATE_VERSION);
    expect(run.flagMaxHp).toBe(3);
    expect(run.players['1'].maxShield).toBe(0);
    expect(createFreshRunState('vanguard', 4).flagMaxHp).toBe(2);
    expect(createFreshRunState('vanguard', 7).players['1'].maxHull).toBe(5);

    // Shield Capacitor is the way to earn a shield; Unstable Overcharger forbids shields
    const b = run.players['1'];
    grantRelicToBuild(b, 'capacitor_cell', true, run);
    expect(b.maxShield).toBe(1);
    expect(b.shield).toBe(1);
    grantRelicToBuild(b, 'cursed_berserk_engine', true, run);
    expect(b.maxShield).toBe(0);
  });

  it('generates draft options & black market stock deterministically', () => {
    const run = createFreshRunState('pyromancer', 3); // Protocol 3 (+20% shop prices)
    const eliteDraft = generateDraftOptions(run, false, true, new DelphiRng(888));
    expect(eliteDraft.length).toBe(3);
    expect(eliteDraft[0].kind).toBe('upgrade');
    expect(eliteDraft).toEqual(generateDraftOptions(createFreshRunState('pyromancer', 3), false, true, new DelphiRng(888)));

    const bossDraft = generateDraftOptions(run, true, false, new DelphiRng(889));
    expect(bossDraft.length).toBe(3);
    expect(bossDraft.every((o) => o.kind === 'relic' && RELICS.find((r) => r.id === o.refId)?.rarity === 'boss')).toBe(true);

    // Normal draft: 1 refit + 2 relics; perfect battle guarantees a Rare
    run.battlePerfect = true;
    const normal = generateDraftOptions(run, false, false, new DelphiRng(890));
    expect(['main_swap', 'sub_swap']).toContain(normal[0].kind);
    expect(RELICS.find((r) => r.id === normal[1].refId)?.rarity).toBe('rare');

    const shop = generateShopStock(run, new DelphiRng(891));
    expect(shop.length).toBeGreaterThanOrEqual(5);
    expect(shop.every((i) => i.price > 0 && !i.sold)).toBe(true);
    const repair = shop.find((i) => i.kind === 'repair_hull')!;
    expect(repair.price).toBe(95); // 80G * 1.2

    // Repair only applies when damaged
    const b = run.players['1'];
    expect(applyOffer(run, b, 'repair_hull', 'repair_hull')).toBe(false);
    b.hull = 1;
    expect(applyOffer(run, b, 'repair_hull', 'repair_hull')).toBe(true);
    expect(b.hull).toBe(3);
  });

  it('integrates end-to-end with GameEngine: Aux cores, Shield, persistent Hull, Memory of Sea, multi-HP Flag & deterministic Save/Sync', () => {
    const { engine, host } = bootRoguelike(9001);
    expect(host.get(ROGUELIKE_MOD_ID)?.active).toBe(true);
    expect(engine.state).toBe('playing');

    const run = getRunState(engine);
    const b = run.players['1'];
    const pTank = engine.tanks.find((t) => t.isPlayer && t.playerNum === 1)!;
    pTank.spawnAnimMs = 0;
    pTank.invulnMs = 0;
    expect(pTank.armor).toBe(b.hull);

    // 1. Aux cores from relics are recognised by checkTankAux
    grantRelicToBuild(b, 'aux_amphi', true, run);
    grantRelicToBuild(b, 'aux_antiskid', true, run);
    grantRelicToBuild(b, 'aux_moon_shield', true, run);
    grantRelicToBuild(b, 'aux_memory_sea', true, run);
    expect(engine.hasTankAux(pTank, AuxItem.AmphiTank)).toBe(true);
    expect(engine.hasTankAux(pTank, AuxItem.AntiSkid)).toBe(true);
    expect(engine.hasTankAux(pTank, AuxItem.ShieldOfMoon)).toBe(true);
    expect(engine.hasTankAux(pTank, AuxItem.MemoryOfSea)).toBe(true);

    // 2. A shield absorbs one whole hit; without shields, hull takes it (capped at 2 per hit)
    b.shield = 1;
    const hullBefore = pTank.armor;
    engine.damageTank(pTank, 2, 0, 999);
    expect(b.shield).toBe(0);
    expect(pTank.armor).toBe(hullBefore);
    expect(run.battlePerfect).toBe(true);

    pTank.invulnMs = 0;
    engine.damageTank(pTank, 5, 0, 999);
    expect(pTank.armor).toBe(hullBefore - 2);
    expect(run.battlePerfect).toBe(false);

    // 3. Memory of Sea saves you once per RUN, then shatters
    pTank.invulnMs = 0;
    pTank.armor = 1;
    engine.damageTank(pTank, 2, 0, 999);
    expect(pTank.dead).toBe(false);
    expect(pTank.armor).toBe(1);
    expect(b.relics['aux_memory_sea']).toBeUndefined();
    expect(b.auxCores.includes(AuxItem.MemoryOfSea)).toBe(false);

    // 4. Base Flag has independent HP (3 by default)
    engine.flag.invulnMs = 0;
    const flagHpBefore = run.flagHp;
    engine.spawnBullet({
      weapon: WeaponType.Normal,
      dir: Direction.Down,
      team: 0,
      ownerId: 999,
      x: engine.flag.x + 8,
      y: engine.flag.y - 4,
    });
    for (let i = 0; i < 6; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(run.flagHp).toBe(flagHpBefore - 1);
    expect(engine.flag.alive).toBe(true);

    // 5. Enemy stealing Bomb does NOT insta-kill player!
    const enemy = engine.tanks.find((t) => !t.isPlayer && !t.dead);
    if (enemy) {
      engine.applyCookieEffect(enemy, CookieType.Bomb);
      expect(pTank.dead).toBe(false);
    }

    // 6. SaveSlot persistence & computeSyncHash determinism
    const hashBefore = engine.computeSyncHash();
    const slot = engine.exportSaveSlot('Iron Protocol');
    expect(slot.modData?.[ROGUELIKE_MOD_ID]).toBeDefined();

    // Mutate gold -> sync hash changes
    const goldAtSave = b.gold;
    b.gold += 500;
    expect(engine.computeSyncHash()).not.toBe(hashBefore);

    // Load save restores exact Roguelike run state
    engine.loadSaveSlot(slot);
    expect(getRunState(engine).players['1'].gold).toBe(goldAtSave);
  });

  it('runs Boss AI (Act 1-3), Multi-Shot Twin Barrel, and 45s Survival Blitz custom victory cleanly', () => {
    const engine = new GameEngine([], {}, 4242);
    const bm = new BattleManager();
    engine.setBattle(bm.getBattle(ROGUELIKE_BATTLE_ID)!);
    const host = new ModHost(engine);
    host.register(ironProtocolMod, { defaultEnabled: true });

    engine.startNewGame(false);
    const run = getRunState(engine);

    // 1. Test Boss node spawning & Boss AI execution
    const bossNode = run.sectorMap!.nodes.find((n) => n.type === 'boss')!;
    bossNode.bossId = 'twin_rail_striders';
    run.currentNodeId = bossNode.id;
    run.battleNodeType = 'boss';
    run.battleBossId = 'twin_rail_striders';
    engine.beginStage(true);
    for (let i = 0; i < 140; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(engine.state).toBe('playing');
    expect(run.bosses.length).toBe(2); // Twin Rail-Striders!
    expect(run.battleNoFlag).toBe(true);

    // Twin main cannon spawns 2 shells (3 at Lv3)
    const pTank = engine.tanks.find((t) => t.isPlayer)!;
    pTank.spawnAnimMs = 0;
    pTank.fireCooldownMs = 0;
    switchMainGun(run.players['1'], 'twin');
    engine.bullets = [];
    engine.tryFireWeapon(pTank, WeaponType.Normal);
    expect(engine.bullets.length).toBe(2);
    run.players['1'].mainLevel = 3;
    pTank.fireCooldownMs = 0;
    engine.bullets = [];
    pTank.activeSlots = 0;
    engine.tryFireWeapon(pTank, WeaponType.Normal);
    expect(engine.bullets.length).toBe(3);

    // Bosses take at most 5 damage per hit
    const boss = engine.tanks.find((t) => t.id === run.bosses[0].tankId)!;
    boss.invulnMs = 0;
    const bossHp = boss.armor;
    engine.damageTank(boss, 50, 1, pTank.id);
    expect(boss.armor).toBe(bossHp - 5);

    // Defeating both bosses triggers immediate boss victory via checkStageOutcome
    for (const bmItem of run.bosses.slice()) {
      const bt = engine.tanks.find((t) => t.id === bmItem.tankId);
      if (bt) {
        bt.invulnMs = 0;
        bt.armor = 1;
        engine.damageTank(bt, 1, 1, pTank.id);
      }
    }
    engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(run.bosses.length).toBe(0);
    expect(engine.state).toBe('stage_out');
    expect(engine.stageOut?.won).toBe(true);

    // 2. Test Survival Blitz 45s victory
    run.battleNodeType = 'blitz';
    run.currentNodeId = run.sectorMap!.nodes[0].id;
    run.sectorMap!.nodes[0].type = 'blitz';
    engine.beginStage(true);
    for (let i = 0; i < 140; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(engine.state).toBe('playing');
    expect(run.battleSurvivalTargetMs).toBe(45000);
    run.battleSurvivalElapsedMs = 45000;
    engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(engine.state).toBe('stage_out');
    expect(engine.stageOut?.won).toBe(true);
  });

  it('validates the content catalog (one-line relics, 4 main guns, 15 events) and fire immunity', () => {
    expect(RELICS.length).toBeGreaterThanOrEqual(28);
    expect(new Set(RELICS.map((r) => r.id)).size).toBe(RELICS.length);
    for (const r of RELICS) {
      const en = typeof r.description === 'string' ? r.description : r.description.en;
      expect(en.split('. ').length).toBe(1); // one sentence each
      if (r.rarity === 'boss' && r.id !== 'aux_memory_sea') expect(en).toMatch(/but/);
    }
    expect(MAIN_GUNS.length).toBe(4);
    expect(FIELD_EVENTS.length).toBe(15);

    // Every relic, main gun and map node has hand-drawn pixel art (scripts/gen_rl_icons.py)
    for (const r of RELICS) expect(RL_GLYPH[r.id], r.id).toBeTypeOf('number');
    for (const g of MAIN_GUNS) expect(RL_GLYPH[`gun_${g.id}`], g.id).toBeTypeOf('number');
    for (const w of SUB_WEAPONS) expect(RL_GLYPH[SUB_WEAPON_GLYPH[w]], String(w)).toBeTypeOf('number');
    for (const t of Object.keys(NODE_VISUALS)) expect(RL_NODE_ICON[t], t).toBeTypeOf('number');

    // Every choice of every field event resolves cleanly without throwing
    const rng = new DelphiRng(314159);
    for (const ev of FIELD_EVENTS) {
      for (const ch of ev.choices) {
        const testRun = createFreshRunState('vanguard', 0);
        testRun.gold = 200;
        const out = resolveFieldEventChoice(testRun, ev.id, ch.id, rng);
        expect(out.en.length).toBeGreaterThan(0);
        expect(out.zh.length).toBeGreaterThan(0);
        expect(testRun.players['1'].hull).toBeGreaterThanOrEqual(1);
      }
    }

    // Pyromancer fire immunity works even when fire.ownerId !== 0
    const { engine } = bootRoguelike(5150);
    const run = getRunState(engine);
    const b = run.players['1'];
    b.chassisId = 'pyromancer';
    const pTank = engine.tanks.find((t) => t.isPlayer)!;
    pTank.spawnAnimMs = 0;
    pTank.invulnMs = 0;
    const hullBefore = pTank.armor;
    pTank.fireDmgCooldownMs = 750;
    engine.damageTank(pTank, 1, 0, 777);
    expect(pTank.armor).toBe(hullBefore);
    expect(run.battlePerfect).toBe(true);
  });

  it('discards in-progress runs from older save versions and never auto-heals Hull between battles', () => {
    const { engine } = bootRoguelike(777);
    const run = getRunState(engine);
    const b = run.players['1'];
    const pTank = engine.tanks.find((t) => t.isPlayer)!;
    pTank.armor = 2;

    // Win the battle: Hull stays at 2, perfect bonus not granted (hull was damaged)
    run.battlePerfect = false;
    const goldBefore = b.gold;
    // Let the real post-battle flow (recovery + reward phase) run
    ironProtocolTestOptions.quickStart = false;
    engine.enemyPool = [];
    engine.enemiesRemainingToSpawn = 0;
    for (const t of engine.tanks) if (!t.isPlayer) t.dead = true;
    for (let i = 0; i < 400 && engine.state === 'playing'; i++) {
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    }
    for (let i = 0; i < 600 && run.phase === 'in_battle'; i++) {
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    }
    ironProtocolTestOptions.quickStart = true;
    const after = getRunState(engine);
    expect(after.phase).toBe('reward_draft');
    expect(engine.simulationHeld).toBe(true);
    expect(after.players['1'].hull).toBe(2);
    expect(after.players['1'].gold).toBeGreaterThanOrEqual(goldBefore + 20);

    // Old-version run data is discarded
    engine.setModData(MOD_ID, { ...run, version: 1 });
    const fresh = getRunState(engine);
    expect(fresh.version).toBe(RUN_STATE_VERSION);
    expect(fresh.active).toBe(false);
  });

  it('emits localized zh/en floating text for Roguelike cookies and suppresses vanilla HUD via beforeRenderHud', () => {
    const { engine } = bootRoguelike(9001);
    const pTank = engine.tanks.find((t) => t.isPlayer)!;
    engine.floatingTexts = [];

    // Trigger HoldEnemy cookie pickup via beforeCookiePickup hook
    const cookieCtx = {
      engine,
      tank: pTank,
      cookie: CookieType.HoldEnemy,
      cancel: false,
    };
    engine.hooks.emit('beforeCookiePickup', cookieCtx);
    expect(cookieCtx.cancel).toBe(true);
    expect(engine.floatingTexts.length).toBe(1);
    expect(engine.floatingTexts[0].payload).toEqual({
      kind: 'localized',
      en: 'EMP FREEZE',
      zh: '电磁冻结',
    });

    // Verify beforeRenderHud cancels vanilla HUD while Roguelike run is active
    const hudCtx = {
      engine,
      ctx: {} as CanvasRenderingContext2D,
      renderer: {} as never,
      cancel: false,
    };
    engine.hooks.emit('beforeRenderHud', hudCtx);
    expect(hudCtx.cancel).toBe(true);
  });
});
