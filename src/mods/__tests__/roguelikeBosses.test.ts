import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Direction, FIXED_TICK_MS, PLAY_COLS, PLAY_ROWS, TILE_SIZE, WeaponType } from '../../data/constants';
import { BattleManager, ROGUELIKE_BATTLE_ID } from '../../data/battleManager';
import { createEnemyTank, resetEntityIdCounter } from '../../engine/entities';
import { GameEngine } from '../../engine/gameEngine';
import { DelphiRng } from '../../engine/rng';
import { emptyInput } from '../../input/inputManager';
import { ModHost } from '../modHost';
import { ironProtocolMod, ironProtocolTestOptions } from '../builtin/roguelike';
import { BOSS_LIST, drawActBoss, getBossPool } from '../builtin/roguelike/content/bosses';
import { RELICS } from '../builtin/roguelike/content/relics';
import { BOSS_SIGNATURE_RELICS } from '../builtin/roguelike/content/relics/bossSignature';
import { RL_GLYPH } from '../builtin/roguelike/render/iconAtlas';
import { createFreshRunState, getRunState, grantRelicToBuild } from '../builtin/roguelike/state';
import { generateRoguelikeStageForNode } from '../builtin/roguelike/systems/stageSystem';
import type { SectorNode } from '../builtin/roguelike/types';

const W2 = PLAY_COLS - 1;

/** 2x2-footprint flood fill from the Flag apron (same rule as roguelikeStages.test.ts) */
function reachable(layer0: Int16Array, layer1: Int16Array): Uint8Array {
  const pass = (x: number, y: number) => {
    for (let dy = 0; dy <= 1; dy++) {
      for (let dx = 0; dx <= 1; dx++) {
        const i = (y + dy) * PLAY_COLS + x + dx;
        if ((layer0[i] >= 4 && layer0[i] <= 7) || layer1[i] >= 56) return false;
      }
    }
    return true;
  };
  const seen = new Uint8Array(W2 * (PLAY_ROWS - 1));
  const q: [number, number][] = [[19, 25]];
  seen[25 * W2 + 19] = 1;
  while (q.length) {
    const [x, y] = q.pop()!;
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W2 || ny >= PLAY_ROWS - 1 || seen[ny * W2 + nx] || !pass(nx, ny)) continue;
      seen[ny * W2 + nx] = 1;
      q.push([nx, ny]);
    }
  }
  return seen;
}

/** Boots a quick-start run and enters the given boss's arena (140 ticks in: playing) */
function startBoss(seed: number, bossId: string) {
  resetEntityIdCounter();
  const engine = new GameEngine([], {}, seed);
  engine.setBattle(new BattleManager().getBattle(ROGUELIKE_BATTLE_ID)!);
  const host = new ModHost(engine);
  host.register(ironProtocolMod, { defaultEnabled: true });
  engine.startNewGame(false);
  for (let i = 0; i < 140; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
  const run = getRunState(engine);
  const node = run.sectorMap!.nodes.find((n) => n.type === 'boss')!;
  node.bossId = bossId;
  run.currentNodeId = node.id;
  run.battleNodeType = 'boss';
  run.battleBossId = bossId;
  engine.beginStage(true);
  for (let i = 0; i < 140; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
  return { engine, run };
}

/** Steps with an invulnerable P1 that weaves and fires */
function fight(engine: GameEngine, ticks: number): void {
  for (let i = 0; i < ticks; i++) {
    const p = engine.tanks.find((t) => t.isPlayer && !t.dead);
    if (p) p.invulnMs = 999999;
    const inp = emptyInput();
    const phase = (engine.tickCount >> 6) & 3;
    if (phase === 0) inp.up = true;
    else if (phase === 1) inp.left = true;
    else if (phase === 2) inp.up = true;
    else inp.right = true;
    inp.fireNormal = (engine.tickCount & 7) < 4;
    inp.fireSpecial = (engine.tickCount & 63) === 5;
    engine.stepFixedTick(FIXED_TICK_MS, inp, emptyInput());
  }
}

describe('Iron Protocol Act Bosses', () => {
  beforeAll(() => {
    ironProtocolTestOptions.quickStart = true;
  });
  afterAll(() => {
    ironProtocolTestOptions.quickStart = false;
  });

  it('has 8 bosses: Act pools 3 / 3 / 2, each with a valid signature Boss relic', () => {
    expect(BOSS_LIST.length).toBe(8);
    expect(new Set(BOSS_LIST.map((b) => b.spec.id)).size).toBe(8);
    expect(getBossPool(1).length).toBe(3);
    expect(getBossPool(2).length).toBe(3);
    expect(getBossPool(3).length).toBe(2);
    expect(BOSS_SIGNATURE_RELICS.length).toBe(8);
    const sigs = new Set<string>();
    for (const b of BOSS_LIST) {
      const relic = RELICS.find((r) => r.id === b.rewardRelic);
      expect(relic, b.spec.id).toBeDefined();
      expect(relic!.rarity).toBe('boss');
      expect(typeof relic!.description === 'string' ? relic!.description : relic!.description.en).toMatch(/but/);
      expect(RL_GLYPH[relic!.id], relic!.id).toBeTypeOf('number');
      sigs.add(relic!.id);
      for (const t of [b.spec.name, b.spec.subtitle, b.spec.tip]) {
        expect(typeof t === 'string' ? t : t.en.length && t.zh.length).toBeTruthy();
      }
    }
    expect(sigs.size).toBe(8);
  });

  it('draws one boss per Act from its pool and Endless avoids already-fought bosses', () => {
    for (let act = 1; act <= 3; act++) {
      const pool = getBossPool(act).map((b) => b.spec.id);
      const seen = new Set<string>();
      for (let s = 0; s < 40; s++) seen.add(drawActBoss(act, new DelphiRng(1000 + s)));
      expect([...seen].every((id) => pool.includes(id))).toBe(true);
      expect(seen.size).toBe(pool.length);
      expect(drawActBoss(act, new DelphiRng(77))).toBe(drawActBoss(act, new DelphiRng(77)));
    }
    // Endless Act 4 uses the Act 1 pool and skips the two Act 1 bosses already met
    const a1 = getBossPool(1).map((b) => b.spec.id);
    for (let s = 0; s < 10; s++) expect(drawActBoss(4, new DelphiRng(s), a1.slice(0, 2))).toBe(a1[2]);
    // Pool exhausted: repeats are allowed again
    expect(a1).toContain(drawActBoss(7, new DelphiRng(3), a1));
  });

  it('keeps every boss arena anchor reachable', () => {
    for (const boss of BOSS_LIST) {
      for (let s = 0; s < 6; s++) {
        const run = createFreshRunState();
        run.act = boss.spec.acts[0];
        const node: SectorNode = { id: 'b', act: run.act, floor: 11, col: 2, type: 'boss', nextIds: [], visited: false, bossId: boss.spec.id };
        const stage = generateRoguelikeStageForNode(run, node, new DelphiRng(4000 + s * 31), 2);
        const seen = reachable(stage.layer0, stage.layer1);
        for (const [ax, ay] of [[16, 27], ...boss.arena.anchors]) {
          expect(seen[ay * W2 + ax], `${boss.spec.id} seed ${s} anchor ${ax},${ay}`).toBe(1);
        }
        if (boss.arena.forceBiome === 'glacier_outpost') expect(stage.caption).toMatch(/GLACIER LEVIATHAN/);
      }
    }
  });

  for (const boss of BOSS_LIST) {
    const id = boss.spec.id;

    it(`${id}: fights ~1500 ticks through every phase, then dies into a won stage_out`, () => {
      const { engine, run } = startBoss(9100 + id.length, id);
      expect(engine.state).toBe('playing');
      expect(run.bosses.length).toBeGreaterThan(0);
      expect(run.bosses.every((bm) => bm.bossId === id)).toBe(true);
      expect(run.bosses[0].maxHp).toBe(boss.spec.baseHp);

      fight(engine, 700);
      expect(engine.state).toBe('playing');
      // Push every part into its last phase and keep fighting
      for (const bm of run.bosses) {
        const t = engine.tanks.find((x) => x.id === bm.tankId);
        if (t) t.armor = Math.max(1, Math.ceil(bm.maxHp * 0.3));
      }
      fight(engine, 800);
      expect(engine.state).toBe('playing');
      expect(run.bosses.length).toBeGreaterThan(0);
      // Twins enrage only when one falls (onPartKilled); everyone else has an HP-driven phase
      if (!boss.onPartKilled) expect(run.bosses.some((bm) => bm.phase >= 2 || bm.enraged)).toBe(true);
      // State stays JSON-serializable
      expect(JSON.parse(JSON.stringify(run)).bosses.length).toBe(run.bosses.length);

      const p = engine.tanks.find((t) => t.isPlayer)!;
      for (const bm of run.bosses.slice()) {
        const t = engine.tanks.find((x) => x.id === bm.tankId);
        if (!t) continue;
        bm.shield = undefined;
        t.invulnMs = 0;
        t.armor = 1;
        engine.damageTank(t, 1, 1, p.id);
      }
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
      expect(run.bosses.length).toBe(0);
      expect(engine.state).toBe('stage_out');
      expect(engine.stageOut?.won).toBe(true);
    });

    it(`${id}: is deterministic (same seed -> same sync hash)`, () => {
      const hashes: number[] = [];
      for (let k = 0; k < 2; k++) {
        const { engine } = startBoss(5150, id);
        fight(engine, 600);
        hashes.push(engine.computeSyncHash());
      }
      expect(hashes[0]).toBe(hashes[1]);
    });
  }

  it('boss mechanics: queen telegraphs then lays mines, crusher stuns on iron, hive hatches launch scouts', () => {
    // Minefield Queen: pattern preview lives in vars, then mines appear
    {
      const { engine, run } = startBoss(321, 'minefield_queen');
      const bm = run.bosses[0];
      let telegraphed = false;
      let mined = false;
      for (let i = 0; i < 600 && !mined; i++) {
        fight(engine, 1);
        if ((bm.vars?.patKind ?? -1) >= 0) telegraphed = true;
        mined = engine.mines.some((m) => !m.dead && m.ownerId === bm.tankId);
      }
      expect(telegraphed).toBe(true);
      expect(mined).toBe(true);
    }
    // Siege Crusher: a charge that ends on iron stuns it and drops its front plate
    {
      const { engine, run } = startBoss(322, 'siege_crusher');
      const bm = run.bosses[0];
      let stunned = false;
      for (let i = 0; i < 2500 && !stunned; i++) {
        fight(engine, 1);
        stunned = bm.vars?.mode === 4;
      }
      expect(stunned).toBe(true);
      const t = engine.tanks.find((x) => x.id === bm.tankId)!;
      fight(engine, 2);
      expect(t.auxItem).toBe(0);
    }
    // Hive Carrier: hatches launch scouts and regrow the shield while standing
    {
      const { engine, run } = startBoss(323, 'hive_carrier');
      const bm = run.bosses[0];
      expect(bm.generators!.length).toBe(3);
      const before = engine.tanks.filter((t) => !t.isPlayer).length;
      bm.shield!.layers = 0;
      fight(engine, 250);
      expect(bm.shield!.layers).toBeGreaterThan(0);
      expect(engine.tanks.filter((t) => !t.isPlayer && !run.bosses.some((b) => b.tankId === t.id)).length).toBeGreaterThan(before - 1);
      for (const g of bm.generators!) {
        g.alive = false;
        engine.map.set1(g.tx, g.ty, -1, false);
      }
      fight(engine, 2);
      expect(bm.phase).toBe(2);
      expect(bm.shield!.max).toBe(0);
    }
  });

  it('boss mechanics: leviathan freezes ground, mirror ace copies the main gun and spawns decoys', () => {
    {
      const { engine, run } = startBoss(324, 'glacier_leviathan');
      const countIce = () => {
        let n = 0;
        for (let i = 0; i < engine.map.layer0.length; i++) if (engine.map.layer0[i] >= 0 && engine.map.layer0[i] <= 3) n++;
        return n;
      };
      const ice0 = countIce();
      fight(engine, 900);
      expect(countIce()).toBeGreaterThan(ice0);
      expect(engine.tanks.find((t) => t.id === run.bosses[0].tankId)!.auxItem).toBe(1); // AmphiTank
    }
    {
      const { engine, run } = startBoss(325, 'mirror_ace');
      run.players['1'].mainGun = 'scatter';
      run.players['1'].mainLevel = 3;
      const bm = run.bosses[0];
      const boss = engine.tanks.find((t) => t.id === bm.tankId)!;
      const p = engine.tanks.find((t) => t.isPlayer)!;
      // Line the player up straight below the ace so it takes its shot
      boss.spawnAnimMs = 0;
      p.spawnAnimMs = 0;
      p.invulnMs = 999999;
      p.x = boss.x;
      p.y = boss.y + 8 * TILE_SIZE;
      bm.vars!.volleyMs = 0;
      const before = engine.bullets.filter((b) => b.ownerId === boss.id && b.weapon === WeaponType.Normal).length;
      for (let i = 0; i < 4; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
      const shells = engine.bullets.filter((b) => b.ownerId === boss.id && b.weapon === WeaponType.Normal).length - before;
      expect(shells).toBeGreaterThanOrEqual(5); // Scatter Lv3 = 5-shell fan
      const enemies = () => engine.tanks.filter((t) => !t.isPlayer && t.archetypeId === boss.archetypeId).length;
      const n0 = enemies();
      boss.armor = Math.floor(bm.maxHp * 0.6);
      fight(engine, 4);
      expect(bm.phase).toBe(2);
      expect(enemies()).toBe(n0 + 2);
    }
  });

  it('signature relics: crown mines, siege plow, glacier slow, mirror lens, twin coil', () => {
    const { engine, run } = startBoss(326, 'inferno_juggernaut');
    const b = run.players['1'];
    const p = engine.tanks.find((t) => t.isPlayer)!;
    for (const id of ['sig_queen_crown', 'sig_crusher_plow', 'sig_glacier_heart', 'sig_mirror_lens', 'sig_twin_coil']) {
      expect(grantRelicToBuild(b, id, true, run)).toBe(true);
    }

    // Queen's Crown: a mine ring forms within one cadence
    const mines0 = engine.mines.filter((m) => m.ownerId === p.id).length;
    fight(engine, 320);
    expect(engine.mines.filter((m) => m.ownerId === p.id).length).toBeGreaterThan(mines0);

    // Siege Plow: brick right in front of a moving player is smashed
    p.dir = Direction.Up;
    p.moving = true;
    p.spawnAnimMs = 0;
    const tx = Math.round(p.x / TILE_SIZE);
    const ty = Math.floor((p.y - 4) / TILE_SIZE);
    engine.map.set1(tx, ty, 24);
    engine.map.set1(tx + 1, ty, 24);
    const up = emptyInput();
    up.up = true;
    engine.stepFixedTick(FIXED_TICK_MS, up, emptyInput());
    engine.stepFixedTick(FIXED_TICK_MS, up, emptyInput());
    expect(engine.map.get1(tx, ty)).toBeLessThan(24);

    // Glacier Heart: player hits slow regular enemies (not bosses)
    const grunt = createEnemyTank(0, 200, 200, { seekFlagPct: 0, enemyAmmoPct: 100, enemyPowerBonus: 0, enemySpeedBonus: 0, aiDecisionPeriod: 50 }, engine.rng);
    grunt.armor = grunt.maxArmor = 5;
    grunt.spawnAnimMs = 0;
    engine.tanks.push(grunt);
    engine.damageTank(grunt, 1, 1, p.id);
    expect(grunt.slowed).toBe(true);

    // Mirror Lens: one extra Normal shell flies backward; Twin Coil: sub-weapon shots come in pairs
    engine.bullets = [];
    p.fireCooldownMs = 0;
    p.dir = Direction.Right;
    engine.tryFireWeapon(p, WeaponType.Normal);
    expect(engine.bullets.some((x) => x.ownerId === p.id && x.dir === Direction.Left)).toBe(true);
    engine.bullets = [];
    p.fireCooldownMs = 0;
    p.activeSlots = 0;
    p.specialAmmo = 5;
    p.specialWeapon = WeaponType.Rapid;
    engine.tryFireWeapon(p, WeaponType.Rapid);
    expect(engine.bullets.filter((x) => x.ownerId === p.id && x.weapon === WeaponType.Rapid).length).toBeGreaterThanOrEqual(2);
  });
});
