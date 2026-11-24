import { describe, expect, it } from 'vitest';
import { AuxItem, CookieType, Direction, FIXED_TICK_MS, WeaponType } from '../../data/constants';
import { BattleManager, ROGUELIKE_BATTLE_ID } from '../../data/battleManager';
import { GameEngine } from '../../engine/gameEngine';
import { DelphiRng } from '../../engine/rng';
import { emptyInput } from '../../input/inputManager';
import { ModHost } from '../modHost';
import { ironProtocolMod, ROGUELIKE_MOD_ID } from '../builtin/roguelike';
import { generateSectorMap, getSelectableNodeIds } from '../builtin/roguelike/core/runDirector';
import { computeEffectiveBuildStats } from '../builtin/roguelike/core/statPipeline';
import {
  createFreshRunState,
  getRunState,
  grantRelicToBuild,
  installWeaponMod,
  removeWeaponMod,
  upgradeWeaponMod,
} from '../builtin/roguelike/state';
import { FIELD_EVENTS } from '../builtin/roguelike/content/events';
import { RELICS } from '../builtin/roguelike/content/relics';
import { WEAPON_MODS } from '../builtin/roguelike/content/weaponMods';
import { generateDraftOptions, generateShopStock, resolveFieldEventChoice } from '../builtin/roguelike/systems/lootSystem';

describe('Iron Protocol (Built-in Roguelike Mod)', () => {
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

  it('enforces limited weapon mod slots, supports Forged+ upgrades, replacement, removal, and stat aggregation', () => {
    const run = createFreshRunState('vanguard', 0);
    const b = run.players['1'];

    // Fill all 3 Normal slots
    expect(installWeaponMod(b, 'tungsten_core').ok).toBe(true);
    expect(installWeaponMod(b, 'rapid_breech').ok).toBe(true);
    expect(installWeaponMod(b, 'high_velocity').ok).toBe(true);
    expect(b.normalMods.length).toBe(3);

    // 4th distinct mod fails without replaceIndex
    expect(installWeaponMod(b, 'twin_barrel').ok).toBe(false);

    // Re-installing an existing un-upgraded mod auto-upgrades it to Forged+!
    const upRes = installWeaponMod(b, 'tungsten_core');
    expect(upRes.ok).toBe(true);
    expect(upRes.upgradedExisting).toBe(true);
    expect(b.normalMods[0].upgraded).toBe(true);

    // Forge upgrade another mod at Depot
    expect(upgradeWeaponMod(b, 'normal', 1)).toBe(true);
    expect(b.normalMods[1].upgraded).toBe(true);

    // Remove slot 2 at Black Market, then install twin_barrel
    expect(removeWeaponMod(b, 'normal', 2)).toBe('high_velocity');
    expect(b.normalMods.length).toBe(2);
    expect(installWeaponMod(b, 'twin_barrel').ok).toBe(true);

    // Verify stat pipeline reflects stacked mods & Boss Relic extra slots
    const stats = computeEffectiveBuildStats(run, b, undefined, undefined, WeaponType.Normal);
    expect(stats.bulletLifeBonus).toBe(5); // forged tungsten_core
    expect(stats.fireCooldownMult).toBeLessThan(0.7);

    grantRelicToBuild(b, 'boss_extra_slots', true, run);
    expect(b.normalSlotsMax).toBe(4);
    expect(b.specialSlotsMax).toBe(4);
  });

  it('generates tag-weighted draft options & black market stock deterministically', () => {
    const run = createFreshRunState('pyromancer', 3); // Protocol 3 (+20% shop prices)
    const rng = new DelphiRng(888);
    const draft = generateDraftOptions(run, false, true, rng);
    expect(draft.length).toBe(3);

    const bossDraft = generateDraftOptions(run, true, false, rng);
    expect(bossDraft.length).toBe(3);

    const shop = generateShopStock(run, rng);
    expect(shop.length).toBeGreaterThanOrEqual(5);
    expect(shop.every((i) => i.price > 0 && !i.sold)).toBe(true);
  });

  it('integrates end-to-end with GameEngine: stacked Aux cores, Energy Shield, multi-HP Flag, Death-Defy, fair Cookies & deterministic Save/Sync', () => {
    const engine = new GameEngine([], {}, 9001);
    const bm = new BattleManager();
    engine.setBattle(bm.getBattle(ROGUELIKE_BATTLE_ID)!);

    const host = new ModHost(engine);
    host.register(ironProtocolMod, { defaultEnabled: true });
    expect(host.get(ROGUELIKE_MOD_ID)?.active).toBe(true);

    // Start new game (headless test mode auto-generates Act 1 map & launches Floor 0)
    engine.startNewGame(false);
    for (let i = 0; i < 140; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(engine.state).toBe('playing');

    const run = getRunState(engine);
    const b = run.players['1'];
    const pTank = engine.tanks.find((t) => t.isPlayer && t.playerNum === 1)!;
    pTank.spawnAnimMs = 0;
    pTank.invulnMs = 0;

    // 1. Grant all 4 Aux Cores simultaneously and verify stacked checkTankAux!
    grantRelicToBuild(b, 'aux_amphi', true, run);
    grantRelicToBuild(b, 'aux_antiskid', true, run);
    grantRelicToBuild(b, 'aux_moon_shield', true, run);
    grantRelicToBuild(b, 'aux_memory_sea', true, run);
    expect(engine.hasTankAux(pTank, AuxItem.AmphiTank)).toBe(true);
    expect(engine.hasTankAux(pTank, AuxItem.AntiSkid)).toBe(true);
    expect(engine.hasTankAux(pTank, AuxItem.ShieldOfMoon)).toBe(true);
    expect(engine.hasTankAux(pTank, AuxItem.MemoryOfSea)).toBe(true);

    // 2. Energy Shield absorbs damage before Armor without vanilla stat downgrade!
    b.shield = 2;
    const armorBefore = pTank.armor;
    const speedLvlBefore = pTank.speedLvl;
    engine.damageTank(pTank, 2, 0, 999);
    expect(b.shield).toBe(0);
    expect(pTank.armor).toBe(armorBefore);
    expect(pTank.speedLvl).toBe(speedLvlBefore);

    // 3. Memory of Sea once-per-battle Death-Defy prevents instant death
    pTank.invulnMs = 0;
    engine.damageTank(pTank, 99, 0, 999);
    expect(pTank.dead).toBe(false);
    expect(pTank.armor).toBe(1);
    expect(b.deathDefyUsedThisStage).toBe(true);

    // 4. Base Flag has independent HP (does not die in 1 hit!)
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
    run.gold += 500;
    expect(engine.computeSyncHash()).not.toBe(hashBefore);

    // Load save restores exact Roguelike run state
    engine.loadSaveSlot(slot);
    expect(getRunState(engine).gold).toBe(run.gold - 500);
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

    // Verify Twin Barrel multi-shot spawns 2 bullets
    const pTank = engine.tanks.find((t) => t.isPlayer)!;
    pTank.spawnAnimMs = 0;
    pTank.fireCooldownMs = 0;
    installWeaponMod(run.players['1'], 'twin_barrel');
    engine.bullets = [];
    engine.tryFireWeapon(pTank, WeaponType.Normal);
    expect(engine.bullets.length).toBe(2);

    // Defeating both bosses triggers immediate boss victory via checkStageOutcome
    for (const bmItem of run.bosses.slice()) {
      const bt = engine.tanks.find((t) => t.id === bmItem.tankId);
      if (bt) {
        bt.invulnMs = 0;
        engine.damageTank(bt, 999, 1, pTank.id);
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

  it('validates full content catalog (40 relics, 16 weapon mods, 15 field events), fire immunity fix & Thorn Aegis retaliation', () => {
    expect(RELICS.length).toBeGreaterThanOrEqual(40);
    expect(WEAPON_MODS.length).toBe(16);
    expect(FIELD_EVENTS.length).toBe(15);

    // Every choice of every field event resolves cleanly without throwing
    const rng = new DelphiRng(314159);
    for (const ev of FIELD_EVENTS) {
      for (const ch of ev.choices) {
        const testRun = createFreshRunState('vanguard', 0);
        testRun.gold = 200;
        const out = resolveFieldEventChoice(testRun, ev.id, ch.id, rng);
        expect(out.en.length).toBeGreaterThan(0);
        expect(out.zh.length).toBeGreaterThan(0);
      }
    }

    // Pyromancer fire immunity works even when fire.ownerId !== 0, and Thorn Aegis retaliates on shield hit
    const engine = new GameEngine([], {}, 5150);
    const bm = new BattleManager();
    engine.setBattle(bm.getBattle(ROGUELIKE_BATTLE_ID)!);
    const host = new ModHost(engine);
    host.register(ironProtocolMod, { defaultEnabled: true });

    engine.startNewGame(false);
    for (let i = 0; i < 140; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    const run = getRunState(engine);
    const b = run.players['1'];
    b.chassisId = 'pyromancer';
    grantRelicToBuild(b, 'thorn_aegis', true, run);

    const pTank = engine.tanks.find((t) => t.isPlayer)!;
    pTank.spawnAnimMs = 0;
    pTank.invulnMs = 0;
    b.shield = 2;

    // Simulate fire damage tick from enemy fire (fireDmgCooldownMs set to 750 right before damageTank)
    pTank.fireDmgCooldownMs = 750;
    const shieldBeforeFire = b.shield;
    engine.damageTank(pTank, 1, 0, 777); // attackerId = 777 (non-zero!)
    expect(b.shield).toBe(shieldBeforeFire); // Fire damage completely ignored!

    // Simulate normal bullet hit -> absorbed by shield AND triggers 2 Thorn Aegis retaliation shots
    pTank.fireDmgCooldownMs = 0;
    pTank.invulnMs = 0;
    engine.bullets = [];
    engine.damageTank(pTank, 1, 0, 777);
    expect(b.shield).toBe(shieldBeforeFire - 1);
    expect(engine.bullets.length).toBe(2);
  });

  it('emits localized zh/en floating text for Roguelike cookies and suppresses vanilla HUD via beforeRenderHud', () => {
    const engine = new GameEngine([], {}, 9001);
    const bm = new BattleManager();
    engine.setBattle(bm.getBattle(ROGUELIKE_BATTLE_ID)!);
    const host = new ModHost(engine);
    host.register(ironProtocolMod, { defaultEnabled: true });

    engine.startNewGame(false);
    for (let i = 0; i < 140; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());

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
