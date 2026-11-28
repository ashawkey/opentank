import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CookieType, DIFFICULTIES, Direction, FIXED_TICK_MS, WeaponType } from '../../data/constants';
import { BattleManager, ROGUELIKE_BATTLE_ID } from '../../data/battleManager';
import { createEnemyTank, resetEntityIdCounter, TankEntity } from '../../engine/entities';
import { GameEngine } from '../../engine/gameEngine';
import { DelphiRng } from '../../engine/rng';
import { emptyInput } from '../../input/inputManager';
import { ModHost } from '../modHost';
import { ironProtocolMod, ironProtocolTestOptions } from '../builtin/roguelike';
import { ACT_LAWS, actLawCount, drawActLaws } from '../builtin/roguelike/content/actLaws';
import { RELICS } from '../builtin/roguelike/content/relics';
import { SUB_ARC, SUB_FROST, SUB_MORTAR, SUB_WEAPONS } from '../builtin/roguelike/content/weapons';
import { generateSectorMap } from '../builtin/roguelike/core/runDirector';
import { RL_GLYPH } from '../builtin/roguelike/render/iconAtlas';
import { createFreshRunState, getRunState, grantRelicToBuild, switchSubWeapon } from '../builtin/roguelike/state';
import { promoteTankToElite } from '../builtin/roguelike/systems/combatSystem';
import { actAiPeriodMult, eliteAffixCount, onEnemySpawn } from '../builtin/roguelike/systems/foeSystem';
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
    expect(ACT_LAWS.length).toBeGreaterThanOrEqual(5);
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
    // Snipers / medics / arc tanks are Act 3 only
    run.act = 2;
    run.foes = {};
    for (let i = 0; i < 200; i++) {
      const t = createEnemyTank(0, 100, 100, DIFFICULTIES[2], engine.rng);
      t.id = 60000 + i;
      onEnemySpawn(engine, run, t);
    }
    for (const f of Object.values(run.foes)) {
      expect(f.traits.includes('sniper') || f.traits.includes('medic')).toBe(false);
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

    // Sniper veteran: laser telegraph, then an unblockable bolt
    run.dangers = [];
    const sniper = spawnEnemy(pTank.x, pTank.y - 12 * 16, 20);
    ensureFoe(run, sniper.id).traits = ['sniper'];
    ensureFoe(run, sniper.id).abilityCdMs = 0;
    sniper.fireCooldownMs = 1e6;
    step(engine, 2);
    const laser = run.lasers.find((l) => l.ownerId === sniper.id);
    expect(laser).toBeDefined();
    expect(laser!.maxTimerMs).toBeGreaterThanOrEqual(500);
    for (let i = 0; i < 40 && run.lasers.length > 0; i++) step(engine, 1);
    const bolt = engine.bullets.find((x) => x.ownerId === sniper.id);
    expect(bolt?.noIntercept).toBe(true);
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

  it('virtual sub-weapons: Mortar auto-locks guided strikes, Arc chains, Frost chills then freezes; none leak bullet slots', () => {
    const { engine, run, b, pTank, spawnEnemy } = boot(304);
    expect(SUB_WEAPONS).toHaveLength(8);
    for (const w of [SUB_MORTAR, SUB_ARC, SUB_FROST]) expect(RL_GLYPH[['', '', '', '', '', '', 'sub_mortar', 'sub_arc', 'sub_frost'][w]]).toBeTypeOf('number');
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
    target.x += 2 * 16; // it moves away: the shell follows
    step(engine, 30);
    expect(target.armor).toBe(8);
    // Regression: the mortar keeps firing while it has ammo (the old carrier leaked bullet slots)
    for (let i = 0; i < 9; i++) {
      pTank.fireCooldownMs = 0;
      expect(engine.tryFireWeapon(pTank, WeaponType.Explose), `shot ${i + 2}`).toBe(true);
    }
    expect(pTank.specialAmmo).toBe(0);
    // Lv2 cluster: 3 shells spread over the 3 nearest enemies
    b.subLevel = 2;
    pTank.specialAmmo = 5;
    run.blasts = [];
    const near2 = spawnEnemy(pTank.x + 4 * 16, pTank.y, 10);
    const near3 = spawnEnemy(pTank.x - 5 * 16, pTank.y, 10);
    pTank.fireCooldownMs = 0;
    engine.tryFireWeapon(pTank, WeaponType.Explose);
    expect(new Set(run.blasts.map((bl) => bl.trackId))).toEqual(new Set([target.id, near2.id, near3.id]));
    step(engine, 40);
    target.dead = true;
    near2.dead = true;
    near3.dead = true;
    b.subLevel = 1;

    // Arc: instant chain to nearby enemies in front
    switchSubWeapon(b, SUB_ARC);
    b.subLevel = 2;
    const e1 = spawnEnemy(pTank.x, pTank.y - 3 * 16, 10);
    const e2 = spawnEnemy(pTank.x + 3 * 16, pTank.y - 4 * 16, 10);
    pTank.fireCooldownMs = 0;
    pTank.specialAmmo = 10;
    engine.tryFireWeapon(pTank, WeaponType.Explose);
    expect(e1.armor).toBe(9);
    expect(e2.armor).toBe(9);
    expect(pTank.activeSlots).toBe(0);
    expect(engine.explosions.length).toBe(0);
    e1.dead = true;
    e2.dead = true;

    // Frost: 3 hits freeze (stun) the target
    switchSubWeapon(b, SUB_FROST);
    b.subLevel = 1;
    const ice = spawnEnemy(pTank.x, pTank.y - 4 * 16, 30);
    ice.fireCooldownMs = 1e6;
    for (let i = 0; i < 3; i++) {
      ice.x = pTank.x;
      ice.y = pTank.y - 4 * 16;
      pTank.fireCooldownMs = 0;
      pTank.specialAmmo = 10;
      expect(engine.tryFireWeapon(pTank, WeaponType.Explose)).toBe(true);
      for (let k = 0; k < 30 && engine.bullets.some((x) => x.ownerId === pTank.id && !x.dead); k++) step(engine, 1);
    }
    expect(ice.armor).toBe(27);
    expect(getFoe(run, ice.id)?.stunMs ?? 0).toBeGreaterThan(0);
    expect(pTank.activeSlots).toBe(0);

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
    for (const id of ['extended_drum', 'last_round', 'reload_shock', 'first_round', 'quick_top_off', 'mortar_battery']) {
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
});
