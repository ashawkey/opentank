import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuxItem, CookieType, DIFFICULTIES, Direction, FIXED_TICK_MS, MAP_COLS, MAP_ROWS, WeaponType } from '../../data/constants';
import { BattleManager, ROGUELIKE_BATTLE_ID } from '../../data/battleManager';
import { createEnemyTank, resetEntityIdCounter, TankEntity } from '../../engine/entities';
import { GameEngine } from '../../engine/gameEngine';
import { isIce } from '../../engine/tileMap';
import { DelphiRng } from '../../engine/rng';
import { emptyInput } from '../../input/inputManager';
import { ModHost } from '../modHost';
import { ironProtocolMod, ironProtocolTestOptions } from '../builtin/roguelike';
import { ACT_LAWS, actLawCount, drawActLaws } from '../builtin/roguelike/content/actLaws';
import { RELICS } from '../builtin/roguelike/content/relics';
import { SUB_ARC, SUB_FROST, SUB_LASER, SUB_MORTAR, SUB_WEAPONS, FROST_SLOW_MS, FROST_SLOW_PCT } from '../builtin/roguelike/content/weapons';
import { generateSectorMap } from '../builtin/roguelike/core/runDirector';
import { computeEffectiveBuildStats } from '../builtin/roguelike/core/statPipeline';
import { getEligibleRelics, getShopPriceMult } from '../builtin/roguelike/systems/lootSystem';
import { RL_GLYPH } from '../builtin/roguelike/render/iconAtlas';
import { createFreshRunState, getRunState, grantRelicToBuild, MAX_SHIELD_LAYERS, maxAmmoFor, switchSubWeapon } from '../builtin/roguelike/state';
import { promoteTankToElite, SHIELD_REGEN_DELAY_MS, SHIELD_REGEN_STACK_MS } from '../builtin/roguelike/systems/combatSystem';
import { actAiPeriodMult, applyBattleStartLaws, eliteAffixCount, FIELD_LOGISTICS_REGEN_MS, onEnemySpawn, PHASE_CD_MS } from '../builtin/roguelike/systems/foeSystem';
import { fireLaserBeam, queueLaser } from '../builtin/roguelike/systems/laserSystem';
import { MIRROR_ACE } from '../builtin/roguelike/content/bosses/act3';
import { generateRoguelikeStageForNode } from '../builtin/roguelike/systems/stageSystem';
import { ensureFoe, getFoe } from '../builtin/roguelike/systems/specialWeapons';
import type { RunState } from '../builtin/roguelike/types';

function boot(seed: number) {
  const engine = new GameEngine([], {}, seed);
  engine.setBattle(new BattleManager().getBattle(ROGUELIKE_BATTLE_ID)!);
  new ModHost(engine).register(ironProtocolMod, { defaultEnabled: true });
  engine.startNewGame(false);
  for (let i = 0; i < 140; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
  const run = getRunState(engine);
  const b = run.players['1'];
  const pTank = engine.tanks.find((t) => t.isPlayer)!;
  pTank.spawnAnimMs = 0;
  pTank.invulnMs = 0;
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
  // A frozen far-away enemy keeps the battle running
  const anchor = spawnEnemy(600, 40, 999);
  return { engine, run, b, pTank, spawnEnemy, anchor };
}

const step = (engine: GameEngine, n: number) => {
  for (let i = 0; i < n; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
};

describe('Iron Protocol balance v2: Act ladder, enemy escalation, telegraphs, new sub-weapons', () => {
  beforeAll(() => {
    ironProtocolTestOptions.quickStart = true;
  });
  afterAll(() => {
    ironProtocolTestOptions.quickStart = false;
  });

  it('depth and enemy quality rise monotonically from Act to Act', () => {
    const sample = (act: number, floor: number) => {
      let n = 0;
      let appear = 0;
      for (let seed = 0; seed < 20; seed++) {
        const run = createFreshRunState('vanguard', 0);
        run.act = act;
        const node = { id: 'n', act, floor, col: 2, type: 'skirmish' as const, nextIds: [], visited: false };
        const stage = generateRoguelikeStageForNode(run, node, new DelphiRng(seed * 31 + floor), 2);
        n += stage.enemyCounts.reduce((a, c) => a + c, 0);
        appear += stage.enemyAppearMax;
      }
      return { n: n / 20, appear: appear / 20 };
    };
    // No saw-tooth: a new Act's first floor fields at least as many tanks at once as the last Act's late floors,
    // and every Act opens bigger than the previous one
    expect(sample(2, 0).appear).toBeGreaterThanOrEqual(sample(1, 8).appear);
    expect(sample(3, 0).appear).toBeGreaterThanOrEqual(sample(2, 8).appear);
    expect(sample(2, 0).n).toBeGreaterThan(sample(1, 0).n);
    expect(sample(3, 0).n).toBeGreaterThan(sample(2, 0).n);
    // Act 1 early floors have no heavy tier-3 hulls
    for (let seed = 0; seed < 10; seed++) {
      const run = createFreshRunState('vanguard', 0);
      const node = { id: 'n', act: 1, floor: 2, col: 2, type: 'skirmish' as const, nextIds: [], visited: false };
      const stage = generateRoguelikeStageForNode(run, node, new DelphiRng(seed), 2);
      for (const id of [7, 11, 13, 14, 15, 18, 19, 23]) expect(stage.enemyCounts[id]).toBe(0);
    }
    // AI gets sharper, elites get more affixes
    expect(actAiPeriodMult(1)).toBe(1);
    expect(actAiPeriodMult(2)).toBeLessThan(1);
    expect(actAiPeriodMult(3)).toBeLessThan(actAiPeriodMult(2));
    const r = createFreshRunState('vanguard', 0);
    expect([1, 2, 3].map((a) => eliteAffixCount({ ...r, act: a } as RunState))).toEqual([1, 2, 3]);
  });

  it('Act Laws: none in Act 1, one in Act 2, Act 3 keeps it and adds one', () => {
    expect(actLawCount(1, 0)).toBe(0);
    expect(actLawCount(2, 0)).toBe(1);
    expect(actLawCount(3, 0)).toBe(2);
    expect(actLawCount(2, 7)).toBe(2);
    const run = createFreshRunState('vanguard', 0);
    const rng = new DelphiRng(5);
    run.act = 2;
    drawActLaws(run, rng);
    expect(run.actLaws?.length).toBe(1);
    const act2 = run.actLaws![0];
    run.act = 3;
    drawActLaws(run, rng);
    expect(run.actLaws).toHaveLength(2);
    expect(run.actLaws![0]).toBe(act2);
    expect(new Set(run.actLaws).size).toBe(2);
    expect(ACT_LAWS.length).toBe(12);
    expect(new Set(ACT_LAWS.map((l) => l.id)).size).toBe(12);
  });

  it('veterans and weapon variants only appear from Act 2; Act 1 enemies are plain', () => {
    const { engine, run } = boot(301);
    const roll = (act: number) => {
      run.act = act;
      run.foes = {};
      let vets = 0;
      let variants = 0;
      for (let i = 0; i < 300; i++) {
        const t = createEnemyTank(i % 24, 100, 100, DIFFICULTIES[2], engine.rng);
        t.id = 50000 + i;
        onEnemySpawn(engine, run, t);
        const f = getFoe(run, t.id);
        if (f?.traits.length) vets++;
        if (f?.variant) variants++;
      }
      return { vets, variants };
    };
    expect(roll(1)).toEqual({ vets: 0, variants: 0 });
    const a2 = roll(2);
    const a3 = roll(3);
    expect(a2.vets).toBeGreaterThan(40);
    expect(a3.vets).toBeGreaterThan(a2.vets);
    expect(a2.variants).toBeGreaterThan(20);
    // Medics and arc tanks are Act 3 only; snipers now unlock in Act 2
    run.act = 2;
    run.foes = {};
    for (let i = 0; i < 200; i++) {
      const t = createEnemyTank(0, 100, 100, DIFFICULTIES[2], engine.rng);
      t.id = 60000 + i;
      onEnemySpawn(engine, run, t);
    }
    expect(Object.values(run.foes).some((f) => f.traits.includes('sniper'))).toBe(true);
    for (const f of Object.values(run.foes)) {
      expect(f.traits.includes('medic')).toBe(false);
      expect(f.variant).not.toBe('arc');
    }
  });

  it('every unblockable enemy attack is telegraphed before it lands (mortar, arc, sniper)', () => {
    const { engine, run, pTank, spawnEnemy } = boot(302);
    run.act = 3;
    // Mortar tank: a red warning zone at the player, then damage, and it flies over walls
    const mortar = spawnEnemy(pTank.x, pTank.y - 8 * 16, 20);
    ensureFoe(run, mortar.id).variant = 'mortar';
    ensureFoe(run, mortar.id).abilityCdMs = 0;
    mortar.fireCooldownMs = 1e6;
    const hull = pTank.armor;
    step(engine, 2);
    expect(run.dangers?.some((d) => d.kind === 'mortar')).toBe(true);
    expect(pTank.armor).toBe(hull); // not yet
    const warn = run.dangers!.find((d) => d.kind === 'mortar')!;
    expect(warn.maxTimerMs).toBeGreaterThanOrEqual(800);
    for (let i = 0; i < 80 && pTank.armor === hull; i++) {
      pTank.invulnMs = 0;
      step(engine, 1);
    }
    expect(pTank.armor).toBeLessThan(hull);
    mortar.dead = true;

    // Arc tank: warns with a red range ring before discharging
    run.dangers = [];
    const arc = spawnEnemy(pTank.x + 48, pTank.y, 20);
    ensureFoe(run, arc.id).variant = 'arc';
    ensureFoe(run, arc.id).abilityCdMs = 0;
    arc.fireCooldownMs = 1e6;
    step(engine, 2);
    expect(run.dangers?.some((d) => d.kind === 'arc' && d.timerMs > 300)).toBe(true);
    arc.dead = true;

    // Sniper veteran: laser telegraph, then an instant wall-piercing hitscan laser beam
    run.dangers = [];
    const sniper = spawnEnemy(pTank.x, pTank.y - 12 * 16, 20);
    ensureFoe(run, sniper.id).traits = ['sniper'];
    ensureFoe(run, sniper.id).abilityCdMs = 0;
    sniper.fireCooldownMs = 1e6;
    const hpBeforeBeam = pTank.armor;
    pTank.invulnMs = 0;
    step(engine, 2);
    const laser = run.lasers.find((l) => l.ownerId === sniper.id);
    expect(laser).toBeDefined();
    expect(laser!.maxTimerMs).toBeGreaterThanOrEqual(800);
    expect(laser!.pierceWalls).toBe(true);
    for (let i = 0; i < 60 && run.lasers.length > 0; i++) {
      pTank.invulnMs = 0;
      step(engine, 1);
    }
    expect(run.beamFx && run.beamFx.length > 0).toBe(true);
    expect(pTank.armor).toBeLessThan(hpBeforeBeam);
  });

  it('heavy shells survive one interception; reactive armor eats the first hit; armored elites need 2 light hits', () => {
    const { engine, run, pTank, spawnEnemy } = boot(303);
    run.act = 2;
    // Clear column between the heavy tank and the player
    for (let y = 1; y <= 30; y++) for (let x = 1; x <= 40; x++) engine.map.set1(x, y, -1, false);
    const heavy = spawnEnemy(pTank.x, pTank.y - 10 * 16, 20);
    ensureFoe(run, heavy.id).traits = ['heavy'];
    heavy.dir = Direction.Down;
    heavy.fireCooldownMs = 0;
    engine.tryFireWeapon(heavy, WeaponType.Normal);
    const shell = engine.bullets.find((x) => x.ownerId === heavy.id)!;
    expect(shell.guard).toBe(1);
    // A player shell meets it head-on: the player shell dies, the heavy shell flies on
    const mine = engine.spawnBullet({ weapon: WeaponType.Normal, dir: Direction.Up, team: 1, ownerId: pTank.id, x: shell.x, y: shell.y + 6, life: 1 });
    step(engine, 1);
    expect(mine.dead).toBe(true);
    expect(shell.dead).toBe(false);
    expect(shell.guard).toBe(0);

    const era = spawnEnemy(200, 200, 5);
    ensureFoe(run, era.id).traits = ['reactive'];
    ensureFoe(run, era.id).reactiveReady = true;
    engine.damageTank(era, 1, 1, pTank.id);
    expect(era.armor).toBe(5);
    engine.damageTank(era, 1, 1, pTank.id);
    expect(era.armor).toBe(4);

    const elite = spawnEnemy(260, 200, 5);
    promoteTankToElite(engine, run, elite, ['armored']);
    const hp = elite.armor;
    engine.damageTank(elite, 1, 1, pTank.id);
    expect(elite.armor).toBe(hp);
    engine.damageTank(elite, 1, 1, pTank.id);
    expect(elite.armor).toBe(hp - 1);
    engine.damageTank(elite, 3, 1, pTank.id); // heavy hits always land
    expect(elite.armor).toBe(hp - 4);
  });

  it('virtual sub-weapons: Mortar auto-locks guided strikes, Arc chains, Frost slows on the first hit; none leak bullet slots', () => {
    const { engine, run, b, pTank, spawnEnemy } = boot(304);
    expect(SUB_WEAPONS).toHaveLength(9);
    for (const w of [SUB_MORTAR, SUB_ARC, SUB_FROST, SUB_LASER]) {
      expect(RL_GLYPH[['', '', '', '', '', '', 'sub_mortar', 'sub_arc', 'sub_frost', 'sub_laser'][w]]).toBeTypeOf('number');
    }
    pTank.dir = Direction.Up;

    // Mortar: locks the nearest enemy in ANY direction (here: behind), the guided shell follows it and lands
    switchSubWeapon(b, SUB_MORTAR);
    pTank.specialWeapon = WeaponType.Explose;
    pTank.specialAmmo = 10;
    const target = spawnEnemy(pTank.x, pTank.y + 6 * 16, 10);
    pTank.fireCooldownMs = 0;
    expect(engine.tryFireWeapon(pTank, WeaponType.Explose)).toBe(true);
    expect(engine.bullets.some((x) => x.ownerId === pTank.id && !x.dead)).toBe(false);
    expect(pTank.activeSlots).toBe(0); // the discarded carrier shell must free its slot
    expect(engine.explosions.length).toBe(0); // ...and must not detonate at the muzzle
    expect(run.blasts.some((bl) => bl.kind === 'bombard' && bl.team === 1 && bl.trackId === target.id)).toBe(true);
    const lv1Radius = run.blasts[0].radiusPx;
    target.x += 2 * 16; // it moves away: the shell follows
    step(engine, 30);
    expect(target.armor).toBe(8); // Lv1 main shell hits for 2
    // Regression: the mortar keeps firing while it has ammo (the old carrier leaked bullet slots)
    for (let i = 0; i < 9; i++) {
      pTank.fireCooldownMs = 0;
      expect(engine.tryFireWeapon(pTank, WeaponType.Explose), `shot ${i + 2}`).toBe(true);
    }
    expect(pTank.specialAmmo).toBe(0);
    // Lv2: still one shell on the nearest enemy, but the blast widens from 26px to 44px so it catches neighbours
    b.subLevel = 2;
    pTank.specialAmmo = 5;
    run.blasts = [];
    ensureFoe(run, target.id).stunMs = 1e6; // frozen hulls: the blast and the neighbour stay where they are
    const neighbour = spawnEnemy(target.x + 3 * 16, target.y, 10);
    neighbour.fireCooldownMs = 1e6;
    ensureFoe(run, neighbour.id).stunMs = 1e6;
    pTank.fireCooldownMs = 0;
    engine.tryFireWeapon(pTank, WeaponType.Explose);
    expect(run.blasts).toHaveLength(1); // one shell, not a cluster
    expect(run.blasts[0].trackId).toBe(target.id);
    expect(run.blasts[0].radiusPx).toBeGreaterThan(lv1Radius);
    const t0 = target.armor;
    const n0 = neighbour.armor;
    step(engine, 40);
    expect(t0 - target.armor).toBe(3); // the locked target still takes the full shell
    expect(n0 - neighbour.armor).toBe(3); // ...and the widened blast catches the tank 3 tiles away
    target.dead = true;
    neighbour.dead = true;
    b.subLevel = 1;

    // Arc: picks a random enemy in range (2 dmg) and chains to nearby enemies (1 dmg each), without leaking bullet slots
    switchSubWeapon(b, SUB_ARC);
    b.subLevel = 2;
    const e1 = spawnEnemy(pTank.x, pTank.y - 3 * 16, 10);
    const e2 = spawnEnemy(pTank.x + 3 * 16, pTank.y - 4 * 16, 10);
    pTank.fireCooldownMs = 0;
    pTank.specialAmmo = 10;
    engine.tryFireWeapon(pTank, WeaponType.Explose);
    expect([e1.armor, e2.armor].sort((a, c) => a - c)).toEqual([8, 9]);
    expect(pTank.activeSlots).toBe(0);
    expect(engine.explosions.length).toBe(0);
    e1.dead = true;
    e2.dead = true;

    // Frost: rapid low-damage stream — 1st hit chills 50% without damaging (so 1-HP foes feel the slow), 2nd hit deals 1 damage
    switchSubWeapon(b, SUB_FROST);
    b.subLevel = 1;
    const ice = spawnEnemy(pTank.x, pTank.y - 4 * 16, 30);
    ice.fireCooldownMs = 1e6;
    const fireFrost = () => {
      ice.x = pTank.x;
      ice.y = pTank.y - 4 * 16;
      pTank.fireCooldownMs = 0;
      pTank.specialAmmo = 10;
      expect(engine.tryFireWeapon(pTank, WeaponType.Explose)).toBe(true);
      for (let k = 0; k < 30 && engine.bullets.some((x) => x.ownerId === pTank.id && !x.dead); k++) step(engine, 1);
    };
    fireFrost();
    expect(ice.armor).toBe(30); // 1st hit: chilled without dealing damage
    expect(getFoe(run, ice.id)?.chill).toBe(50);
    expect(getFoe(run, ice.id)?.stunMs ?? 0).toBe(0);
    expect(pTank.activeSlots).toBe(0);
    fireFrost();
    expect(ice.armor).toBe(29); // 2nd hit: deals 1 damage

    // Lv2: the single hit slows 80% (a second hit does not stack past that)
    b.subLevel = 2;
    fireFrost();
    fireFrost();
    expect(getFoe(run, ice.id)?.chill).toBe(80);
    expect(getFoe(run, ice.id)?.stunMs ?? 0).toBe(0);

    // Lv3: +2 angled frost bolts per shot and impacts freeze a 4x4 patch of ground into ice
    b.subLevel = 3;
    ice.armor = 30;
    const tx = Math.round((ice.x + 16) / 16);
    const ty = Math.round((ice.y + 16) / 16);
    const iceIn = () => {
      let n = 0;
      for (let y = ty - 6; y <= ty + 6; y++) for (let x = tx - 6; x <= tx + 6; x++) if (isIce(engine.map.get0(x, y))) n++;
      return n;
    };
    for (let y = ty - 6; y <= ty + 6; y++) {
      for (let x = tx - 6; x <= tx + 6; x++) {
        engine.map.set1(x, y, -1, false);
        if (x > 0 && y > 0 && x < MAP_COLS - 1 && y < MAP_ROWS - 1) engine.map.set0(x, y, -1);
      }
    }
    expect(iceIn()).toBe(0);
    pTank.fireCooldownMs = 0;
    pTank.specialAmmo = 10;
    expect(engine.tryFireWeapon(pTank, WeaponType.Explose)).toBe(true);
    expect(engine.bullets.filter((x) => x.ownerId === pTank.id && !x.dead).length).toBe(3); // center + 2 angled bolts
    for (let k = 0; k < 30 && engine.bullets.some((x) => x.ownerId === pTank.id && !x.dead); k++) step(engine, 1);
    expect(iceIn()).toBeGreaterThanOrEqual(16);

    // Shield of Moon stops the shell but not the chill (frost ignores the moon shield)
    ice.dead = true;
    b.subLevel = 1;
    const guarded = spawnEnemy(pTank.x, pTank.y - 4 * 16, 30);
    guarded.fireCooldownMs = 1e6;
    guarded.auxItem = AuxItem.ShieldOfMoon;
    guarded.dir = Direction.Down; // the shield faces the player firing up
    ensureFoe(run, guarded.id).stunMs = 1e6; // stun keeps the AI from turning the shield away
    pTank.fireCooldownMs = 0;
    pTank.specialAmmo = 10;
    expect(engine.tryFireWeapon(pTank, WeaponType.Explose)).toBe(true);
    for (let k = 0; k < 30 && engine.bullets.some((x) => x.ownerId === pTank.id && !x.dead); k++) step(engine, 1);
    expect(guarded.armor).toBe(30); // blocked
    expect(getFoe(run, guarded.id)?.chill).toBe(50); // ...but chilled anyway
    expect(ensureFoe(run, guarded.id).stunMs).toBeGreaterThan(1e5);

    // Frost shells draw with their own sprite (RlBullet.png); ordinary shells keep the vanilla sheet
    pTank.fireCooldownMs = 0;
    pTank.specialAmmo = 10;
    engine.tryFireWeapon(pTank, WeaponType.Explose);
    const frostShell = engine.bullets.find((x) => x.ownerId === pTank.id && !x.dead)!;
    const sprite = (bl: typeof frostShell) => engine.hooks.emit('resolveBulletSprite', { engine, bullet: bl, sheet: 'B_Repid', index: 0 }).sheet;
    expect(sprite(frostShell)).toBe('RlBullet');
    pTank.fireCooldownMs = 0;
    b.magReloading = false;
    b.magAmmo = undefined;
    engine.tryFireWeapon(pTank, WeaponType.Normal);
    const plain = engine.bullets.find((x) => x.ownerId === pTank.id && !x.dead && x.weapon === WeaponType.Normal)!;
    expect(sprite(plain)).toBe('B_Repid');
  });

  it('Arc Gun picks 1 random enemy in range, caps chains at 3 targets, and Superconductor boosts damage & hop range', () => {
    const { engine, run, b, pTank, spawnEnemy } = boot(311);
    switchSubWeapon(b, SUB_ARC);
    pTank.dir = Direction.Up;
    const fireArc = () => {
      pTank.fireCooldownMs = 0;
      pTank.specialAmmo = 10;
      expect(engine.tryFireWeapon(pTank, WeaponType.Explose)).toBe(true);
    };

    // Range is 7 tiles: a single target within 7 tiles takes 2 damage
    const far = spawnEnemy(pTank.x, pTank.y - 6 * 16, 20);
    fireArc();
    expect(far.armor).toBe(18);
    far.dead = true;

    // Works in any direction when a target is within 7 tiles
    const behind = spawnEnemy(pTank.x, pTank.y + 4 * 16, 20);
    fireArc();
    expect(behind.armor).toBe(18);
    behind.dead = true;

    // Chain: 1 random initial target takes 2, chained target takes 1
    const front = spawnEnemy(pTank.x, pTank.y - 3 * 16, 20);
    const next = spawnEnemy(pTank.x + 4 * 16, pTank.y - 3 * 16, 20);
    fireArc();
    expect([front.armor, next.armor].sort((x, y) => x - y)).toEqual([18, 19]);
    front.dead = true;
    next.dead = true;

    // Strictly capped at 3 targets even at Lv3 + Superconductor (5 enemies clustered in range -> only 3 hit)
    expect(getEligibleRelics(b, ['rare']).some((r) => r.id === 'arc_superconductor')).toBe(true);
    switchSubWeapon(b, SUB_MORTAR);
    expect(getEligibleRelics(b, ['rare']).some((r) => r.id === 'arc_superconductor')).toBe(false);
    switchSubWeapon(b, SUB_ARC);
    b.subLevel = 3;
    grantRelicToBuild(b, 'arc_superconductor', false, run);
    const cluster = [
      spawnEnemy(pTank.x, pTank.y - 3 * 16, 20),
      spawnEnemy(pTank.x + 2 * 16, pTank.y - 3 * 16, 20),
      spawnEnemy(pTank.x + 4 * 16, pTank.y - 3 * 16, 20),
      spawnEnemy(pTank.x - 2 * 16, pTank.y - 3 * 16, 20),
      spawnEnemy(pTank.x - 4 * 16, pTank.y - 3 * 16, 20),
    ];
    fireArc();
    const damaged = cluster.filter((e) => e.armor < 20);
    expect(damaged.length).toBe(3); // hard cap at 3 targets!
    // Lv3 first target = 3 + 1 (Superconductor) = 4 dmg; 2 chained = 1 + 1 = 2 dmg each
    expect(damaged.map((e) => 20 - e.armor).sort((x, y) => y - x)).toEqual([4, 2, 2]);
  });

  it('Lv2 upgrades are no longer dead levels: Rapid refunds ammo, Fire hits for 2', () => {
    const { engine, run, b, pTank } = boot(312);
    const fireLife = (weapon: WeaponType) =>
      engine.hooks.emit('computeFireStats', {
        engine,
        tank: pTank,
        weapon,
        maxSlots: 24,
        slotCost: 8,
        cooldownDelta: 900,
        bulletLife: 1,
        bulletSpeed: 4000,
        bulletAccel: 0,
        bulletMaxSpeed: 4000,
        bulletLifetimeMs: 1200,
        consumeAmmo: true,
        cancel: false,
      }).bulletLife;

    // Fire Lv2: the shell itself hits for 2 (the patch stays at 1 damage / tick)
    switchSubWeapon(b, WeaponType.Fire);
    b.subLevel = 1;
    expect(fireLife(WeaponType.Fire)).toBe(1);
    b.subLevel = 2;
    expect(fireLife(WeaponType.Fire)).toBe(2);
    b.subLevel = 3;
    expect(fireLife(WeaponType.Fire)).toBe(2);

    // Rapid Lv2: every 3rd shot is free (the old Lv3 perk), Lv3 keeps its 3-shell burst
    switchSubWeapon(b, WeaponType.Rapid);
    b.subLevel = 2;
    pTank.specialWeapon = WeaponType.Rapid;
    pTank.specialAmmo = 10;
    for (let i = 0; i < 3; i++) {
      pTank.fireCooldownMs = 0;
      expect(engine.tryFireWeapon(pTank, WeaponType.Rapid)).toBe(true);
      step(engine, 1);
    }
    expect(pTank.specialAmmo).toBe(8); // 3 shots spent, 1 refunded
  });

  it('enemy Frost tanks use the same one-hit 50% slow (no stacks, no freeze, and it ignores the Shield of Moon)', () => {
    const { engine, run, b, pTank, spawnEnemy } = boot(319);
    const foe = spawnEnemy(pTank.x, pTank.y - 4 * 16, 30);
    const meta = ensureFoe(run, foe.id);
    meta.variant = 'frost';
    meta.stunMs = 1e6; // stun keeps the hull (and its gun) in place
    const slowPct = () => {
      const saved = b.chillMs;
      b.chillMs = 0;
      const base = computeEffectiveBuildStats(run, b).maxSpeedMult;
      b.chillMs = saved;
      return Math.round((base - computeEffectiveBuildStats(run, b).maxSpeedMult) * 100);
    };

    // A Frost cannon shell landing on the player chills it exactly like the player's Frost gun: 50%, no stun
    engine.damageTank(pTank, 1, 0, foe.id);
    expect(b.chillMs).toBe(FROST_SLOW_MS);
    expect(slowPct()).toBe(FROST_SLOW_PCT[0]);

    // A second hit only refreshes the timer: the slow never stacks
    engine.damageTank(pTank, 1, 0, foe.id);
    expect(b.chillMs).toBe(FROST_SLOW_MS);
    expect(slowPct()).toBe(FROST_SLOW_PCT[0]);

    // Shield of Moon blocks the shell but not the chill (both sides share the rule)
    grantRelicToBuild(b, 'aux_moon_shield', true, run); // the per-tick build sync owns tank.auxItem
    b.chillMs = 0;
    pTank.invulnMs = 0;
    pTank.auxItem = AuxItem.ShieldOfMoon;
    pTank.dir = Direction.Down; // the shield faces the frost tank above
    step(engine, 1);
    expect(engine.hasTankAux(pTank, AuxItem.ShieldOfMoon)).toBe(true);
    const hullBefore = b.hull;
    engine.spawnBullet({ weapon: WeaponType.Normal, dir: Direction.Down, team: 0, ownerId: foe.id, x: pTank.x + 8, y: foe.y + 40 });
    for (let i = 0; i < 40 && engine.bullets.some((x) => !x.dead && x.ownerId === foe.id); i++) step(engine, 1);
    expect(b.hull).toBe(hullBefore); // blocked
    expect(b.chillMs).toBe(FROST_SLOW_MS); // ...but chilled anyway
    expect(slowPct()).toBe(FROST_SLOW_PCT[0]);
  });

  it('kills during a Shockwave never chain into more tactical drops; pickup relics raise their drop rate', () => {
    const { engine, run, b, pTank, spawnEnemy } = boot(305);
    const freezeShare = () => {
      let n = 0;
      for (let i = 0; i < 2000; i++) {
        if (engine.hooks.emit('beforeEnemyDrop', { engine, enemy: pTank, cookieType: null, lifeMs: 0, cancel: false }).cookieType === CookieType.HoldEnemy) n++;
      }
      return n / 2000;
    };
    const base = freezeShare();
    grantRelicToBuild(b, 'cryo_capacitor', true, run);
    expect(freezeShare()).toBeGreaterThan(base * 1.5);

    // Shockwave: everything it kills drops only gold / ammo / hearts
    for (let i = 0; i < 6; i++) {
      const e = spawnEnemy(100 + i * 40, 100, 2);
      e.isRed = true;
    }
    engine.cookies = [];
    engine.applyCookieEffect(pTank, CookieType.Bomb);
    step(engine, 2);
    for (const c of engine.cookies) {
      expect([CookieType.HoldEnemy, CookieType.Helmet, CookieType.Bomb]).not.toContain(c.cookieType);
    }
  });

  it('Bombard Beacon replaces the hitscan turret with telegraphed strikes', () => {
    const { engine, run, b, pTank, spawnEnemy } = boot(306);
    grantRelicToBuild(b, 'auto_turret', true, run);
    b.turretCdMs = 0;
    const e = spawnEnemy(pTank.x, pTank.y - 5 * 16, 10);
    e.fireCooldownMs = 1e6;
    step(engine, 1);
    const strike = run.blasts.find((bl) => bl.kind === 'bombard');
    expect(strike).toBeDefined();
    expect(e.armor).toBe(10); // telegraphed, not instant
    step(engine, 50);
    expect(e.armor).toBeLessThan(10);
  });

  it('new relics are complete and drafted; maps & battles stay deterministic with every v2 system on', () => {
    for (const id of ['extended_drum', 'last_round', 'reload_shock', 'first_round', 'quick_top_off', 'mortar_battery', 'arc_superconductor']) {
      expect(RELICS.some((r) => r.id === id), id).toBe(true);
      expect(RL_GLYPH[id], id).toBeTypeOf('number');
    }
    const hashRun = () => {
      resetEntityIdCounter();
      const { engine, run, b, pTank } = boot(777);
      run.act = 3;
      run.actLaws = ['artillery_cover', 'steel_tide'];
      switchSubWeapon(b, SUB_ARC);
      engine.holdEnemyMs = 0;
      engine.enemyPool = [0, 1, 4, 5, 8, 9, 12, 13, 16, 17, 20, 21];
      engine.enemiesRemainingToSpawn = engine.enemyPool.length;
      const hold = { ...emptyInput(), fireNormal: true };
      for (let i = 0; i < 1500; i++) {
        pTank.invulnMs = Math.max(pTank.invulnMs, 100);
        engine.stepFixedTick(FIXED_TICK_MS, i % 90 < 60 ? hold : { ...emptyInput(), fireSpecial: true }, emptyInput());
      }
      return engine.computeSyncHash();
    };
    expect(hashRun()).toBe(hashRun());
    const m1 = generateSectorMap(2, 0, new DelphiRng(9));
    const m2 = generateSectorMap(2, 0, new DelphiRng(9));
    expect(JSON.stringify(m1)).toBe(JSON.stringify(m2));
  });

  it('Phase elite blinks locally in a random direction (8s cd); Reflect deflects ~50% of normal shells without shooting back', () => {
    const { engine, run, pTank, spawnEnemy } = boot(405);
    for (let y = 1; y <= 30; y++) {
      for (let x = 1; x <= 40; x++) {
        engine.map.set0(x, y, -1);
        engine.map.set1(x, y, -1, false);
      }
    }
    const phaseElite = spawnEnemy(20 * 16, 14 * 16, 20);
    promoteTankToElite(engine, run, phaseElite, ['haste']);
    const meta = ensureFoe(run, phaseElite.id);
    const dirsSeen = new Set<string>();
    for (let k = 0; k < 24; k++) {
      phaseElite.x = 20 * 16;
      phaseElite.y = 14 * 16;
      run.dangers = [];
      meta.abilityCdMs = 0;
      step(engine, 1);
      expect(meta.abilityCdMs).toBe(PHASE_CD_MS);
      const d = run.dangers?.find((x) => x.kind === 'phase' && x.ownerId === phaseElite.id);
      expect(d).toBeDefined();
      const dx = d!.x - 16 - phaseElite.x;
      const dy = d!.y - 16 - phaseElite.y;
      expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(2 * 16);
      expect(Math.hypot(dx, dy)).toBeLessThanOrEqual(10 * 16);
      dirsSeen.add(Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'R' : 'L') : dy > 0 ? 'D' : 'U');
    }
    expect(dirsSeen.size).toBeGreaterThanOrEqual(3);
    phaseElite.dead = true;

    // Reflect: ~50% of normal shells deal 0 damage, never spawns reflected enemy shells, and special weapons always land
    const reflElite = spawnEnemy(12 * 16, 12 * 16, 100);
    promoteTankToElite(engine, run, reflElite, ['reflect']);
    reflElite.armor = reflElite.maxArmor = 200;
    let normalBlocked = 0;
    const totalShots = 60;
    for (let i = 0; i < totalShots; i++) {
      const sh = engine.spawnBullet({
        weapon: WeaponType.Normal,
        dir: Direction.Up,
        team: 1,
        ownerId: pTank.id,
        x: reflElite.x + 8,
        y: reflElite.y + 8,
        life: 1,
      });
      const before = reflElite.armor;
      engine.damageTank(reflElite, 2, 1, pTank.id);
      if (reflElite.armor === before) normalBlocked++;
      sh.dead = true;
    }
    expect(normalBlocked).toBeGreaterThan(10);
    expect(normalBlocked).toBeLessThan(totalShots - 10);
    expect(engine.bullets.some((b) => !b.dead && b.ownerId === reflElite.id)).toBe(false);

    // Special weapon (e.g. Armor-Piercing) is not deflected by Reflect
    for (let i = 0; i < 10; i++) {
      const sp = engine.spawnBullet({
        weapon: WeaponType.Armor,
        dir: Direction.Up,
        team: 1,
        ownerId: pTank.id,
        x: reflElite.x + 8,
        y: reflElite.y + 8,
        life: 2,
      });
      const before = reflElite.armor;
      engine.damageTank(reflElite, 2, 1, pTank.id);
      expect(reflElite.armor).toBeLessThan(before);
      sp.dead = true;
    }
  });

  it('new Act Laws: permafrost, minefield_protocol, reactive_plating, volatile_wrecks, field_logistics, sniper_lockdown, supply_embargo', () => {
    // Permafrost: freezes midfield patches at battle start & boosts Frost variants
    {
      const { engine, run } = boot(701);
      run.act = 2;
      run.actLaws = ['permafrost'];
      for (let y = 5; y <= 24; y++) for (let x = 4; x <= 36; x++) { engine.map.set0(x, y, -1); engine.map.set1(x, y, -1); }
      applyBattleStartLaws(engine, run);
      let iceTiles = 0;
      for (let y = 1; y < MAP_ROWS - 1; y++) for (let x = 1; x < MAP_COLS - 1; x++) if (isIce(engine.map.get0(x, y))) iceTiles++;
      expect(iceTiles).toBeGreaterThan(20);
    }

    // Minefield Protocol: lays midfield mines at battle start & drops a mine when an elite dies
    {
      const { engine, run, pTank, spawnEnemy } = boot(702);
      run.act = 2;
      run.actLaws = ['minefield_protocol'];
      for (let y = 5; y <= 22; y++) for (let x = 4; x <= 36; x++) { engine.map.set0(x, y, -1); engine.map.set1(x, y, -1); }
      applyBattleStartLaws(engine, run);
      const startMines = engine.mines.filter((m) => !m.dead && m.team === 0 && m.ownerId === 0).length;
      expect(startMines).toBeGreaterThan(0);

      const elite = spawnEnemy(200, 160, 2);
      promoteTankToElite(engine, run, elite, ['commander']);
      elite.armor = 1;
      engine.damageTank(elite, 2, 1, pTank.id);
      const afterMines = engine.mines.filter((m) => !m.dead && m.team === 0 && m.ownerId === 0).length;
      expect(afterMines).toBeGreaterThanOrEqual(startMines);
    }

    // Reactive Plating: rolls Reactive Armor on enemies & speeds up elite shield regen
    {
      const { engine, run, spawnEnemy } = boot(703);
      run.act = 2;
      run.actLaws = ['reactive_plating'];
      let reactiveCount = 0;
      for (let i = 0; i < 120; i++) {
        const t = createEnemyTank(0, 100, 100, DIFFICULTIES[2], engine.rng);
        t.id = 90000 + i;
        onEnemySpawn(engine, run, t);
        if (getFoe(run, t.id)?.traits.includes('reactive')) reactiveCount++;
      }
      expect(reactiveCount).toBeGreaterThan(25);

      const shielded = spawnEnemy(200, 200, 10);
      promoteTankToElite(engine, run, shielded, ['aegis']);
      const em = run.elites.find((e) => e.tankId === shielded.id)!;
      em.shield!.layers = 1;
      // 3.6s (180 ticks) is < vanilla 5s delay, but > 5000 * 0.7 = 3.5s
      step(engine, 180);
      expect(em.shield!.layers).toBe(2);
    }

    // Volatile Wrecks: fallen veteran detonates with a neutral volatile blast
    {
      const { engine, run, pTank, spawnEnemy } = boot(704);
      run.act = 2;
      run.actLaws = ['volatile_wrecks'];
      const vet = spawnEnemy(200, 200, 1);
      ensureFoe(run, vet.id).traits = ['heavy'];
      engine.damageTank(vet, 2, 1, pTank.id);
      expect(run.blasts.some((bl) => bl.kind === 'volatile' && bl.ownerId === vet.id && bl.team === -1)).toBe(true);
    }

    // Field Logistics: unlocks Medics early & heals injured non-boss foes after 6s out of fire
    {
      const { engine, run, spawnEnemy } = boot(705);
      run.act = 2;
      run.actLaws = ['field_logistics'];
      let medics = 0;
      for (let i = 0; i < 120; i++) {
        const t = createEnemyTank(0, 100, 100, DIFFICULTIES[2], engine.rng);
        t.id = 91000 + i;
        onEnemySpawn(engine, run, t);
        if (getFoe(run, t.id)?.traits.includes('medic')) medics++;
      }
      expect(medics).toBeGreaterThan(5);

      const injured = spawnEnemy(200, 200, 10);
      injured.armor = 5;
      step(engine, Math.ceil(FIELD_LOGISTICS_REGEN_MS / FIXED_TICK_MS) + 2);
      expect(injured.armor).toBeGreaterThan(5);
    }

    // Sniper Lockdown: unlocks Snipers early in Act 2
    {
      const { engine, run } = boot(706);
      run.act = 2;
      run.actLaws = ['sniper_lockdown'];
      let snipers = 0;
      for (let i = 0; i < 120; i++) {
        const t = createEnemyTank(0, 100, 100, DIFFICULTIES[2], engine.rng);
        t.id = 92000 + i;
        onEnemySpawn(engine, run, t);
        if (getFoe(run, t.id)?.traits.includes('sniper')) snipers++;
      }
      expect(snipers).toBeGreaterThan(5);
    }

    // Supply Embargo: drops last 8s instead of 15s, and picking up a cookie awards +4 bonus gold
    {
      const { engine, run, b, pTank } = boot(707);
      run.act = 2;
      run.actLaws = ['supply_embargo'];
      const dropCtx = { tank: pTank, cookieType: CookieType.Score500, lifeMs: 15000 };
      engine.hooks.emit('beforeEnemyDrop', dropCtx as never);
      expect(dropCtx.lifeMs).toBe(8000);

      const goldBefore = b.gold;
      const pickCtx = { tank: pTank, cookie: CookieType.Caisson, cancel: false };
      engine.hooks.emit('beforeCookiePickup', pickCtx as never);
      expect(b.gold).toBe(goldBefore + 4);
    }
  });

  it('expansion v3: 8 new Cursed relics, 7 virtual sub-weapon relics, and 3 new Elite affixes', () => {
    const newRelicIds = [
      'cursed_blood_belt',
      'cursed_gold_ammo',
      'cursed_paper_hull',
      'cursed_desperate_trigger',
      'cursed_overheated_bore',
      'cursed_greed_magnet',
      'cursed_lone_wolf',
      'cursed_fragile_base',
      'mortar_concussion',
      'mortar_phosphorus',
      'arc_capacitor',
      'arc_static_field',
      'frost_biting_cold',
      'frost_shatter',
      'frost_prism',
    ];
    for (const id of newRelicIds) {
      expect(RELICS.some((r) => r.id === id), id).toBe(true);
      expect(RL_GLYPH[id], id).toBeTypeOf('number');
    }

    // Cursed relics: paper_hull locks hull=1 & +3 shield, greed_magnet pulls globally & +30% shop price, lone_wolf halves sub ammo
    {
      const { engine, run, b, pTank } = boot(801);
      const baseAmmo = maxAmmoFor(b.subWeapon, b);
      grantRelicToBuild(b, 'cursed_lone_wolf', false, run);
      expect(maxAmmoFor(b.subWeapon, b)).toBeLessThan(baseAmmo);

      const basePriceMult = getShopPriceMult(run, b);
      grantRelicToBuild(b, 'cursed_greed_magnet', false, run);
      expect(computeEffectiveBuildStats(run, b, engine, pTank).magnetRadiusPx).toBe(Infinity);
      expect(getShopPriceMult(run, b)).toBeCloseTo(basePriceMult * 1.3, 4);

      grantRelicToBuild(b, 'cursed_paper_hull', false, run);
      expect(b.maxHull).toBe(1);
      expect(b.maxShield).toBeGreaterThanOrEqual(2);

      grantRelicToBuild(b, 'cursed_fragile_base', false, run);
      expect(run.flagMaxHp).toBe(1);
    }

    // Cryo Shatter: killing a chilled foe damages nearby foes
    {
      const { engine, run, b, pTank, spawnEnemy } = boot(802);
      grantRelicToBuild(b, 'frost_shatter', false, run);
      const a = spawnEnemy(200, 200, 1);
      const neighbor = spawnEnemy(232, 200, 5);
      ensureFoe(run, a.id).chillMs = 3000;
      engine.damageTank(a, 2, 1, pTank.id);
      expect(neighbor.armor).toBe(3);
    }

    // Elite affixes: cryo_aura slows nearby player, vanguard_link reduces damage while ordinary ally is nearby, overclock fires 3 AP shells
    {
      const { engine, run, b, pTank, spawnEnemy } = boot(803);
      run.act = 3;
      const baseSpeed = computeEffectiveBuildStats(run, b, engine, pTank).maxSpeedMult;
      const cryo = spawnEnemy(pTank.x + 32, pTank.y, 10);
      promoteTankToElite(engine, run, cryo, ['cryo_aura']);
      expect(computeEffectiveBuildStats(run, b, engine, pTank).maxSpeedMult).toBeLessThan(baseSpeed);
      cryo.dead = true;

      const linked = spawnEnemy(200, 200, 10);
      promoteTankToElite(engine, run, linked, ['vanguard_link']);
      const escort = spawnEnemy(232, 200, 5);
      const hpBefore = linked.armor;
      engine.damageTank(linked, 3, 1, pTank.id);
      expect(linked.armor).toBe(hpBefore - 2); // -1 damage reduction
      escort.dead = true;
      engine.damageTank(linked, 3, 1, pTank.id);
      expect(linked.armor).toBe(hpBefore - 5); // full 3 damage once escort dies
      linked.dead = true;

      const ov = spawnEnemy(200, 120, 10);
      // Keep a clear firing lane around the overclock elite so its 3-shot AP fan isn't clipped by map walls
      for (let ty = 4; ty <= 14; ty++) for (let tx = 8; tx <= 18; tx++) engine.map.set1(tx, ty, -1, false);
      promoteTankToElite(engine, run, ov, ['overclock']);
      const em = run.elites.find((e) => e.tankId === ov.id)!;
      em.auraCdMs = 0;
      step(engine, 2);
      expect(em.overclockWarnMs).toBeGreaterThan(0);
      step(engine, 50);
      expect(engine.bullets.filter((bl) => !bl.dead && bl.ownerId === ov.id && bl.weapon === WeaponType.Armor).length).toBeGreaterThanOrEqual(3);
    }
  });

  it('caps player shields at 3 layers and Aegis Dynamo only recharges while standing still (8s / 6s)', () => {
    const { engine, run, b, pTank } = boot(901);
    expect(MAX_SHIELD_LAYERS).toBe(3);
    // Stack 3x Shield Capacitor + Fortress Projector (+5 flat): still capped at 3
    grantRelicToBuild(b, 'capacitor_cell', false, run);
    grantRelicToBuild(b, 'capacitor_cell', false, run);
    grantRelicToBuild(b, 'capacitor_cell', false, run);
    grantRelicToBuild(b, 'boss_fortress_shield', false, run);
    expect(b.maxShield).toBe(3);

    // Aegis Dynamo: moving resets recharge timer; standing still for 8s recharges 1 shield
    grantRelicToBuild(b, 'shield_regenerator', false, run);
    b.shield = 1;
    b.shieldRegenTimerMs = 0;
    // Clear open ground around the player so driving right never hits an obstacle during the test
    for (let x = 2; x <= MAP_COLS - 3; x++) {
      for (let y = 2; y <= MAP_ROWS - 3; y++) {
        engine.map.set1(x, y, -1, false);
        engine.map.set0(x, y, -1);
      }
    }
    pTank.x = 6 * 16;
    pTank.y = 14 * 16;
    const moveRight = { ...emptyInput(), right: true };
    for (let i = 0; i < 60; i++) engine.stepFixedTick(FIXED_TICK_MS, moveRight, emptyInput());
    expect(pTank.speed).toBeGreaterThan(0);
    expect(b.shield).toBe(1);
    expect(b.shieldRegenTimerMs).toBe(0);

    // Stand still for 8s (400 ticks at 20ms) -> +1 shield
    pTank.speed = 0;
    const ticksFor1Stack = SHIELD_REGEN_DELAY_MS / FIXED_TICK_MS;
    step(engine, ticksFor1Stack + 2);
    expect(b.shield).toBe(2);

    // 2nd stack shortens wait to 6s (300 ticks)
    grantRelicToBuild(b, 'shield_regenerator', false, run);
    b.shield = 1;
    b.shieldRegenTimerMs = 0;
    const ticksFor2Stacks = (SHIELD_REGEN_DELAY_MS - SHIELD_REGEN_STACK_MS) / FIXED_TICK_MS;
    step(engine, ticksFor2Stacks - 5);
    expect(b.shield).toBe(1);
    step(engine, 10);
    expect(b.shield).toBe(2);
  });

  it('unified laser system pierces iron walls without breaking them, supports non-piercing & player-team beams, and powers Prism elites & Mirror Ace', () => {
    const { engine, run, pTank, spawnEnemy } = boot(902);
    run.act = 3;
    // Place an iron wall directly between shooter and player
    const shooter = spawnEnemy(pTank.x, pTank.y - 8 * 16, 30);
    const wallTx = Math.floor((pTank.x + 16) / 16);
    const wallTy = Math.floor((pTank.y - 4 * 16 + 16) / 16);
    engine.map.set1(wallTx, wallTy, 56, false);

    // 1. Wall-piercing enemy laser hits player through iron wall without destroying the iron wall
    const hpBefore = pTank.armor;
    pTank.invulnMs = 0;
    const hits = fireLaserBeam(engine, run, {
      ownerId: shooter.id,
      team: 0,
      x: shooter.x + 16,
      y: shooter.y + 16,
      dir: Direction.Down,
      damage: 2,
      pierceWalls: true,
    });
    expect(hits).toBe(1);
    expect(pTank.armor).toBe(hpBefore - 2);
    expect(engine.map.get1(wallTx, wallTy)).toBe(56); // iron wall intact!

    // 2. Non-piercing laser stops at the iron wall and misses the player behind it
    pTank.armor = hpBefore;
    pTank.invulnMs = 0;
    const blockedHits = fireLaserBeam(engine, run, {
      ownerId: shooter.id,
      team: 0,
      x: shooter.x + 16,
      y: shooter.y + 16,
      dir: Direction.Down,
      damage: 2,
      pierceWalls: false,
    });
    expect(blockedHits).toBe(0);
    expect(pTank.armor).toBe(hpBefore);

    // 3. Extensibility: player-team laser (team = 1) hits enemies along the beam
    const enemyHpBefore = shooter.armor;
    const playerHits = fireLaserBeam(engine, run, {
      ownerId: pTank.id,
      team: 1,
      x: pTank.x + 16,
      y: pTank.y + 16,
      dir: Direction.Up,
      damage: 3,
      pierceWalls: true,
    });
    expect(playerHits).toBe(1);
    expect(shooter.armor).toBe(enemyHpBefore - 3);
    shooter.dead = true;

    // 4. Prism ('laser') elite affix queues a wall-piercing laser telegraph
    const prism = spawnEnemy(pTank.x, pTank.y - 6 * 16, 20);
    promoteTankToElite(engine, run, prism, ['laser']);
    const em = run.elites.find((e) => e.tankId === prism.id)!;
    em.laserCdMs = 0;
    step(engine, 2);
    expect(run.lasers.some((l) => l.ownerId === prism.id && l.pierceWalls)).toBe(true);
    prism.dead = true;
    run.lasers = [];

    // 5. Mirror Ace fires a wall-piercing prism laser when a wall blocks line of sight
    MIRROR_ACE.spawn({ engine, run }, 1);
    const bm = run.bosses.find((x) => x.bossId === 'mirror_ace')!;
    const bossTank = engine.tanks.find((t) => t.id === bm.tankId)!;
    bossTank.spawnAnimMs = 0;
    bossTank.x = pTank.x;
    bossTank.y = pTank.y - 8 * 16;
    bm.skillCdMs = 0;
    bm.skillIndex = 0; // even index normally copies sub-weapon, but iron wall between them forces Prism Laser!
    MIRROR_ACE.control({ engine, run }, bm, bossTank);
    expect(run.lasers.some((l) => l.ownerId === bossTank.id && l.pierceWalls)).toBe(true);
    // Queueing a laser via queueLaser helper also works cleanly
    queueLaser(run, { ownerId: bossTank.id, team: 0, x: bossTank.x + 16, y: bossTank.y + 16, dir: Direction.Down, timerMs: 100 });
    expect(run.lasers.length).toBeGreaterThanOrEqual(2);
  });

  it('Charge Laser (SUB_LASER): holds up to 2s, fires on release with +1 dmg/s, pierces walls, and scales with its 4 relics', () => {
    const { engine, run, b, pTank, spawnEnemy } = boot(912);
    engine.holdEnemyMs = 1e9;
    const holdSpecial = { ...emptyInput(), fireSpecial: true };
    const release = emptyInput();

    // Laser relics are gated out until SUB_LASER is mounted
    const laserRelicIds = ['laser_overcharge_cap', 'laser_quick_charge', 'laser_focus_lens', 'laser_prism_split'];
    const beforePool = getEligibleRelics(b, ['common', 'rare'], run).map((r) => r.id);
    for (const id of laserRelicIds) expect(beforePool).not.toContain(id);

    switchSubWeapon(b, SUB_LASER);
    pTank.specialWeapon = WeaponType.Explose;
    pTank.specialAmmo = 10;
    pTank.dir = Direction.Up;
    const afterPool = getEligibleRelics(b, ['common', 'rare'], run).map((r) => r.id);
    for (const id of laserRelicIds) expect(afterPool).toContain(id);

    // Place a solid iron wall between player and enemy
    const wallTx = Math.floor((pTank.x + 16) / 16);
    const wallTy = Math.floor((pTank.y + 16) / 16) - 3;
    engine.map.set1(wallTx, wallTy, 32);
    const foe = spawnEnemy(pTank.x, pTank.y - 6 * 16, 30);

    // Hold for 2.5s (125 ticks * 20ms): clamps at 2000ms, does not fire or spend ammo yet
    for (let i = 0; i < 125; i++) engine.stepFixedTick(FIXED_TICK_MS, holdSpecial, emptyInput());
    expect(b.laserChargeMs).toBe(2000);
    expect(pTank.specialAmmo).toBe(10);
    expect(foe.armor).toBe(30);

    // Release: fires Lv1 (2 base) + 2s charge (+4) = 6 damage through the iron wall, spends 1 ammo
    engine.stepFixedTick(FIXED_TICK_MS, release, emptyInput());
    expect(b.laserChargeMs).toBe(0);
    expect(pTank.specialAmmo).toBe(9);
    expect(foe.armor).toBe(24);

    // Overcharge Capacitor (+2s max -> 4s) + Rapid Condenser (2 stacks = 2x charge speed):
    // 2.0s real hold (100 ticks) reaches full 4000ms charge (+8 damage)
    grantRelicToBuild(b, 'laser_overcharge_cap');
    grantRelicToBuild(b, 'laser_quick_charge');
    grantRelicToBuild(b, 'laser_quick_charge');
    b.laserCdMs = 0;
    for (let i = 0; i < 100; i++) engine.stepFixedTick(FIXED_TICK_MS, holdSpecial, emptyInput());
    expect(b.laserChargeMs).toBe(4000);
    engine.stepFixedTick(FIXED_TICK_MS, release, emptyInput());
    expect(foe.armor).toBe(14); // 2 base + 8 charge = 10 damage

    // Focusing Lens (+1 dmg & strips 1 extra shield) + Prism Splitter (2 side beams, 1 dmg each)
    grantRelicToBuild(b, 'laser_focus_lens');
    grantRelicToBuild(b, 'laser_prism_split');
    promoteTankToElite(engine, run, foe, ['aegis']);
    const foeElite = run.elites.find((e) => e.tankId === foe.id)!;
    foeElite.shield = { layers: 2, max: 2, regenMs: 0 };
    const sideFoe = spawnEnemy(pTank.x + 28, pTank.y - 6 * 16, 10);
    b.laserCdMs = 0;
    // Quick tap (1 tick hold -> release): strips 1 layer via Focusing Lens + 1 layer absorbed by damageTank = 0 layers left
    engine.stepFixedTick(FIXED_TICK_MS, holdSpecial, emptyInput());
    engine.stepFixedTick(FIXED_TICK_MS, release, emptyInput());
    expect(foeElite.shield.layers).toBe(0);
    expect(sideFoe.armor).toBe(9); // side beam hit for 1 damage
  });
});
