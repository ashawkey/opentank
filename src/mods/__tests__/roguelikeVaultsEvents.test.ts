import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CookieType, FIXED_TICK_MS, MAP_COLS, MAP_ROWS, PLAY_COLS, PLAY_ROWS, TILE_SIZE } from '../../data/constants';
import { BattleManager, ROGUELIKE_BATTLE_ID } from '../../data/battleManager';
import { MAP_TEMPLATES, generateEnhancedRandomStage } from '../../data/randomMapGenerator';
import type { BiomeId } from '../../data/mapgen/types';
import { GameEngine } from '../../engine/gameEngine';
import { DelphiRng } from '../../engine/rng';
import { emptyInput } from '../../input/inputManager';
import { ModHost } from '../modHost';
import { ironProtocolMod, ironProtocolTestOptions } from '../builtin/roguelike';
import { CHAIN_FLAGS, chainKey } from '../builtin/roguelike/content/events/chains';
import { FIELD_EVENTS, drawFieldEvent } from '../builtin/roguelike/content/events';
import { NOTHING_TO_TRADE } from '../builtin/roguelike/content/events/helpers';
import { CRATE_REPAIR, placeVaultLoot } from '../builtin/roguelike/content/vaultCrates';
import { VAULT_VARIANTS, drawVaultVariant } from '../builtin/roguelike/content/vaults';
import { RELICS, getRelicDef } from '../builtin/roguelike/content/relics';
import { SUB_MORTAR, ammoScavengerKillsPerRound } from '../builtin/roguelike/content/weapons';
import { BOSS_CANNON_COOLDOWN_MS, bossCannon } from '../builtin/roguelike/content/bosses/common';
import { createFreshRunState, getRunState, grantRelicToBuild, MAX_SHIELD_LAYERS, syncBuildCapacities } from '../builtin/roguelike/state';
import { getEligibleRelics, getEventChoiceBlock, resolveFieldEventChoice } from '../builtin/roguelike/systems/lootSystem';
import { settleExpiredChains } from '../builtin/roguelike/systems/chainSystem';
import { generateRoguelikeStageForNode } from '../builtin/roguelike/systems/stageSystem';
import type { RunState, SectorNode } from '../builtin/roguelike/types';

const W2 = PLAY_COLS - 1;
const ALL_BIOMES: BiomeId[] = [
  'classic_brickyard', 'iron_foundry', 'overgrown_ruins', 'river_delta', 'glacier_outpost',
  'scorched_wasteland', 'desert_dunes', 'emerald_jungle', 'crystal_sanctum', 'steel_citadel',
];

/** 2x2 reachability from the Flag apron on a stage (playable coords): water / iron / crystal block */
function stageReach(layer0: Int16Array, layer1: Int16Array): Uint8Array {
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

/** Same reachability on the live engine map (internal coords), for a non-amphibious tank */
function engineReach(engine: GameEngine): (tx: number, ty: number) => boolean {
  const map = engine.map;
  const pass = (x: number, y: number) => {
    for (let dy = 0; dy <= 1; dy++) {
      for (let dx = 0; dx <= 1; dx++) {
        const t0 = map.get0(x + dx, y + dy);
        if (map.get1(x + dx, y + dy) >= 56 || (t0 >= 4 && t0 <= 7)) return false;
      }
    }
    return true;
  };
  const seen = new Uint8Array(MAP_COLS * MAP_ROWS);
  const q: [number, number][] = [[20, 26]];
  seen[26 * MAP_COLS + 20] = 1;
  while (q.length) {
    const [x, y] = q.pop()!;
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 1 || ny < 1 || nx > MAP_COLS - 3 || ny > MAP_ROWS - 3 || seen[ny * MAP_COLS + nx] || !pass(nx, ny)) continue;
      seen[ny * MAP_COLS + nx] = 1;
      q.push([nx, ny]);
    }
  }
  return (tx, ty) => seen[ty * MAP_COLS + tx] === 1;
}

function bootRoguelike(seed: number) {
  const engine = new GameEngine([], {}, seed);
  engine.setBattle(new BattleManager().getBattle(ROGUELIKE_BATTLE_ID)!);
  new ModHost(engine).register(ironProtocolMod, { defaultEnabled: true });
  engine.startNewGame(false);
  return engine;
}

function step(engine: GameEngine, n: number, keepAlive = true): void {
  for (let i = 0; i < n; i++) {
    if (keepAlive) {
      for (const t of engine.tanks) if (t.isPlayer && !t.dead) t.invulnMs = Math.max(t.invulnMs, 200);
    }
    engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
  }
}

/** Starts a vault battle of the given variant in the given Act */
function startVault(engine: GameEngine, variantId: string, act: number): RunState {
  const run = getRunState(engine);
  run.act = act;
  run.phase = 'in_battle';
  const node = run.sectorMap!.nodes[0];
  node.type = 'vault';
  node.envTag = variantId;
  run.currentNodeId = node.id;
  run.battleNodeType = 'vault';
  engine.beginStage(true);
  step(engine, 140);
  return run;
}

describe('Iron Protocol treasure vault variants', () => {
  beforeAll(() => {
    ironProtocolTestOptions.quickStart = true;
  });
  afterAll(() => {
    ironProtocolTestOptions.quickStart = false;
  });

  it('draws every variant (respecting minAct) without central_vault dominating', () => {
    const rng = new DelphiRng(77);
    for (const act of [1, 2, 3]) {
      const counts: Record<string, number> = {};
      for (let i = 0; i < 3000; i++) {
        const id = drawVaultVariant(act, rng);
        counts[id] = (counts[id] ?? 0) + 1;
      }
      for (const v of VAULT_VARIANTS) {
        if ((v.minAct ?? 1) > act) expect(counts[v.id] ?? 0, v.id).toBe(0);
        else expect(counts[v.id] ?? 0, v.id).toBeGreaterThan(200);
      }
      expect(counts.central_vault / 3000).toBeLessThan(0.3);
    }
  });

  it('keeps every variant valid on every template / biome it can draw (anchors reachable)', () => {
    let seed = 1;
    for (const v of VAULT_VARIANTS) {
      const exclude = v.excludeTags ?? ['dig'];
      const templates = MAP_TEMPLATES.filter((t) => !exclude.some((tag) => t.tags.includes(tag)));
      expect(templates.length).toBeGreaterThan(5);
      templates.forEach((t, ti) => {
        for (const k of [0, 1]) {
          const rng = new DelphiRng(seed++);
          const result = generateEnhancedRandomStage(10 + ti, rng, {
            difficulty: 2 + k * 2,
            forceBiome: ALL_BIOMES[(ti * 3 + k * 5) % ALL_BIOMES.length],
            forceTemplate: t.id,
            excludeTags: exclude,
            extraAnchors: v.anchors,
            reserveRects: v.reserveRects,
          });
          v.build(result.stage, rng);
          const seen = stageReach(result.stage.layer0, result.stage.layer1);
          for (const [ax, ay] of [[16, 27], [0, 0], [38, 0], ...v.anchors]) {
            expect(seen[ay * W2 + ax], `${v.id} on ${t.id}: anchor ${ax},${ay}`).toBe(1);
          }
        }
      });
    }
  });

  it('generates each variant through the stage system for several seeds and Acts', () => {
    for (const v of VAULT_VARIANTS) {
      for (const act of [1, 2, 3]) {
        if ((v.minAct ?? 1) > act) continue;
        for (const seed of [11, 222, 3333]) {
          const run = createFreshRunState();
          run.act = act;
          const node: SectorNode = { id: 'v', act, floor: 5, col: 2, type: 'vault', nextIds: [], visited: false, envTag: v.id };
          const stage = generateRoguelikeStageForNode(run, node, new DelphiRng(seed + act), 2);
          expect(stage.caption.toUpperCase()).toContain(typeof v.name === 'string' ? v.name.toUpperCase() : v.name.en.toUpperCase());
          const seen = stageReach(stage.layer0, stage.layer1);
          for (const [ax, ay] of v.anchors) expect(seen[ay * W2 + ax], `${v.id} act ${act} seed ${seed}`).toBe(1);
        }
      }
    }
  });

  it('populates and ticks every variant in a real engine with all treasure reachable', () => {
    for (const v of VAULT_VARIANTS) {
      const engine = bootRoguelike(900 + v.id.length);
      for (const act of [1, 2, 3]) {
        if ((v.minAct ?? 1) > act) continue;
        const run = startVault(engine, v.id, act);
        expect(engine.state, v.id).toBe('playing');
        expect(run.battleNodeType).toBe('vault');
        expect(run.vault).toBeDefined();
        const treasure = engine.cookies.filter((c) => !c.dead);
        expect(treasure.length, v.id).toBeGreaterThanOrEqual(5);
        // Balance rule: every vault has at most 1 typed treasure crate (relic / repair / gold, custom-drawn); all other cookies are score cookies
        const crateIds = new Set(Object.keys(run.vault!.crates));
        expect(crateIds.size, `${v.id} act ${act} crate count`).toBeLessThanOrEqual(1);
        const allowedKinds = new Set(['relic', 'repair', 'gold']);
        const scoreTypes = new Set([CookieType.Score200, CookieType.Score500, CookieType.Score1000, CookieType.Score2000]);
        for (const c of treasure) {
          const kind = run.vault!.crates[String(c.id)];
          if (kind) {
            expect(allowedKinds.has(kind), `${v.id} act ${act} crate kind ${kind}`).toBe(true);
            expect(c.hideSprite, `${v.id} act ${act} crate hideSprite`).toBe(true);
          } else {
            expect(scoreTypes.has(c.cookieType), `${v.id} act ${act} non-crate cookie ${c.cookieType}`).toBe(true);
          }
        }

        if (v.id === 'sealed_vault') {
          // Sealed: the iron shell holds until the lock pylons fall, then the treasure opens up
          expect(run.vault!.pylons!.length).toBe(3);
          const inside = treasure[0];
          expect(engineReach(engine)(Math.round(inside.targetX / TILE_SIZE), Math.round(inside.targetY / TILE_SIZE))).toBe(false);
          // Shoot a ring wall with AP: it is patched back while sealed
          engine.map.set1(16, 10, -1, false);
          step(engine, 1);
          expect(engine.map.get1(16, 10)).toBeGreaterThanOrEqual(56);
          for (const p of run.vault!.pylons!) engine.map.fillRect1(p.tx, p.ty, 2, 2, -1, false);
          step(engine, 2);
          expect(run.vault!.vars.sealed).toBe(0);
          expect(run.vault!.pylons!.every((p) => !p.alive)).toBe(true);
        }
        if (v.id === 'scattered_caches') {
          expect(treasure.length).toBeGreaterThanOrEqual(6);
          expect(treasure.length).toBeLessThanOrEqual(8);
          expect(run.vault!.vars.hunt).toBe(1);
        }
        if (v.id === 'guarded_vault') {
          const gid = run.vault!.vars.guardian;
          expect(run.elites.some((e) => e.tankId === gid)).toBe(true);
        }
        if (v.id === 'minefield_vault') {
          const enemyMines = engine.mines.filter((m) => !m.dead && m.team === 0);
          expect(enemyMines.length).toBeGreaterThanOrEqual(15);
          // Treasures are scattered across the battlefield rather than clumped in one central box
          const xs = treasure.map((c) => c.targetX / TILE_SIZE);
          expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThanOrEqual(10);
        }

        const reach = engineReach(engine);
        for (const c of engine.cookies.filter((x) => !x.dead)) {
          expect(reach(Math.round(c.targetX / TILE_SIZE), Math.round(c.targetY / TILE_SIZE)), `${v.id} act ${act} cookie`).toBe(true);
        }
        step(engine, 500);
        expect(run.active).toBe(true);
      }
    }
  });

  it('guardian kill drops no extra vault crate (elites keep normal battlefield drops), relic crate grants draft, repair crate heals 4 hull', () => {
    const engine = bootRoguelike(4545);
    const run = startVault(engine, 'guarded_vault', 1);
    const guardian = engine.tanks.find((t) => t.id === run.vault!.vars.guardian)!;
    const cratesBefore = { ...run.vault!.crates };
    guardian.invulnMs = 0;
    engine.damageTank(guardian, guardian.armor + 10, 1, engine.tanks.find((t) => t.isPlayer)!.id, true);
    step(engine, 200);
    expect(run.vault!.vars.guardian).toBe(0);
    // No extra vault crate is spawned on guardian death
    expect(Object.keys(run.vault!.crates).length).toBeLessThanOrEqual(Object.keys(cratesBefore).length);

    // Fresh relic crate under the player's tank: collected after the 1.5s cookie grace
    const p = engine.tanks.find((t) => t.isPlayer && !t.dead)!;
    const before = run.bonusDrafts ?? 0;
    const crateIds = new Set(Object.keys(run.vault!.crates));
    placeVaultLoot(engine, run, Math.round(p.x / TILE_SIZE) - 1, Math.round(p.y / TILE_SIZE) - 1, 'relic');
    const newId = Object.keys(run.vault!.crates).find((id) => !crateIds.has(id))!;
    expect(newId).toBeDefined();
    for (let i = 0; i < 120 && run.vault!.crates[newId]; i++) {
      p.x = engine.cookies.find((c) => String(c.id) === newId)?.targetX ?? p.x;
      p.y = engine.cookies.find((c) => String(c.id) === newId)?.targetY ?? p.y;
      p.speed = 0;
      step(engine, 1);
    }
    expect(run.vault!.crates[newId]).toBeUndefined();
    expect(run.bonusDrafts).toBe(before + 1);

    // Repair crate heals 4 Hull
    expect(CRATE_REPAIR).toBe(4);
    p.maxArmor = 10;
    run.players['1'].maxHull = 10;
    run.players['1'].hullMaxBonus += 10 - run.players['1'].maxHull;
    p.armor = 2;
    run.players['1'].hull = 2;
    const ids2 = new Set(Object.keys(run.vault!.crates));
    placeVaultLoot(engine, run, Math.round(p.x / TILE_SIZE) - 1, Math.round(p.y / TILE_SIZE) - 1, 'repair');
    const repairId = Object.keys(run.vault!.crates).find((id) => !ids2.has(id))!;
    for (let i = 0; i < 120 && run.vault!.crates[repairId]; i++) {
      p.x = engine.cookies.find((c) => String(c.id) === repairId)?.targetX ?? p.x;
      p.y = engine.cookies.find((c) => String(c.id) === repairId)?.targetY ?? p.y;
      p.speed = 0;
      step(engine, 1);
    }
    expect(run.vault!.crates[repairId]).toBeUndefined();
    expect(p.armor).toBe(6);

    // Ammo Scavenger is kill-credit based (per-weapon cost), not a flat +1 ammo per kill; bossCannon enforces minimum cooldown
    expect(getRelicDef('ammo_scavenger')?.modifiers).toBeUndefined();
    expect(ammoScavengerKillsPerRound(SUB_MORTAR, 1)).toBeGreaterThanOrEqual(10);
    const enemy = engine.tanks.find((t) => !t.isPlayer && !t.dead);
    if (enemy) {
      enemy.fireCooldownMs = 0;
      bossCannon(engine, enemy, 100);
      expect(enemy.fireCooldownMs).toBeGreaterThanOrEqual(BOSS_CANNON_COOLDOWN_MS);
    }

    // Elite Ambush node: killing an elite still drops a normal battlefield cookie
    const node = run.sectorMap!.nodes[0];
    node.type = 'elite';
    run.battleNodeType = 'elite';
    engine.beginStage(true);
    step(engine, 140);
    engine.cookies = [];
    const eliteMeta = run.elites[0];
    expect(eliteMeta).toBeDefined();
    const eliteTank = engine.tanks.find((t) => t.id === eliteMeta.tankId)!;
    const player = engine.tanks.find((t) => t.isPlayer && !t.dead)!;
    eliteMeta.shield = undefined;
    eliteTank.invulnMs = 0;
    engine.damageTank(eliteTank, eliteTank.armor + 10, 1, player.id, true);
    expect(engine.cookies.length).toBeGreaterThanOrEqual(1);
  });

  it('clears player mine-slow after a level-scaled duration (L1=10s, L2=15s, L3=20s) and avoids Reware SFX on vault crate pickup', () => {
    const sfxCalls: { name: string; vol?: number }[] = [];
    const engine = new GameEngine([], { onPlaySfx: (name, vol) => sfxCalls.push({ name, vol }) }, 5151);
    engine.setBattle(new BattleManager().getBattle(ROGUELIKE_BATTLE_ID)!);
    new ModHost(engine).register(ironProtocolMod, { defaultEnabled: true });
    engine.startNewGame(false);
    const run = startVault(engine, 'minefield_vault', 1);

    // Picking up a vault crate plays GetCookie, not the loud Reware gong
    const p = engine.tanks.find((t) => t.isPlayer && !t.dead)!;
    const beforeIds = new Set(Object.keys(run.vault!.crates));
    placeVaultLoot(engine, run, Math.round(p.x / TILE_SIZE) - 1, Math.round(p.y / TILE_SIZE) - 1, 'gold');
    const crateId = Object.keys(run.vault!.crates).find((id) => !beforeIds.has(id))!;
    sfxCalls.length = 0;
    for (let i = 0; i < 120 && run.vault!.crates[crateId]; i++) {
      const c = engine.cookies.find((x) => String(x.id) === crateId);
      if (c) {
        p.x = c.targetX;
        p.y = c.targetY;
      }
      p.speed = 0;
      step(engine, 1);
    }
    expect(run.vault!.crates[crateId]).toBeUndefined();
    expect(sfxCalls.some((s) => s.name === 'Reware')).toBe(false);
    expect(sfxCalls.some((s) => s.name === 'GetCookie')).toBe(true);

    // Timed mine slow: L1=10s, L2=15s, L3=20s (enemies frozen and base invulnerable, so the battle lasts ~45s)
    const cases: [number, number][] = [
      [1, 10000],
      [2, 15000],
      [3, 20000],
    ];
    engine.flag.invulnMs = 1e9;
    engine.holdEnemyMs = 1e9;
    for (const [level, expectedMs] of cases) {
      engine.bullets = [];
      const tank = engine.tanks.find((t) => t.isPlayer && !t.dead)!;
      tank.slowed = false;
      tank.invulnMs = 0;
      tank.armor = tank.maxArmor;
      run.players['1'].mineSlowMs = 0;
      engine.mines = [
        {
          id: 990000 + level,
          tileX: Math.round(tank.x / TILE_SIZE),
          tileY: Math.round(tank.y / TILE_SIZE),
          x: tank.x + 8,
          y: tank.y + 8,
          team: 0,
          ownerId: 0,
          level,
          life: 3,
          armMs: 0,
          alpha: 1,
          animPhase: 0,
          dead: false,
        },
      ];
      // Step without keepAlive invuln so the mine applies slow; keep tank alive if L2/L3 launches it
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
      // Wait for landing if airborne (L2/L3)
      for (let i = 0; i < 120 && tank.dead; i++) {
        tank.armor = tank.maxArmor;
        engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
      }
      expect(tank.slowed, `mine L${level} should slow player`).toBe(true);
      expect(run.players['1'].mineSlowMs, `mine L${level} slow duration`).toBeGreaterThan(expectedMs - 1000);
      expect(run.players['1'].mineSlowMs, `mine L${level} slow duration`).toBeLessThanOrEqual(expectedMs);

      // Halfway through: still slowed
      step(engine, Math.floor(expectedMs / 2 / FIXED_TICK_MS));
      expect(tank.slowed, `mine L${level} still slowed at halfway`).toBe(true);

      // After full duration: slow clears automatically
      step(engine, Math.ceil((expectedMs / 2 + 200) / FIXED_TICK_MS));
      expect(tank.slowed, `mine L${level} slow should clear after ${expectedMs}ms`).toBe(false);
    }
  });
});

describe('Iron Protocol field events', () => {
  type Setup = { name: string; make: () => RunState };
  const setups: Setup[] = [
    { name: 'fresh vanguard', make: () => createFreshRunState('vanguard', 0) },
    {
      name: '0 gold',
      make: () => {
        const r = createFreshRunState('sapper', 0);
        r.players['1'].gold = 0;
        return r;
      },
    },
    {
      name: '2 max hull',
      make: () => {
        const r = createFreshRunState('pyromancer', 0);
        const b = r.players['1'];
        b.hullMaxBonus = 2 - b.maxHull;
        syncBuildCapacities(b);
        b.hull = b.maxHull;
        r.players['1'].gold = 500;
        return r;
      },
    },
    {
      name: 'shield cap',
      make: () => {
        const r = createFreshRunState('amphibian', 0);
        const b = r.players['1'];
        b.shieldMaxBonus = 10;
        syncBuildCapacities(b);
        b.gold = 500;
        return r;
      },
    },
    {
      name: 'cursed + stackable relics',
      make: () => {
        const r = createFreshRunState('bastion', 0);
        const b = r.players['1'];
        grantRelicToBuild(b, 'cursed_rusted_hull', true, r);
        grantRelicToBuild(b, 'turbo_tracks', true, r);
        grantRelicToBuild(b, 'reactive_armor', true, r);
        grantRelicToBuild(b, 'autoloader', true, r);
        b.gold = 300;
        return r;
      },
    },
    {
      name: 'co-op',
      make: () => {
        const r = createFreshRunState('vanguard', 0);
        r.playerCount = 2;
        r.players['2'].gold = 0;
        return r;
      },
    },
    {
      name: 'co-op, partner shield-capped',
      make: () => {
        const r = createFreshRunState('bastion', 0);
        r.playerCount = 2;
        r.players['1'].gold = 400;
        r.players['2'].shieldMaxBonus = 10;
        syncBuildCapacities(r.players['2']);
        return r;
      },
    },
  ];

  it('grows the pool to 69 unique events with bilingual text and ~3 choices each', () => {
    expect(FIELD_EVENTS.length).toBe(69);
    expect(new Set(FIELD_EVENTS.map((e) => e.id)).size).toBe(69);
    for (const e of FIELD_EVENTS) {
      for (const t of [e.title, e.body]) {
        expect(typeof t === 'string' ? t : t.en, e.id).not.toBe('');
        expect(typeof t === 'string' ? t : t.zh, e.id).not.toBe('');
      }
      expect(e.choices.length, e.id).toBeGreaterThanOrEqual(2);
      expect(e.choices.length, e.id).toBeLessThanOrEqual(4);
      expect(new Set(e.choices.map((c) => c.id)).size).toBe(e.choices.length);
    }
  });

  it('resolves every choice under many build states; unaffordable / ineligible choices are blocked, never silently failing', () => {
    let seed = 1;
    for (const setup of setups) {
      for (const ev of FIELD_EVENTS) {
        for (const ch of ev.choices) {
          const run = setup.make();
          for (const pn of run.playerCount === 2 ? ([1, 2] as const) : ([1] as const)) {
            // Chain follow-ups: give this player the pending pay-off
            for (const k of Object.values(CHAIN_FLAGS)) run.eventFlags = { ...(run.eventFlags ?? {}), [chainKey(k, 1)]: 1 };
            const b = run.players[pn === 1 ? '1' : '2'];
            const block = getEventChoiceBlock(b, ch, run);
            const rng = new DelphiRng(seed++);
            const out = resolveFieldEventChoice(run, ev.id, ch.id, rng, pn);
            const where = `${setup.name} / P${pn} / ${ev.id}.${ch.id}`;
            expect(out.en.length, where).toBeGreaterThan(0);
            expect(out.zh.length, where).toBeGreaterThan(0);
            expect(b.hull, where).toBeGreaterThanOrEqual(1);
            expect(b.maxHull, where).toBeGreaterThanOrEqual(1);
            expect(run.flagMaxHp, where).toBeGreaterThanOrEqual(1);
            if (!block) {
              expect(out.en, where).not.toMatch(/Not enough Gold/);
              expect(out, where).not.toEqual(NOTHING_TO_TRADE);
            }
            if (block) {
              expect(block.en.length, where).toBeGreaterThan(0);
              expect(block.zh.length, where).toBeGreaterThan(0);
            }
          }
        }
      }
    }
  });

  it('gates chassis, co-op, relic and cost choices via getEventChoiceBlock', () => {
    const byId = (e: string, c: string) => FIELD_EVENTS.find((x) => x.id === e)!.choices.find((x) => x.id === c)!;
    const solo = createFreshRunState('vanguard', 0);
    const vb = solo.players['1'];
    expect(getEventChoiceBlock(vb, byId('napalm_refinery', 'pyro_brew'), solo)).not.toBeNull();
    expect(getEventChoiceBlock(vb, byId('proving_ground', 'vanguard_drill'), solo)).toBeNull();
    expect(getEventChoiceBlock(vb, byId('field_triage', 'donate_hull'), solo)).not.toBeNull();
    expect(getEventChoiceBlock(vb, byId('purification_shrine', 'purge_gold'), solo)).not.toBeNull();
    vb.gold = 0;
    expect(getEventChoiceBlock(vb, byId('bounty_board', 'post_big'), solo)).not.toBeNull();

    const pyro = createFreshRunState('pyromancer', 0);
    expect(getEventChoiceBlock(pyro.players['1'], byId('napalm_refinery', 'pyro_brew'), pyro)).toBeNull();
    const skiff = createFreshRunState('amphibian', 0);
    expect(getEventChoiceBlock(skiff.players['1'], byId('flooded_dock', 'skiff_dive'), skiff)).toBeNull();

    // Purging a curse removes it and pays out
    const cursed = createFreshRunState('vanguard', 0);
    const cb = cursed.players['1'];
    grantRelicToBuild(cb, 'cursed_gamblers_die', true, cursed);
    expect(getEventChoiceBlock(cb, byId('purification_shrine', 'purge_gold'), cursed)).toBeNull();
    const gold = cb.gold;
    resolveFieldEventChoice(cursed, 'purification_shrine', 'purge_gold', new DelphiRng(5));
    expect(cb.relics['cursed_gamblers_die']).toBeUndefined();
    expect(cb.gold).toBe(gold + 60);

    // Co-op donation heals the partner
    const coop = createFreshRunState('vanguard', 0);
    coop.playerCount = 2;
    coop.players['2'].hull = 1;
    resolveFieldEventChoice(coop, 'field_triage', 'donate_hull', new DelphiRng(6), 1);
    expect(coop.players['2'].hull).toBe(4);

    // Chain pay-offs belong to the investor only
    coop.players['1'].gold = 100;
    resolveFieldEventChoice(coop, 'bounty_board', 'post_small', new DelphiRng(7), 1);
    const collect = byId('bounty_collected', 'collect');
    expect(getEventChoiceBlock(coop.players['1'], collect, coop)).toBeNull();
    expect(getEventChoiceBlock(coop.players['2'], collect, coop)).not.toBeNull();
    const g1 = coop.players['1'].gold;
    resolveFieldEventChoice(coop, 'bounty_collected', 'collect', new DelphiRng(8), 1);
    expect(coop.players['1'].gold).toBe(g1 + 60);
  });

  it('drawFieldEvent never repeats until the pool is exhausted and respects Acts and chain availability', () => {
    for (const act of [1, 2, 3]) {
      const run = createFreshRunState('vanguard', 0);
      run.act = act;
      const eligible = FIELD_EVENTS.filter((e) => (!e.acts || e.acts.includes(act as 1 | 2 | 3)) && (!e.available || e.available(run)));
      const rng = new DelphiRng(1000 + act);
      const drawn: string[] = [];
      for (let i = 0; i < eligible.length; i++) drawn.push(drawFieldEvent(run, rng));
      expect(new Set(drawn).size).toBe(eligible.length);
      for (const id of drawn) {
        const e = FIELD_EVENTS.find((x) => x.id === id)!;
        if (e.acts) expect(e.acts).toContain(act);
        // Fresh solo run: no chain follow-ups, no co-op events
        expect([
          'scouts_return',
          'bounty_collected',
          'cache_recovered',
          'engineer_workshop',
          'relay_convoy',
          'freed_crew',
          'ledger_debt',
          'strike_order',
          'field_triage',
          'pooled_purchase',
        ]).not.toContain(id);
      }
      // Pool exhausted: repeats are allowed again (still eligible ones only)
      const next = drawFieldEvent(run, rng);
      expect(eligible.map((e) => e.id)).toContain(next);
    }

    // Setting a chain flag unlocks its follow-up (and retires the opener)
    const run = createFreshRunState('vanguard', 0);
    run.eventFlags = { [chainKey(CHAIN_FLAGS.scout, 1)]: 1 };
    const rng = new DelphiRng(42);
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) seen.add(drawFieldEvent(run, rng));
    expect(seen.has('scouts_return')).toBe(true);
    expect(seen.has('stranded_scout')).toBe(false);

    // Co-op runs can draw co-op events
    const coop = createFreshRunState('vanguard', 0);
    coop.playerCount = 2;
    const crng = new DelphiRng(43);
    const cseen = new Set<string>();
    for (let i = 0; i < 40; i++) cseen.add(drawFieldEvent(coop, crng));
    expect(cseen.has('field_triage')).toBe(true);
  });

  it('ramps chain follow-up weight with each eligible draw', () => {
    const rate = (waits: number) => {
      let hits = 0;
      for (let i = 0; i < 200; i++) {
        const run = createFreshRunState('vanguard', 0);
        const key = chainKey(CHAIN_FLAGS.scout, 1);
        run.eventFlags = { [key]: 1 };
        run.chainWaits = { [key]: waits };
        run.chainOpenedAct = { [key]: 1 };
        if (drawFieldEvent(run, new DelphiRng(10000 + i), undefined, 1) === 'scouts_return') hits++;
      }
      return hits / 200;
    };
    const low = rate(0);
    const high = rate(10);
    expect(high).toBeGreaterThan(low);
    expect(high).toBeGreaterThan(0.4);
    expect(high).toBeLessThan(1);
  });

  it('keeps a promise across the next Act and settles it before Act 3', () => {
    const run = createFreshRunState('vanguard', 0);
    run.act = 1;
    const key = chainKey(CHAIN_FLAGS.scout, 1);
    run.eventFlags = { [key]: 1 };
    run.chainOpenedAct = { [key]: 1 };
    run.chainWaits = { [key]: 3 };
    const gold = run.players['1'].gold;
    settleExpiredChains(run, new DelphiRng(1), 2);
    expect(run.eventFlags?.[key]).toBe(1);
    expect(run.chainNotices).toBeUndefined();
    settleExpiredChains(run, new DelphiRng(2), 3);
    expect(run.eventFlags?.[key]).toBe(-1);
    expect(run.players['1'].gold).toBe(gold + 45);
    expect(run.chainNotices?.[0]?.playerNum).toBe(1);
  });

  it('keeps event-exclusive relics out of the random relic pool but lets events grant them', () => {
    const run = createFreshRunState('vanguard', 0);
    const build = run.players['1'];
    const exclusive = RELICS.filter((r) => r.eventOnly);
    expect(exclusive.length).toBe(12);
    for (const r of exclusive) {
      expect(getEligibleRelics(build, [r.rarity], run).some((x) => x.id === r.id), r.id).toBe(false);
    }
    resolveFieldEventChoice(run, 'courier_wreck', 'take_beacon', new DelphiRng(3));
    expect(build.relics['courier_beacon']).toBe(1);
  });

  it('applies event-resolution relics after the chosen outcome', () => {
    const run = createFreshRunState('vanguard', 0);
    const build = run.players['1'];
    grantRelicToBuild(build, 'courier_beacon', true, run);
    const before = build.gold;
    resolveFieldEventChoice(run, 'courier_wreck', 'take_dispatch', new DelphiRng(4));
    expect(build.gold).toBe(before + 35 + 15);
  });

  it('gates secret-chassis exclusive events to runs deploying those chassis', () => {
    const bbEv = FIELD_EVENTS.find((e) => e.id === 'blackbox_archive')!;
    const revEv = FIELD_EVENTS.find((e) => e.id === 'revenant_forge')!;
    const vanRun = createFreshRunState('vanguard', 0);
    const bbRun = createFreshRunState('blackbox', 0);
    const revRun = createFreshRunState('revenant', 0);

    expect(bbEv.available?.(vanRun, 1)).toBe(false);
    expect(revEv.available?.(vanRun, 1)).toBe(false);
    expect(bbEv.available?.(bbRun, 1)).toBe(true);
    expect(revEv.available?.(revRun, 1)).toBe(true);

    // Blackbox-00: download Tactical Blueprint + 40G
    const bbGold0 = bbRun.players['1'].gold;
    resolveFieldEventChoice(bbRun, 'blackbox_archive', 'bb_blueprint', new DelphiRng(7));
    expect(bbRun.players['1'].relics['tactical_blueprint']).toBe(1);
    expect(bbRun.players['1'].gold).toBe(bbGold0 + 40);

    // Bloodpact Husk: drink from Curseforge gains a Cursed relic and heals 2 Hull
    revRun.players['1'].hull = 3;
    resolveFieldEventChoice(revRun, 'revenant_forge', 'rev_embrace_curse', new DelphiRng(8));
    expect(revRun.players['1'].hull).toBeGreaterThanOrEqual(5);
    const cursedOwned = Object.keys(revRun.players['1'].relics).some(
      (id) => RELICS.find((r) => r.id === id)?.rarity === 'cursed'
    );
    expect(cursedOwned).toBe(true);

    // Chameleon-X secret unlock lab requires >= 2 weapon swaps; exclusive chamber gated to chameleon
    const labEv = FIELD_EVENTS.find((e) => e.id === 'chameleon_lab')!;
    const chamEv = FIELD_EVENTS.find((e) => e.id === 'chameleon_chamber')!;
    const chamRun = createFreshRunState('chameleon', 0);
    expect(labEv.available?.(vanRun, 1)).toBe(false);
    vanRun.stats.weaponSwaps = 2;
    expect(labEv.available?.(vanRun, 1)).toBe(true);
    resolveFieldEventChoice(vanRun, 'chameleon_lab', 'sync_mimic', new DelphiRng(9));
    expect(vanRun.players['1'].relics['mimic_core']).toBe(1);
    expect(chamEv.available?.(vanRun, 1)).toBe(false);
    expect(chamEv.available?.(chamRun, 1)).toBe(true);
  });
});
