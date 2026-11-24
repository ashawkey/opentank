import { describe, it, expect } from 'vitest';
import {
  BiomeId,
  EnvVariantId,
  LayoutArchetypeId,
  generateEnhancedRandomStage,
} from '../randomMapGenerator';
import { PLAY_COLS, PLAY_ROWS } from '../constants';
import { DelphiRng } from '../../engine/rng';

function isHardPassable2x2(layer0: Int16Array, layer1: Int16Array, tx: number, ty: number): boolean {
  if (tx < 0 || tx > PLAY_COLS - 2 || ty < 0 || ty > PLAY_ROWS - 2) return false;
  for (let dy = 0; dy <= 1; dy++) {
    for (let dx = 0; dx <= 1; dx++) {
      const idx = (ty + dy) * PLAY_COLS + (tx + dx);
      if (layer0[idx] >= 4 && layer0[idx] <= 7) return false; // water
      if (layer1[idx] >= 56) return false; // iron / crystal
    }
  }
  return true;
}

function bfsReachable2x2(layer0: Int16Array, layer1: Int16Array, sx: number, sy: number): Uint8Array {
  const w = PLAY_COLS - 1;
  const h = PLAY_ROWS - 1;
  const visited = new Uint8Array(w * h);
  if (!isHardPassable2x2(layer0, layer1, sx, sy)) return visited;
  const q: [number, number][] = [[sx, sy]];
  visited[sy * w + sx] = 1;
  const dirs = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
  while (q.length > 0) {
    const [cx, cy] = q.shift()!;
    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
      const idx = ny * w + nx;
      if (visited[idx]) continue;
      if (!isHardPassable2x2(layer0, layer1, nx, ny)) continue;
      visited[idx] = 1;
      q.push([nx, ny]);
    }
  }
  return visited;
}

describe('Enhanced Procedural Map & Encounter Generator', () => {
  it('is 100% deterministic for identical (seed, stageNumber, difficulty)', () => {
    const r1 = generateEnhancedRandomStage(7, new DelphiRng(0x5eed1234), { difficulty: 3 });
    const r2 = generateEnhancedRandomStage(7, new DelphiRng(0x5eed1234), { difficulty: 3 });

    expect(r1.meta).toEqual(r2.meta);
    expect(r1.stage.caption).toBe(r2.stage.caption);
    expect(r1.stage.bgBitmap).toBe(r2.stage.bgBitmap);
    expect(r1.stage.siBitmap).toBe(r2.stage.siBitmap);
    expect(r1.stage.enemyAppearMax).toBe(r2.stage.enemyAppearMax);
    expect(r1.stage.enemyCounts).toEqual(r2.stage.enemyCounts);
    expect(Array.from(r1.stage.layer0)).toEqual(Array.from(r2.stage.layer0));
    expect(Array.from(r1.stage.layer1)).toEqual(Array.from(r2.stage.layer1));
  });

  it('guarantees 2x2 connectivity, density bounds, and clear spawns across 200 generated stages', () => {
    const w = PLAY_COLS - 1;
    const anchors: readonly [number, number][] = [
      [16, 27], // P1 spawn
      [22, 27], // P2 spawn
      [0, 0],   // Top-left enemy spawn
      [19, 0],  // Top-center enemy spawn
      [38, 0],  // Top-right enemy spawn
    ];

    for (let i = 0; i < 200; i++) {
      const stageNumber = (i % 30) + 1;
      const difficulty = i % 6;
      const rng = new DelphiRng(1000 + i * 7919);
      const { stage, meta } = generateEnhancedRandomStage(stageNumber, rng, { difficulty });

      // 1. Connectivity from Flag apron (19, 25) to all required anchors
      const visited = bfsReachable2x2(stage.layer0, stage.layer1, 19, 25);
      for (const [ax, ay] of anchors) {
        expect(visited[ay * w + ax]).toBe(1);
      }

      // 2. Density guardrails
      expect(meta.indestructibleRatio).toBeLessThanOrEqual(0.165);
      expect(meta.solidRatio).toBeGreaterThanOrEqual(0.16);
      expect(meta.solidRatio).toBeLessThanOrEqual(0.47);

      // 3. Enemy squad invariants
      const sum = stage.enemyCounts.reduce((a, b) => a + b, 0);
      expect(sum).toBe(meta.totalEnemies);
      expect(sum).toBeGreaterThanOrEqual(10);
      expect(meta.redEnemies).toBeGreaterThanOrEqual(3);
      expect(stage.enemyAppearMax).toBeGreaterThanOrEqual(4);
      expect(stage.enemyAppearMax).toBeLessThanOrEqual(20);
    }
  });

  it('enforces tier progression on Stage 1 and triggers Boss milestones every 5th stage', () => {
    // Stage 1 should never spawn Tier 3 juggernauts (IDs 7, 11, 13, 14, 15, 18, 19, 23)
    const tier3Ids = [7, 11, 13, 14, 15, 18, 19, 23];
    for (let s = 0; s < 30; s++) {
      const { stage, meta } = generateEnhancedRandomStage(1, new DelphiRng(42 + s * 13), { difficulty: 2 });
      expect(meta.isMilestone).toBe(false);
      for (const id of tier3Ids) {
        expect(stage.enemyCounts[id]).toBe(0);
      }
    }

    // Stage 5, 10, 15 are Boss milestones
    for (const st of [5, 10, 15]) {
      const { stage, meta } = generateEnhancedRandomStage(st, new DelphiRng(99 + st), { difficulty: 3 });
      expect(meta.isMilestone).toBe(true);
      expect(meta.layout).toBe('boss_arena');
      expect(meta.encounter).toBe('boss_wave');
      expect(stage.caption).toContain('[BOSS]');
    }
  });

  it('scales enemy threat budget and appearMax with difficulty and stage depth', () => {
    const easy = generateEnhancedRandomStage(6, new DelphiRng(555), { difficulty: 0 });
    const hell = generateEnhancedRandomStage(6, new DelphiRng(555), { difficulty: 5 });
    expect(hell.meta.threatBudget).toBeGreaterThan(easy.meta.threatBudget);
    expect(hell.stage.enemyAppearMax).toBeGreaterThan(easy.stage.enemyAppearMax);

    const early = generateEnhancedRandomStage(1, new DelphiRng(777), { difficulty: 2 });
    const deep = generateEnhancedRandomStage(12, new DelphiRng(777), { difficulty: 2 });
    expect(deep.meta.threatBudget).toBeGreaterThan(early.meta.threatBudget);
  });

  it('generates valid maps for every explicit layout archetype, biome, and environmental variant', () => {
    const layouts: LayoutArchetypeId[] = [
      'urban_grid',
      'twin_bridges',
      'concentric_citadel',
      'trench_cavern',
      'island_archipelago',
      'bunker_gauntlet',
      'frozen_basin',
      'room_of_grid',
      'diamond_star',
      'desert_maze',
      'grass_sea',
      'iron_chunnel',
      'great_wall',
      'boss_arena',
    ];
    const biomes: BiomeId[] = [
      'classic_brickyard',
      'iron_foundry',
      'overgrown_ruins',
      'river_delta',
      'glacier_outpost',
      'scorched_wasteland',
      'desert_dunes',
      'emerald_jungle',
      'crystal_sanctum',
      'steel_citadel',
    ];
    const variants: EnvVariantId[] = [
      'standard',
      'frozen_roads',
      'overgrown_cover',
      'flooded_flanks',
      'ruined_masonry',
      'crystal_obelisks',
    ];

    const w = PLAY_COLS - 1;
    let seed = 10;
    for (const layout of layouts) {
      for (const biome of biomes) {
        const variant = variants[seed % variants.length];
        const { stage, meta } = generateEnhancedRandomStage(4, new DelphiRng(seed++), {
          difficulty: 2,
          forceLayout: layout,
          forceBiome: biome,
          forceEnvVariant: variant,
        });
        expect(meta.layout).toBe(layout);
        expect(meta.biome).toBe(biome);
        expect(meta.envVariant).toBe(variant);
        const visited = bfsReachable2x2(stage.layer0, stage.layer1, 19, 25);
        expect(visited[0 * w + 0]).toBe(1);
        expect(visited[0 * w + 38]).toBe(1);
        expect(visited[27 * w + 16]).toBe(1);
      }
    }
  });

  it('scales Flag fortress durability inversely with difficulty (concrete baseline on Normal, stronger on Easy, fragile on Hell)', () => {
    const heavySet = new Set(['iron_bunker', 'concrete_fort']);
    const fragileSet = new Set(['weathered_brick', 'breached_gate', 'exposed_outpost']);

    let veryEasyHeavy = 0;
    let normalConcreteOrBetter = 0;
    let hellFragile = 0;
    const samples = 50;

    for (let i = 0; i < samples; i++) {
      const ve = generateEnhancedRandomStage(2, new DelphiRng(3000 + i * 31), { difficulty: 0 });
      expect(heavySet.has(ve.meta.flagFortress)).toBe(true);
      veryEasyHeavy++;

      const norm = generateEnhancedRandomStage(2, new DelphiRng(3000 + i * 31), { difficulty: 2 });
      expect(fragileSet.has(norm.meta.flagFortress)).toBe(false);
      if (heavySet.has(norm.meta.flagFortress)) normalConcreteOrBetter++;

      const hell = generateEnhancedRandomStage(2, new DelphiRng(3000 + i * 31), { difficulty: 5 });
      expect(heavySet.has(hell.meta.flagFortress)).toBe(false);
      if (fragileSet.has(hell.meta.flagFortress)) hellFragile++;
    }

    expect(veryEasyHeavy).toBe(samples);
    expect(normalConcreteOrBetter).toBeGreaterThanOrEqual(25);
    expect(hellFragile).toBeGreaterThanOrEqual(28);
  });
});
