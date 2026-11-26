import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  BiomeId,
  MAP_TEMPLATES,
  MAP_TEMPLATE_IDS,
  OverlayId,
  generateEnhancedRandomStage,
} from '../randomMapGenerator';
import { PLAY_COLS, PLAY_ROWS } from '../constants';
import { parseStageDat } from '../stageLoader';
import { layoutDistance, layoutMetrics } from '../mapgen/metrics';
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

const W2 = PLAY_COLS - 1;
const CORE_ANCHORS: readonly [number, number][] = [
  [16, 27], // P1 spawn
  [22, 27], // P2 spawn
  [0, 0],   // Top-left enemy spawn
  [19, 0],  // Top-center enemy spawn
  [38, 0],  // Top-right enemy spawn
];

function expectReachable(layer0: Int16Array, layer1: Int16Array, anchors: readonly (readonly [number, number])[]): void {
  const visited = bfsReachable2x2(layer0, layer1, 19, 25);
  const missing = anchors.filter(([ax, ay]) => visited[ay * W2 + ax] !== 1);
  expect(missing).toEqual([]);
}

function expectClear(layer0: Int16Array, layer1: Int16Array, x: number, y: number, w: number, h: number): void {
  const blocked: string[] = [];
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) {
      const i = (y + dy) * PLAY_COLS + x + dx;
      if (layer1[i] >= 24 || (layer0[i] >= 4 && layer0[i] <= 7)) blocked.push(`${x + dx},${y + dy}`);
    }
  }
  expect(blocked).toEqual([]);
}

const BIOMES: BiomeId[] = [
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

  it('guarantees 2x2 connectivity, density bounds, and clear spawns across 300 generated stages', () => {
    for (let i = 0; i < 300; i++) {
      const stageNumber = (i % 30) + 1;
      const difficulty = i % 6;
      const rng = new DelphiRng(1000 + i * 7919);
      const { stage, meta } = generateEnhancedRandomStage(stageNumber, rng, { difficulty });

      expectReachable(stage.layer0, stage.layer1, CORE_ANCHORS);
      // Gates and player spawns are empty
      expectClear(stage.layer0, stage.layer1, 0, 0, 2, 2);
      expectClear(stage.layer0, stage.layer1, 18, 0, 4, 2);
      expectClear(stage.layer0, stage.layer1, 38, 0, 2, 2);
      expectClear(stage.layer0, stage.layer1, 16, 27, 2, 3);
      expectClear(stage.layer0, stage.layer1, 22, 27, 2, 3);

      // Global extremes: from near-empty river fields to dig-through ramparts, iron capped at 26%
      expect(meta.indestructibleRatio).toBeLessThanOrEqual(0.265);
      expect(meta.solidRatio).toBeGreaterThanOrEqual(0.02);
      expect(meta.solidRatio).toBeLessThanOrEqual(0.88);

      // Enemy squad invariants
      const sum = stage.enemyCounts.reduce((a, b) => a + b, 0);
      expect(sum).toBe(meta.totalEnemies);
      expect(sum).toBeGreaterThanOrEqual(10);
      expect(meta.redEnemies).toBeGreaterThanOrEqual(3);
      expect(stage.enemyAppearMax).toBeGreaterThanOrEqual(4);
      expect(stage.enemyAppearMax).toBeLessThanOrEqual(20);
    }
  });

  it('enforces tier progression on Stage 1 and fights Boss milestones on boss-ready arenas every 5th stage', () => {
    // Stage 1 should never spawn Tier 3 juggernauts (IDs 7, 11, 13, 14, 15, 18, 19, 23)
    const tier3Ids = [7, 11, 13, 14, 15, 18, 19, 23];
    for (let s = 0; s < 30; s++) {
      const { stage, meta } = generateEnhancedRandomStage(1, new DelphiRng(42 + s * 13), { difficulty: 2 });
      expect(meta.isMilestone).toBe(false);
      for (const id of tier3Ids) {
        expect(stage.enemyCounts[id]).toBe(0);
      }
    }

    for (const st of [5, 10, 15]) {
      const { stage, meta } = generateEnhancedRandomStage(st, new DelphiRng(99 + st), { difficulty: 3 });
      expect(meta.isMilestone).toBe(true);
      expect(meta.tags).toContain('boss_ok');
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

  it('builds a valid map for every template x biome x difficulty, with and without Flag and mod anchors', () => {
    const extraAnchors: readonly [number, number][] = [[11, 1], [27, 1], [19, 2], [3, 0], [35, 0], [5, 5], [34, 23]];
    const overlays: OverlayId[][] = [[], ['camouflage'], ['ruins', 'frost'], ['flood'], ['scorch', 'spikes'], ['rubble']];
    let seed = 10;
    for (const template of MAP_TEMPLATE_IDS) {
      for (const biome of BIOMES) {
        for (let difficulty = 0; difficulty <= 5; difficulty++) {
          const noFlag = seed % 3 === 0;
          const { stage, meta } = generateEnhancedRandomStage(4, new DelphiRng(seed), {
            difficulty,
            forceTemplate: template,
            forceBiome: biome,
            forceOverlays: overlays[seed % overlays.length],
            extraAnchors,
            noFlag,
          });
          seed++;
          expect(meta.template).toBe(template);
          expect(meta.biome).toBe(biome);
          expect(meta.flagFortress === 'none').toBe(noFlag);
          expectReachable(stage.layer0, stage.layer1, [...CORE_ANCHORS, ...extraAnchors]);
          for (const [ax, ay] of extraAnchors) expectClear(stage.layer0, stage.layer1, ax, ay, 2, 2);
          let badTile = 0;
          for (let i = 0; i < PLAY_COLS * PLAY_ROWS; i++) {
            if (stage.layer0[i] < -1 || stage.layer0[i] > 7 || stage.layer1[i] < -1 || stage.layer1[i] > 63) badTile++;
          }
          expect(badTile).toBe(0);
        }
      }
    }
  });

  it('honours tag filters, soft repetition avoidance and reserved rects', () => {
    for (let i = 0; i < 40; i++) {
      const open = generateEnhancedRandomStage(3, new DelphiRng(200 + i), { requireTags: ['open'] });
      expect(open.meta.tags).toContain('open');
      const noDig = generateEnhancedRandomStage(3, new DelphiRng(300 + i), { excludeTags: ['dig'] });
      expect(noDig.meta.tags).not.toContain('dig');
      const fresh = generateEnhancedRandomStage(3, new DelphiRng(400 + i), {
        avoidFamilies: ['rampart', 'maze'],
        avoidTemplates: ['pillar_grid', 'meander_river'],
      });
      expect(['rampart', 'maze']).not.toContain(fresh.meta.family);
      expect(['pillar_grid', 'meander_river']).not.toContain(fresh.meta.template);

      const vault = generateEnhancedRandomStage(3, new DelphiRng(500 + i), {
        reserveRects: [[15, 10, 10, 9]],
        extraAnchors: [[13, 13]],
      });
      expectClear(vault.stage.layer0, vault.stage.layer1, 15, 10, 10, 9);
      expectReachable(vault.stage.layer0, vault.stage.layer1, [[13, 13]]);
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

  it('screens the Flag column (x 19..20) against straight shots: crystal up to Hard, double iron on Evil', () => {
    const screened = (layer1: Int16Array, x: number, needCrystal: boolean) => {
      let ironRun = 0;
      for (let y = 8; y <= 24; y++) {
        const t = layer1[y * PLAY_COLS + x];
        if (t >= 60) return true;
        ironRun = t >= 56 ? ironRun + 1 : 0;
        if (!needCrystal && ironRun >= 2) return true;
      }
      return false;
    };
    for (let i = 0; i < 60; i++) {
      const stageNumber = (i % 12) + 1;
      for (let difficulty = 0; difficulty <= 4; difficulty++) {
        const { stage } = generateEnhancedRandomStage(stageNumber, new DelphiRng(5000 + i * 977), { difficulty });
        for (const x of [19, 20]) expect(screened(stage.layer1, x, difficulty <= 3)).toBe(true);
      }
    }
  });
});

describe('Layout variety (vs. the 51 official Stage.dat maps)', () => {
  const buf = readFileSync(resolve(__dirname, '../../../public/assets/data/Stage.dat'));
  const official = parseStageDat(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)).slice(1);
  const officialMetrics = official.map((s) => layoutMetrics(s.layer0, s.layer1));
  const generated = Array.from({ length: 300 }, (_, i) =>
    generateEnhancedRandomStage((i % 12) + 1, new DelphiRng(77 + i * 7919), { difficulty: i % 6 })
  );
  const quantile = (values: number[], q: number) => values.slice().sort((a, b) => a - b)[Math.floor(q * (values.length - 1))];

  it('uses the map edges like the official maps do', () => {
    const edge2 = generated.map((g) => g.meta.edge2);
    const officialEdge2 = officialMetrics.map((m) => m.edge2);
    expect(edge2.reduce((a, b) => a + b, 0) / edge2.length).toBeGreaterThanOrEqual(quantile(officialEdge2, 0.25));
    // Few maps leave the outer 4 columns nearly bare (open sniper fields may)
    const bare = generated.filter((g) => g.meta.edge4 < 0.08 && !g.meta.tags.includes('open')).length;
    expect(bare / generated.length).toBeLessThanOrEqual(0.15);
  });

  it('spans a wide density range and is often asymmetric', () => {
    const solid = generated.map((g) => g.meta.solidRatio);
    expect(quantile(solid, 0.1)).toBeLessThanOrEqual(0.12);
    expect(quantile(solid, 0.9)).toBeGreaterThanOrEqual(0.45);
    const asym = generated.filter((g) => g.meta.mirrorLR < 0.8).length;
    expect(asym / generated.length).toBeGreaterThanOrEqual(0.25);
  });

  it('keeps templates distinct from each other and varied across seeds', () => {
    const samples = MAP_TEMPLATES.map((t) =>
      [0, 1].map((s) => generateEnhancedRandomStage(3, new DelphiRng(9100 + s * 31), { difficulty: 2, forceTemplate: t.id }).stage)
    );
    const cross: number[] = [];
    const within: number[] = [];
    for (let a = 0; a < samples.length; a++) {
      within.push(layoutDistance(samples[a][0].layer0, samples[a][0].layer1, samples[a][1].layer0, samples[a][1].layer1));
      for (let b = a + 1; b < samples.length; b++) {
        cross.push(layoutDistance(samples[a][0].layer0, samples[a][0].layer1, samples[b][0].layer0, samples[b][0].layer1));
      }
    }
    expect(quantile(cross, 0.5)).toBeGreaterThanOrEqual(0.35);
    expect(quantile(within, 0.5)).toBeGreaterThanOrEqual(0.15);
  });

  it('rotates through many families over a short run when fed the recent history', () => {
    for (let run = 0; run < 10; run++) {
      const families = new Set<string>();
      const recentFamilies: string[] = [];
      const recentTemplates: string[] = [];
      for (let i = 0; i < 12; i++) {
        const { meta } = generateEnhancedRandomStage(i + 1, new DelphiRng(run * 1000 + i), {
          difficulty: 2,
          avoidFamilies: recentFamilies.slice(-2),
          avoidTemplates: recentTemplates.slice(-6),
        });
        expect(recentFamilies.slice(-1)).not.toContain(meta.family);
        families.add(meta.family);
        recentFamilies.push(meta.family);
        recentTemplates.push(meta.template);
      }
      expect(families.size).toBeGreaterThanOrEqual(6);
    }
  });

  it('generates a stage in well under 20ms on average', () => {
    const t0 = performance.now();
    for (let i = 0; i < 100; i++) generateEnhancedRandomStage(i + 1, new DelphiRng(i), { difficulty: i % 6 });
    expect((performance.now() - t0) / 100).toBeLessThan(20);
  });
});
