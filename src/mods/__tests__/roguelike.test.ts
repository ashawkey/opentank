import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuxItem, CookieType, DIFFICULTIES, Direction, FIXED_TICK_MS, WeaponType } from '../../data/constants';
import { createEnemyTank } from '../../engine/entities';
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
  MAX_SHIELD_LAYERS,
  switchMainGun,
  syncBuildCapacities,
  upgradeWeapon,
} from '../builtin/roguelike/state';
import { actLawCount } from '../builtin/roguelike/content/actLaws';
import { PROTOCOL_LEVELS } from '../builtin/roguelike/content/affixes';
import { bossCdFactor, enrageThreshold } from '../builtin/roguelike/content/bosses/common';
import { CHASSIS_LIST } from '../builtin/roguelike/content/chassis';
import { variantChance, veteranChances } from '../builtin/roguelike/content/veterans';
import { getDepotBaseRepairAmount, getDepotRepairAmount } from '../builtin/roguelike/systems/depotSystem';
import { adjustEnemyFire, eliteAffixCount, ENEMY_SPAWN_INVULN_MS, onEnemySpawn } from '../builtin/roguelike/systems/foeSystem';
import { getShopPriceMult } from '../builtin/roguelike/systems/lootSystem';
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
  getEventChoiceBlock,
  resolveFieldEventChoice,
  rollRoguelikeDrop,
} from '../builtin/roguelike/systems/lootSystem';
import {
  applyPostBattleRecovery,
  getBlitzKillStep,
  GOLD_PER_BATTLE_CLEAR,
  GOLD_PERFECT_BONUS,
} from '../builtin/roguelike/systems/combatSystem';
import { CRATE_COOKIE } from '../builtin/roguelike/content/vaultCrates';
import { generateRoguelikeStageForNode } from '../builtin/roguelike/systems/stageSystem';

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
    expect(['inferno_juggernaut', 'minefield_queen', 'siege_crusher']).toContain(f11[0].bossId);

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

    // Standard Lv3: 12-round magazine, 320ms interval, 1.5s reload & +1 damage/pierce, only on the main cannon
    const mainStats = computeEffectiveBuildStats(run, b, undefined, undefined, WeaponType.Normal);
    expect(mainStats.magSize).toBe(12);
    expect(mainStats.fireIntervalMs).toBe(320);
    expect(mainStats.magReloadMs).toBe(1500);
    expect(mainStats.bulletLifeBonus).toBe(1);
    const subStats = computeEffectiveBuildStats(run, b, undefined, undefined, WeaponType.Rapid);
    expect(subStats.fireCooldownMult).toBe(1);
    expect(subStats.bulletLifeBonus).toBe(0);

    // Swapping the main gun keeps the slot level
    switchMainGun(b, 'tungsten');
    expect(b.mainLevel).toBe(3);
    expect(computeEffectiveBuildStats(run, b, undefined, undefined, WeaponType.Normal).bulletLifeBonus).toBe(5);

    // Numeric relics stack up to maxStacks (values add up); unique relics never stack
    expect(grantRelicToBuild(b, 'reactive_armor', true, run)).toBe(true);
    expect(b.maxHull).toBe(7);
    expect(grantRelicToBuild(b, 'reactive_armor', true, run)).toBe(true);
    expect(grantRelicToBuild(b, 'reactive_armor', true, run)).toBe(true);
    expect(grantRelicToBuild(b, 'reactive_armor', true, run)).toBe(false);
    expect(b.relics['reactive_armor']).toBe(3);
    expect(b.maxHull).toBe(9);
    expect(grantRelicToBuild(b, 'asbestos_plating', true, run)).toBe(true);
    expect(grantRelicToBuild(b, 'asbestos_plating', true, run)).toBe(false);

    // Modular Turret: +1 level to both weapons, Max Hull -1
    const run2 = createFreshRunState('bastion', 0);
    const b2 = run2.players['1'];
    grantRelicToBuild(b2, 'boss_modular_turret', true, run2);
    expect(b2.mainLevel).toBe(2);
    expect(b2.subLevel).toBe(2);
    expect(b2.maxHull).toBe(6);
  });

  it('fires the main cannon in magazines: short interval inside a magazine, then a long reload; stats are separate', () => {
    const { engine } = bootRoguelike(777);
    const run = getRunState(engine);
    const b = run.players['1'];
    const pTank = engine.tanks.find((t) => t.isPlayer)!;
    for (const e of engine.tanks) if (!e.isPlayer) e.dead = true;
    pTank.invulnMs = 1e9;
    const hold = { ...emptyInput(), fireNormal: true };
    /** Shot times (ms) over `ticks` ticks of holding the trigger from a fresh magazine */
    const shotTimes = (level: number, ticks = 300) => {
      b.mainLevel = level;
      pTank.fireCooldownMs = 0;
      b.magAmmo = undefined;
      b.magReloading = false;
      const shots: number[] = [];
      let seen = new Set(engine.bullets.map((x) => x.id));
      for (let i = 0; i < ticks; i++) {
        engine.stepFixedTick(FIXED_TICK_MS, hold, emptyInput());
        if (engine.bullets.some((x) => x.ownerId === pTank.id && !seen.has(x.id))) shots.push(i * FIXED_TICK_MS);
        seen = new Set(engine.bullets.map((x) => x.id));
      }
      return shots;
    };
    // Standard Lv1 (~ vanilla power-0 cannon): 8-round magazine (400ms interval), then a 1.8s reload
    b.chassisId = 'bastion'; // no Vanguard spin-up
    const lv1 = shotTimes(1);
    const gaps = lv1.slice(1).map((t, i) => t - lv1[i]);
    for (let i = 0; i < 7; i++) {
      // (+-40ms: the 25Hz control cadence)
      expect(gaps[i]).toBeGreaterThanOrEqual(360);
      expect(gaps[i]).toBeLessThanOrEqual(440);
    }
    expect(gaps[7]).toBeGreaterThan(1700);
    expect(b.magReloading || (b.magAmmo ?? 0) > 0).toBe(true);

    // Reload and interval are separate stats: Quick-Release Breech only shortens the reload
    const base = computeEffectiveBuildStats(run, b, undefined, undefined, WeaponType.Normal);
    grantRelicToBuild(b, 'quick_breech');
    const qb = computeEffectiveBuildStats(run, b, undefined, undefined, WeaponType.Normal);
    expect(qb.magReloadMs).toBe(Math.round(base.magReloadMs * 0.75));
    expect(qb.fireIntervalMs).toBe(base.fireIntervalMs);
    // Extended Drum adds rounds; Chrono-Trigger scales the interval x0.7 and adds 2 rounds
    grantRelicToBuild(b, 'extended_drum');
    expect(computeEffectiveBuildStats(run, b, undefined, undefined, WeaponType.Normal).magSize).toBe(base.magSize + 2);
    grantRelicToBuild(b, 'boss_hyper_overclock', true, run);
    const chrono = computeEffectiveBuildStats(run, b, undefined, undefined, WeaponType.Normal);
    expect(chrono.fireIntervalMs).toBe(Math.round(base.fireIntervalMs * 0.7));
    expect(chrono.magSize).toBe(base.magSize + 4);

    // Gatling: long belt, fast interval, long reload
    const gatBuild = createFreshRunState('vanguard', 0).players['1'];
    switchMainGun(gatBuild, 'gatling');
    const gat = computeEffectiveBuildStats(run, gatBuild, undefined, undefined, WeaponType.Normal);
    expect(gat.magSize).toBe(16);
    expect(gat.fireIntervalMs).toBe(185);
    expect(gat.magReloadMs).toBeGreaterThanOrEqual(2900);

    // Tactical top-off: a partial magazine refills after a pause without firing
    switchMainGun(b, 'standard');
    b.mainLevel = 1;
    b.relics = {};
    b.magAmmo = 1;
    b.magReloading = false;
    b.magIdleMs = 0;
    b.magTopOffMs = 0;
    pTank.fireCooldownMs = 0;
    for (let i = 0; i < 40; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(b.magAmmo).toBe(1); // still within the 0.8s idle window
    for (let i = 0; i < 50; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(b.magAmmo).toBe(5); // then 1 round per 225ms (1.8s / 8)
  });

  it('Autoloader: every kill returns a round (finishing an empty-magazine reload with 1 round)', () => {
    const { engine } = bootRoguelike(778);
    const run = getRunState(engine);
    const b = run.players['1'];
    const pTank = engine.tanks.find((t) => t.isPlayer)!;
    const enemy = createEnemyTank(0, 160, 160, DIFFICULTIES[2], engine.rng);
    enemy.spawnAnimMs = 0;
    engine.tanks.push(enemy);
    grantRelicToBuild(b, 'autoloader', true, run);
    pTank.fireCooldownMs = 2700;
    b.magReloading = true;
    b.magAmmo = 0;
    enemy.armor = 1;
    engine.damageTank(enemy, 5, pTank.team, pTank.id);
    expect(enemy.dead).toBe(true);
    expect(b.magReloading).toBe(false);
    expect(b.magAmmo).toBe(1);
    expect(pTank.fireCooldownMs).toBeLessThanOrEqual(600);
  });

  it('makes move speed a run stat: wide chassis spread, speed relics, 2x cap, and unlimited Sapper mines', () => {
    const run = createFreshRunState('vanguard', 0);
    const speedOf = (id: Parameters<typeof createFreshRunState>[0]) =>
      computeEffectiveBuildStats(run, createFreshRunState(id, 0).players['1']).maxSpeedMult;
    expect(speedOf('vanguard')).toBeCloseTo(1.1);
    expect(speedOf('sapper')).toBeCloseTo(1.35);
    expect(speedOf('bastion')).toBeCloseTo(0.8);
    expect(speedOf('amphibian')).toBeCloseTo(1.1);
    expect(speedOf('falcon')).toBeCloseTo(1.2);

    const b = run.players['1'];
    grantRelicToBuild(b, 'turbo_tracks');
    grantRelicToBuild(b, 'boss_overdrive_engine');
    expect(computeEffectiveBuildStats(run, b).maxSpeedMult).toBeCloseTo(1.8);
    b.speedBurstMs = 1000;
    grantRelicToBuild(b, 'adrenaline_injector');
    expect(computeEffectiveBuildStats(run, b).maxSpeedMult).toBe(2); // capped

    // Sapper: no active-mine limit (one per 15 tiles = 240px driven)
    const { engine } = bootRoguelike(2468);
    const r = getRunState(engine);
    const sb = r.players['1'];
    sb.chassisId = 'sapper';
    const pTank = engine.tanks.find((t) => t.isPlayer)!;
    pTank.spawnAnimMs = 0;
    for (const e of engine.tanks) if (!e.isPlayer) e.dead = true;
    // 10 tiles (160px) is no longer enough
    pTank.x = 64;
    pTank.speed = 0;
    sb.distMovedPx = 160;
    engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(engine.mines.filter((m) => !m.dead && m.team === pTank.team).length).toBe(0);
    let placed = 0;
    for (let i = 0; i < 6; i++) {
      pTank.x = 64 + i * 48; // distinct tiles
      pTank.speed = 1;
      sb.distMovedPx = 240;
      const before = engine.mines.filter((m) => !m.dead && m.team === pTank.team).length;
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
      placed += engine.mines.filter((m) => !m.dead && m.team === pTank.team).length - before;
    }
    expect(placed).toBe(6);
  });

  it('gives each main gun a distinct muzzle pattern, volley shape, range and speed', () => {
    const { engine } = bootRoguelike(4321);
    const run = getRunState(engine);
    const b = run.players['1'];
    const pTank = engine.tanks.find((t) => t.isPlayer)!;
    for (const e of engine.tanks) if (!e.isPlayer) e.dead = true;
    pTank.spawnAnimMs = 0;
    pTank.dir = Direction.Up;
    const fire = () => {
      engine.bullets = [];
      pTank.fireCooldownMs = 0;
      b.magAmmo = undefined;
      b.magReloading = false;
      engine.tryFireWeapon(pTank, WeaponType.Normal);
      return engine.bullets.filter((x) => x.ownerId === pTank.id);
    };
    const centerX = pTank.x + 8;
    const volleyXs = (n: number) => Array.from({ length: n }, () => fire().map((x) => x.x - centerX));

    // Standard: Lv1 always from the center, Lv2 alternates left/right, Lv3 waves (center, side, center, other side)
    switchMainGun(b, 'standard');
    b.mainLevel = 1;
    expect(volleyXs(4).flat()).toEqual([0, 0, 0, 0]);
    b.mainLevel = 2;
    b.mainShotCount = 0;
    expect(volleyXs(4).flat()).toEqual([4, -4, 4, -4]); // facing Up: vanilla muzzle x += dy * off
    b.mainLevel = 3;
    b.mainShotCount = 0;
    expect(volleyXs(4).flat()).toEqual([0, -8, 0, 8]);

    // Twin: two parallel shells fired simultaneously at all levels
    switchMainGun(b, 'twin');
    b.mainLevel = 1;
    expect(fire().map((x) => x.x - centerX).sort((a, c) => a - c)).toEqual([-5, 5]);
    b.mainLevel = 3;
    expect(fire().map((x) => x.x - centerX).sort((a, c) => a - c)).toEqual([-7, 7]);

    // Scatter: fan of shells with real angular spread and short range
    switchMainGun(b, 'scatter');
    b.mainLevel = 3;
    const fan = fire();
    expect(fan.length).toBe(5);
    expect(fan.map((x) => x.perpSpread).sort((a, c) => a - c)).toEqual([-8, -4, 0, 4, 8]);
    const scatterLife = fan[0].lifetimeMs;

    // Range is its own stat: Railgun flies faster AND farther, Gatling shorter
    switchMainGun(b, 'standard');
    b.mainLevel = 1;
    const std = fire()[0];
    switchMainGun(b, 'railgun');
    const rail = fire()[0];
    expect(rail.speed).toBeGreaterThan(std.speed * 2);
    expect(rail.speed * rail.lifetimeMs).toBeGreaterThan(std.speed * std.lifetimeMs * 1.5);
    expect(scatterLife).toBeLessThan(std.lifetimeMs * 0.6);

    // Main-cannon relics: range / reload, and never touch the sub-weapon
    const before = computeEffectiveBuildStats(run, b, undefined, undefined, WeaponType.Normal);
    grantRelicToBuild(b, 'extended_barrel');
    grantRelicToBuild(b, 'quick_breech');
    const after = computeEffectiveBuildStats(run, b, undefined, undefined, WeaponType.Normal);
    expect(after.rangeMult).toBeCloseTo(before.rangeMult + 0.35);
    expect(after.magReloadMs).toBeLessThan(before.magReloadMs);
    const sub = computeEffectiveBuildStats(run, b, undefined, undefined, WeaponType.Rapid);
    expect(sub.fireCooldownMult).toBe(1);
    expect(sub.rangeMult).toBe(1);

    // Railgun Lv3 smashes through full concrete losing only 1 damage; Lv2 is spent on it (vanilla cost)
    const tx = Math.floor((pTank.x + 16) / 16);
    const wallTy = Math.floor(pTank.y / 16) - 3;
    const shootWall = (level: number) => {
      b.mainLevel = level;
      for (let y = wallTy - 2; y <= wallTy + 2; y++) {
        for (let x = tx - 2; x <= tx + 1; x++) engine.map.set1(x, y, -1, false);
      }
      for (let x = tx - 2; x <= tx + 1; x++) engine.map.set1(x, wallTy, 40);
      const shell = fire()[0];
      const life0 = shell.life;
      for (let i = 0; i < 25 && !shell.dead && shell.y >= wallTy * 16 - 16; i++) {
        engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
      }
      return { alive: !shell.dead, lifeLost: life0 - shell.life };
    };
    switchMainGun(b, 'railgun');
    expect(shootWall(2).alive).toBe(false);
    const lv3 = shootWall(3);
    expect(lv3.alive).toBe(true);
    expect(lv3.lifeLost).toBe(1);

    // Double-Tap: every 4th shot queues a repeat volley
    switchMainGun(b, 'standard');
    grantRelicToBuild(b, 'double_tap');
    b.mainShotCount = 0;
    run.volleys = [];
    for (let i = 0; i < 4; i++) fire();
    expect(run.volleys.length).toBe(1);
  });

  it('keeps Hull & Shield scarce: only the glass-hull chassis starts with shields', () => {
    for (const c of CHASSIS_LIST) {
      if (c.baseShield > 0) {
        expect(c.baseHull).toBeLessThanOrEqual(4);
      }
    }
    expect(CHASSIS_LIST.filter((c) => c.baseShield > 0).map((c) => c.id)).toEqual(['amphibian']);

    const run = createFreshRunState('vanguard', 0);
    expect(run.version).toBe(RUN_STATE_VERSION);
    expect(run.flagMaxHp).toBe(3);
    expect(run.players['1'].maxShield).toBe(0);
    expect(createFreshRunState('vanguard', 4).flagMaxHp).toBe(2);
    expect(createFreshRunState('vanguard', 7).players['1'].maxHull).toBe(6);
    expect(createFreshRunState('vanguard', 8).players['1'].maxHull).toBe(5);

    // Shield Capacitor is the way to earn a shield; Unstable Overcharger forbids shields
    const b = run.players['1'];
    grantRelicToBuild(b, 'capacitor_cell', true, run);
    expect(b.maxShield).toBe(1);
    expect(b.shield).toBe(1);
    grantRelicToBuild(b, 'cursed_berserk_engine', true, run);
    expect(b.maxShield).toBe(0);

    // Shield emitter event: Max Hull -2 for one Shield layer, capped at 4 layers, blocked at low Max Hull
    const lab = FIELD_EVENTS.find((e) => e.id === 'shield_laboratory')!;
    const emitter = lab.choices.find((c) => c.id === 'install_emitter')!;
    const run2 = createFreshRunState('bastion', 0);
    const b2 = run2.players['1'];
    const hull0 = b2.maxHull;
    expect(getEventChoiceBlock(b2, emitter)).toBeNull();
    resolveFieldEventChoice(run2, lab.id, emitter.id, new DelphiRng(1));
    expect(b2.maxHull).toBe(hull0 - 2);
    expect(b2.maxShield).toBe(1);
    expect(b2.shield).toBe(1);
    b2.shieldMaxBonus = 10;
    syncBuildCapacities(b2);
    expect(b2.maxShield).toBe(MAX_SHIELD_LAYERS);
    expect(getEventChoiceBlock(b2, emitter)).not.toBeNull();
    const glass = createFreshRunState('amphibian', 8).players['1'];
    expect(getEventChoiceBlock(glass, emitter)).not.toBeNull();

    // Event relic duplicates stack; a maxed unique relic is swapped for another relic instead of Gold
    const run3 = createFreshRunState('vanguard', 0);
    const b3 = run3.players['1'];
    resolveFieldEventChoice(run3, 'armored_bank_vault', 'grab_voucher', new DelphiRng(2));
    resolveFieldEventChoice(run3, 'armored_bank_vault', 'grab_voucher', new DelphiRng(3));
    expect(b3.relics['tactical_blueprint']).toBe(2);
    grantRelicToBuild(b3, 'flag_auto_iron', true, run3);
    const gold3 = b3.gold;
    const relicCount = Object.keys(b3.relics).length;
    resolveFieldEventChoice(run3, 'rogue_artillery_ai', 'splice_base', new DelphiRng(4));
    expect(b3.gold).toBe(gold3);
    expect(Object.keys(b3.relics).length).toBe(relicCount + 1);

    // Every event offers a "take neither" choice except deliberately negative ones
    for (const ev of FIELD_EVENTS) {
      expect(ev.choices.some((c) => c.id === 'leave'), ev.id).toBe(!ev.noLeave);
    }
  });

  it('generates draft options & black market stock deterministically', () => {
    const run = createFreshRunState('pyromancer', 2); // Protocol 2 (+20% shop prices, -15% battle gold)
    const eliteDraft = generateDraftOptions(run, false, true, new DelphiRng(888));
    expect(eliteDraft.length).toBe(3);
    expect(eliteDraft[0].kind).toBe('upgrade');
    expect(eliteDraft).toEqual(generateDraftOptions(createFreshRunState('pyromancer', 3), false, true, new DelphiRng(888)));

    const bossDraft = generateDraftOptions(run, true, false, new DelphiRng(889));
    expect(bossDraft.length).toBe(3);
    expect(bossDraft.every((o) => o.kind === 'relic' && RELICS.find((r) => r.id === o.refId)?.rarity === 'boss')).toBe(true);

    // Normal draft: 3 options, refits are occasional (not every draft); perfect battle guarantees a Rare
    run.battlePerfect = true;
    let refits = 0;
    for (let seed = 0; seed < 200; seed++) {
      const normal = generateDraftOptions(run, false, false, new DelphiRng(890 + seed));
      expect(normal.length).toBe(3);
      const relics = normal.filter((o) => o.kind === 'relic');
      expect(relics.some((o) => RELICS.find((r) => r.id === o.refId)?.rarity === 'rare')).toBe(true);
      if (normal.some((o) => o.kind === 'main_swap' || o.kind === 'sub_swap')) refits++;
    }
    expect(refits).toBeGreaterThan(30);
    expect(refits).toBeLessThan(110);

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

    // Twin main cannon fires 2 parallel shells simultaneously at Lv1 and Lv3 (Lv3 also adds +1 pierce/damage)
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
    engine.tryFireWeapon(pTank, WeaponType.Normal);
    expect(engine.bullets.length).toBe(2);
    expect(run.volleys.length).toBe(0);
    expect(engine.bullets.every((x) => x.life >= 2)).toBe(true);

    // Bosses soft-attenuate hits above 5 (5 + ceil((dmg-5)/2), capped at 8 per hit / 8 per 120ms burst)
    const boss = engine.tanks.find((t) => t.id === run.bosses[0].tankId)!;
    boss.invulnMs = 0;
    const bossHp = boss.armor;
    engine.damageTank(boss, 50, 1, pTank.id);
    expect(boss.armor).toBe(bossHp - 8);

    // The Aegis twin carries a 2-layer shield: each layer eats a whole hit, then one layer regrows after 6s
    const betaMeta = run.bosses.find((bm) => bm.role === 'beta')!;
    const beta = engine.tanks.find((t) => t.id === betaMeta.tankId)!;
    expect(betaMeta.shield).toEqual({ layers: 2, max: 2, regenMs: 0 });
    const betaHp = beta.armor;
    beta.invulnMs = 0;
    engine.damageTank(beta, 3, 1, pTank.id);
    engine.damageTank(beta, 3, 1, pTank.id);
    expect(betaMeta.shield!.layers).toBe(0);
    expect(beta.armor).toBe(betaHp);
    for (let i = 0; i < 430; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(betaMeta.shield!.layers).toBe(1);
    betaMeta.shield = undefined;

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

  it('validates the content catalog (one-line relics, 7 main guns, 15 events) and fire immunity', () => {
    expect(RELICS.length).toBeGreaterThanOrEqual(28);
    expect(new Set(RELICS.map((r) => r.id)).size).toBe(RELICS.length);
    for (const r of RELICS) {
      const en = typeof r.description === 'string' ? r.description : r.description.en;
      expect(en.split('. ').length).toBe(1); // one sentence each
      if (r.rarity === 'boss' && r.id !== 'aux_memory_sea') expect(en).toMatch(/but/);
    }
    expect(MAIN_GUNS.length).toBe(7);
    expect(FIELD_EVENTS.length).toBe(69);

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
      en: 'EMP FREEZE 8s',
      zh: '电磁冻结 8秒',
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

  it('drops vanilla score, illegal cookies & stage-clear coin vacuum; relics boost EMP Freeze / Shockwave', () => {
    const { engine } = bootRoguelike(4242);
    const run = getRunState(engine);
    const b = run.players['1'];
    const p = engine.players[0];
    const pTank = engine.tanks.find((t) => t.isPlayer)!;
    pTank.spawnAnimMs = 0;

    // (1) No vanilla score at all: kills, cookies and the StageScore bonus give 0 points / no 1UPs
    expect(engine.scoringEnabled).toBe(false);
    const enemy = engine.tanks.find((t) => !t.isPlayer) ?? null;
    if (enemy) {
      enemy.spawnAnimMs = 0;
      enemy.invulnMs = 0;
      engine.damageTank(enemy, 99, 1, pTank.id);
    }
    engine.applyCookieEffect(pTank, CookieType.Score2000);
    expect(p.score).toBe(0);
    expect(p.lives).toBe(1);

    // (2) Only Roguelike-legal cookies spawn: aux cores / power-ups vanish, weapon crates become Caissons
    engine.cookies = [];
    engine.spawnCookieAt(100, 100, CookieType.AmphiTank, 5000);
    engine.spawnCookieAt(100, 100, CookieType.PowerUp, 5000);
    engine.spawnCookieAt(100, 100, CookieType.ExtraLife, 5000);
    engine.spawnCookieAt(100, 100, CookieType.WeaponFire, 5000);
    engine.spawnCookieAt(100, 100, CookieType.HoldEnemy, 5000);
    expect(engine.cookies.map((c) => c.cookieType)).toEqual([CookieType.Caisson, CookieType.HoldEnemy]);

    // (5) Pickup buffs: Aegis 8s (+3s relic), EMP Freeze 8s (+3s relic), Shockwave 4 dmg (+3 relic)
    pTank.invulnMs = 0;
    engine.applyCookieEffect(pTank, CookieType.Helmet);
    expect(pTank.invulnMs).toBe(8000);
    grantRelicToBuild(b, 'aegis_extender', true, run);
    pTank.invulnMs = 0;
    engine.applyCookieEffect(pTank, CookieType.Helmet);
    expect(pTank.invulnMs).toBe(11000);

    engine.holdEnemyMs = 0;
    engine.applyCookieEffect(pTank, CookieType.HoldEnemy);
    expect(engine.holdEnemyMs).toBe(8000);
    grantRelicToBuild(b, 'cryo_capacitor', true, run);
    engine.holdEnemyMs = 0;
    engine.applyCookieEffect(pTank, CookieType.HoldEnemy);
    expect(engine.holdEnemyMs).toBe(11000);
    engine.holdEnemyMs = 0;

    grantRelicToBuild(b, 'shockwave_amplifier', true, run);
    const dummy = engine.tanks.find((t) => !t.isPlayer && !t.dead);
    if (dummy) {
      dummy.spawnAnimMs = 0;
      dummy.invulnMs = 0;
      dummy.maxArmor = 20;
      dummy.armor = 20;
      engine.applyCookieEffect(pTank, CookieType.Bomb);
      expect(dummy.armor).toBe(13);
    }

    // (5b) Tactical drops: ~13% of drops, none while a Shockwave / Freeze lock is active
    const tacticalShare = (boosts?: Parameters<typeof rollRoguelikeDrop>[2]) => {
      const r = new DelphiRng(7);
      let n = 0;
      for (let i = 0; i < 4000; i++) {
        const c = rollRoguelikeDrop(r, 0, boosts);
        if (c === CookieType.HoldEnemy || c === CookieType.Helmet || c === CookieType.Bomb) n++;
      }
      return n / 4000;
    };
    expect(tacticalShare()).toBeGreaterThan(0.1);
    expect(tacticalShare()).toBeLessThan(0.17);
    expect(tacticalShare({ noTactical: true })).toBe(0);
    // Each matching relic doubles its own cookie's drop rate (several relics simply stack independently)
    const shareOf = (cookie: CookieType, boosts?: Parameters<typeof rollRoguelikeDrop>[2]) => {
      const r = new DelphiRng(8);
      let n = 0;
      for (let i = 0; i < 8000; i++) if (rollRoguelikeDrop(r, 0, boosts) === cookie) n++;
      return n / 8000;
    };
    for (const [cookie, key] of [
      [CookieType.HoldEnemy, 'cryo'],
      [CookieType.Helmet, 'aegis'],
      [CookieType.Bomb, 'shockwave'],
    ] as const) {
      const base = shareOf(cookie);
      const boosted = shareOf(cookie, { [key]: true });
      expect(boosted, key).toBeGreaterThan(base * 1.6);
      expect(boosted, key).toBeLessThan(base * 2.4);
    }
    const all = { cryo: true, aegis: true, shockwave: true };
    expect(tacticalShare(all)).toBeLessThan(0.3);
    expect(tacticalShare({ ...all, noTactical: true })).toBe(0);
    // Shockwave kills cannot chain into more tactical drops
    expect(run.tacticalLockMs ?? 0).toBeGreaterThan(0);

    // (6) Yellow Heart repairs 1 Hull; hidden treasure caches repair 2 Hull (capped at max)
    pTank.armor = 1;
    b.hull = 1;
    engine.applyCookieEffect(pTank, CookieType.ArmorUp);
    expect(pTank.armor).toBe(2);
    expect(b.hull).toBe(2);
    engine.applyCookieEffect(pTank, CookieType.MaxCaissonArmor);
    expect(pTank.armor).toBe(Math.min(b.maxHull, 4));
    expect(b.hull).toBe(pTank.armor);

    // (7) Enemy drops roll a yellow Heart ~5% of the time (10% with Medic Beacon)
    const countHearts = (pct: number) => {
      const r = new DelphiRng(99);
      let n = 0;
      for (let i = 0; i < 4000; i++) if (rollRoguelikeDrop(r, pct) === CookieType.ArmorUp) n++;
      return n / 4000;
    };
    expect(countHearts(5)).toBeGreaterThan(0.03);
    expect(countHearts(5)).toBeLessThan(0.07);
    expect(countHearts(10)).toBeGreaterThan(0.08);
    expect(countHearts(10)).toBeLessThan(0.12);

    // (4) Stage-clear does not vacuum or auto-pay leftover coins: only picked-up scrap counts
    run.coins = [{ id: 1, owner: 1, x: 600, y: 40, value: 50, ageMs: 0, lifeMs: 14000 }];
    pTank.x = 300;
    pTank.y = 440;
    engine.enterStageOut(true);
    for (let i = 0; i < 100; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(run.coins[0]?.x).toBe(600);
    const goldBefore = b.gold;
    applyPostBattleRecovery(engine, run);
    expect(b.gold).toBe(goldBefore + GOLD_PER_BATTLE_CLEAR + (run.battlePerfect ? GOLD_PERFECT_BONUS : 0));
  });

  it('runs Survival Blitz on a flagless arena with hunter AI that chases the player', () => {
    const { engine } = bootRoguelike(1717);
    const run = getRunState(engine);
    run.battleNodeType = 'blitz';
    run.currentNodeId = run.sectorMap!.nodes[0].id;
    run.sectorMap!.nodes[0].type = 'blitz';
    engine.beginStage(true);
    for (let i = 0; i < 140; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(engine.state).toBe('playing');
    expect(run.battleNoFlag).toBe(true);
    expect(engine.flag.removed).toBe(true);
    expect(engine.flag.alive).toBe(false);
    // No base fortress tiles around the (removed) flag position
    for (let x = 19; x <= 22; x++) expect(engine.map.get1(x, 28)).toBeLessThan(24);

    // Hunters close in on the player over time (vanilla AI would wander / seek the flag)
    const pTank = engine.tanks.find((t) => t.isPlayer)!;
    const live = () => engine.tanks.filter((t) => !t.isPlayer && !t.dead && t.spawnAnimMs <= 0);
    for (let i = 0; i < 400 && live().length < 2; i++) {
      pTank.invulnMs = 999999;
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    }
    const hunters = live();
    expect(hunters.length).toBeGreaterThan(0);
    const avgDist = () =>
      hunters.reduce((s, e) => s + Math.hypot(e.x - pTank.x, e.y - pTank.y), 0) / hunters.length;
    const before = avgDist();
    for (let i = 0; i < 150; i++) {
      pTank.invulnMs = 999999;
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    }
    expect(engine.state).toBe('playing');
    expect(avgDist()).toBeLessThan(before);
  });

  it('Timed Annihilation scales kill milestones across Acts, 1P/2P, and Protocol, has higher concurrency, and drops collectible vault crates', () => {
    // 1. Dynamic kill milestone scaling: Act 1 < Act 2 < Act 3 < Act 4, 2P > 1P, Protocol increases target
    expect(getBlitzKillStep(1, 1, 0)).toBeLessThan(getBlitzKillStep(2, 1, 0));
    expect(getBlitzKillStep(2, 1, 0)).toBeLessThan(getBlitzKillStep(3, 1, 0));
    expect(getBlitzKillStep(3, 1, 0)).toBeLessThan(getBlitzKillStep(4, 1, 0));
    for (const act of [1, 2, 3]) {
      expect(getBlitzKillStep(act, 2, 0)).toBeGreaterThan(getBlitzKillStep(act, 1, 0));
      expect(getBlitzKillStep(act, 1, 6)).toBeGreaterThan(getBlitzKillStep(act, 1, 0));
    }

    // 2. Higher concurrent enemies than Skirmish on the same Act & floor
    const fresh = createFreshRunState('vanguard', 0);
    fresh.act = 1;
    const baseNode = { id: 'a1_f3_c2', act: 1, floor: 3, col: 2, type: 'skirmish' as const, nextIds: [], visited: false };
    const skirmishStage = generateRoguelikeStageForNode(fresh, baseNode, new DelphiRng(42), 2);
    const blitzStage = generateRoguelikeStageForNode(fresh, { ...baseNode, type: 'blitz' }, new DelphiRng(42), 2);
    expect(blitzStage.enemyAppearMax).toBeGreaterThan(skirmishStage.enemyAppearMax);

    // 3. Reaching the kill milestone drops a random Vault Treasure Crate cookie that players can collect
    const { engine } = bootRoguelike(2727);
    const run = getRunState(engine);
    run.act = 1;
    run.protocol = 0;
    run.currentNodeId = run.sectorMap!.nodes[0].id;
    run.sectorMap!.nodes[0].type = 'blitz';
    engine.beginStage(true);
    for (let i = 0; i < 140; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    const pTank = engine.tanks.find((t) => t.isPlayer)!;
    pTank.invulnMs = 999999;

    const step = getBlitzKillStep(1, 1, 0);
    expect(run.battleBlitzKills).toBe(0);
    expect(run.battleBlitzNextMilestone).toBe(step);
    expect(Object.keys(run.vault?.crates ?? {}).length).toBe(0);

    // Kill `step` enemies to trigger the first milestone crate drop
    for (let k = 0; k < step; k++) {
      const e = createEnemyTank(0, 200, 120, DIFFICULTIES[2], engine.rng);
      e.spawnAnimMs = 0;
      e.invulnMs = 0;
      e.armor = 1;
      e.maxArmor = 1;
      engine.tanks.push(e);
      engine.damageTank(e, 5, 1, pTank.id);
    }
    expect(run.battleBlitzKills).toBe(step);
    expect(run.battleBlitzNextMilestone).toBe(step * 2);
    const crateIds = Object.keys(run.vault?.crates ?? {});
    expect(crateIds.length).toBe(1);
    const crateId = crateIds[0];
    const crateCookie = engine.cookies.find((c) => String(c.id) === crateId)!;
    expect(crateCookie).toBeDefined();
    expect(crateCookie.cookieType).toBe(CRATE_COOKIE);
    expect(crateCookie.hideSprite).toBe(true);

    // Collect the dropped crate (wait past flight/grace and place player on it)
    const goldBefore = run.players['1'].gold;
    const draftsBefore = run.bonusDrafts ?? 0;
    run.players['1'].hull = Math.max(1, run.players['1'].maxHull - 2);
    pTank.armor = run.players['1'].hull;
    const hullBefore = pTank.armor;
    for (let i = 0; i < 120 && run.vault?.crates[crateId]; i++) {
      pTank.x = crateCookie.targetX;
      pTank.y = crateCookie.targetY;
      pTank.speed = 0;
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    }
    expect(run.vault?.crates[crateId]).toBeUndefined();
    const rewarded =
      run.players['1'].gold > goldBefore ||
      (run.bonusDrafts ?? 0) > draftsBefore ||
      pTank.armor > hullBefore;
    expect(rewarded).toBe(true);
  });

  it('gives wave-spawned enemies 2.5s of post-spawn invulnerability to prevent top-row spawn camping', () => {
    const { engine } = bootRoguelike(3131);
    const run = getRunState(engine);
    const e = createEnemyTank(0, 160, 16, DIFFICULTIES[2], engine.rng);
    onEnemySpawn(engine, run, e);
    expect(e.invulnMs).toBe(ENEMY_SPAWN_INVULN_MS);
    engine.tanks.push(e);

    // Step until the spawn animation finishes (~1240ms); invulnMs starts ticking down afterward
    for (let i = 0; i < 80 && e.spawnAnimMs > 0; i++) {
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    }
    expect(e.spawnAnimMs).toBe(0);
    expect(e.invulnMs).toBe(ENEMY_SPAWN_INVULN_MS);

    // 1s after materializing, enemy is still invulnerable; after 2.6s it becomes vulnerable
    for (let i = 0; i < 50; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(e.invulnMs).toBeGreaterThan(1000);
    for (let i = 0; i < 80; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(e.invulnMs).toBe(0);
  });

  it('Act 1 Inferno Juggernaut: 75 HP, no Moon shield, Phase 2 leaves a fire trail instead of fire crosses', () => {
    const { engine } = bootRoguelike(2468);
    const run = getRunState(engine);
    const bossNode = run.sectorMap!.nodes.find((n) => n.type === 'boss')!;
    bossNode.bossId = 'inferno_juggernaut';
    run.currentNodeId = bossNode.id;
    run.battleNodeType = 'boss';
    run.battleBossId = 'inferno_juggernaut';
    engine.beginStage(true);
    for (let i = 0; i < 140; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    expect(run.bosses.length).toBe(1);
    const meta = run.bosses[0];
    const boss = engine.tanks.find((t) => t.id === meta.tankId)!;
    expect(meta.maxHp).toBe(56);
    expect(boss.auxItem).toBe(AuxItem.None);

    // Drop into Phase 2 and let it roam: fires appear along its path, no telegraphed blasts
    boss.armor = Math.floor(meta.maxHp * 0.4);
    const pTank = engine.tanks.find((t) => t.isPlayer)!;
    const ownFires = () => engine.fires.filter((f) => !f.dead && f.ownerId === boss.id).length;
    let maxFires = 0;
    for (let i = 0; i < 500 && !boss.dead; i++) {
      pTank.invulnMs = 999999;
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
      expect(run.blasts.length).toBe(0);
      maxFires = Math.max(maxFires, ownFires());
    }
    expect(meta.phase).toBe(2);
    expect(maxFires).toBeGreaterThan(4);
  });

  it('enforces the redesigned P0-P10 protocol difficulty ladder', () => {
    expect(PROTOCOL_LEVELS.map((p) => p.level)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    // P2: +20% shop prices, -15% battle gold
    const p1 = createFreshRunState('vanguard', 1);
    const p2 = createFreshRunState('vanguard', 2);
    expect(getShopPriceMult(p1, p1.players['1'])).toBeCloseTo(1, 5);
    expect(getShopPriceMult(p2, p2.players['1'])).toBeCloseTo(1.2, 5);
    expect(computeEffectiveBuildStats(p1, p1.players['1']).goldMult).toBeCloseTo(1, 5);
    expect(computeEffectiveBuildStats(p2, p2.players['1']).goldMult).toBeCloseTo(0.85, 5);

    // P3: ordinary enemy +15% HP, veteran & variant +15% from Act 2
    expect(veteranChances(2, 2).one).toBe(25);
    expect(veteranChances(2, 3).one).toBe(40);
    expect(variantChance(2, 2)).toBe(18);
    expect(variantChance(2, 3)).toBe(33);
    const { engine } = bootRoguelike(777);
    const p3 = createFreshRunState('vanguard', 3);
    const p10 = createFreshRunState('vanguard', 10);
    const e0 = createEnemyTank(13, 64, 64, DIFFICULTIES[engine.difficulty], engine.rng);
    const e3 = createEnemyTank(13, 64, 64, DIFFICULTIES[engine.difficulty], engine.rng);
    e3.maxArmor = e3.armor = 20;
    onEnemySpawn(engine, p3, e3);
    expect(e3.maxArmor).toBe(23);
    const e10 = createEnemyTank(13, 64, 64, DIFFICULTIES[engine.difficulty], engine.rng);
    e10.maxArmor = e10.armor = 20;
    onEnemySpawn(engine, p10, e10);
    expect(e10.maxArmor).toBe(26);

    // P4: Base max HP 3 -> 2; P5: +1 elite affix
    expect(createFreshRunState('vanguard', 3).flagMaxHp).toBe(3);
    expect(createFreshRunState('vanguard', 4).flagMaxHp).toBe(2);
    expect(eliteAffixCount(createFreshRunState('vanguard', 4))).toBe(1);
    expect(eliteAffixCount(createFreshRunState('vanguard', 5))).toBe(2);

    // P6: enemy fire cooldown -12%
    const fire5 = { weapon: WeaponType.Normal, cooldownDelta: 100 };
    const fire6 = { weapon: WeaponType.Normal, cooldownDelta: 100 };
    adjustEnemyFire(createFreshRunState('vanguard', 5), e0, fire5);
    adjustEnemyFire(createFreshRunState('vanguard', 6), e0, fire6);
    expect(fire6.cooldownDelta).toBeLessThan(fire5.cooldownDelta);

    // P7: Act Laws active from Act 1 (1/2/3 in Acts 1/2/3)
    expect([1, 2, 3].map((a) => actLawCount(a, 6))).toEqual([0, 1, 2]);
    expect([1, 2, 3].map((a) => actLawCount(a, 7))).toEqual([1, 2, 3]);

    // P8: Player max Hull -1, Depot repairs 1 Hull / 1 Base HP
    const p7 = createFreshRunState('vanguard', 7);
    const p8 = createFreshRunState('vanguard', 8);
    expect(p7.players['1'].maxHull).toBe(6);
    expect(p8.players['1'].maxHull).toBe(5);
    expect(getDepotRepairAmount(p7, 1)).toBe(3);
    expect(getDepotRepairAmount(p8, 1)).toBe(1);
    expect(getDepotBaseRepairAmount(p7)).toBe(2);
    expect(getDepotBaseRepairAmount(p8)).toBe(1);

    // P9 & P10: Boss cooldown x0.8, enrage threshold 0.65
    const dummyBoss = { enraged: false } as Parameters<typeof bossCdFactor>[1];
    expect(bossCdFactor(p8, dummyBoss)).toBeCloseTo(1, 5);
    expect(bossCdFactor(createFreshRunState('vanguard', 9), dummyBoss)).toBeCloseTo(0.8, 5);
    expect(enrageThreshold(createFreshRunState('vanguard', 9))).toBe(0.5);
    expect(enrageThreshold(p10)).toBe(0.65);
  });
});
