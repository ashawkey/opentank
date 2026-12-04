import { describe, expect, it } from 'vitest';
import { PLAY_COLS, PLAY_ROWS } from '../../data/constants';
import { DelphiRng } from '../../engine/rng';
import { createFreshRunState } from '../builtin/roguelike/state';
import {
  COOP_ENEMY_APPEAR_MAX_BONUS,
  COOP_ENEMY_APPEAR_MAX_CAP,
  COOP_ENEMY_COUNT_CAP,
  SOLO_ENEMY_COUNT_CAP,
  generateRoguelikeStageForNode,
  scaleEnemyCountsForCoop,
} from '../builtin/roguelike/systems/stageSystem';
import type { NodeType, SectorNode } from '../builtin/roguelike/types';
import { MAP_TEMPLATES } from '../../data/randomMapGenerator';

const W2 = PLAY_COLS - 1;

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

const tagsOf = (id: string) => MAP_TEMPLATES.find((t) => t.id === id)!.tags;

describe('Iron Protocol stage generation', () => {
  it('maps node types to fitting layouts, keeps mod spawns reachable and never repeats a family back-to-back', () => {
    const run = createFreshRunState();
    const rng = new DelphiRng(31337);
    const types: NodeType[] = ['skirmish', 'elite', 'blitz', 'vault', 'skirmish', 'boss'];
    let lastFamily = '';
    const families = new Set<string>();
    for (let floor = 0; floor < 36; floor++) {
      run.act = 1 + Math.floor(floor / 12);
      const type = types[floor % types.length];
      const node: SectorNode = { id: `n${floor}`, act: run.act, floor: floor % 12, col: 2, type, nextIds: [], visited: false };
      const stage = generateRoguelikeStageForNode(run, node, rng, 2);
      const family = run.recentMapFamilies!.at(-1)!;
      const template = run.recentMapTemplates!.at(-1)!;
      expect(family).not.toBe(lastFamily);
      lastFamily = family;
      families.add(family);

      const tags = tagsOf(template);
      if (type === 'boss') expect(tags).toContain('boss_ok');
      if (type === 'blitz') expect(tags).toContain('open');
      if (type === 'elite' || type === 'vault') expect(tags).not.toContain('dig');

      const seen = reachable(stage.layer0, stage.layer1);
      const anchors: [number, number][] =
        type === 'boss' ? [[19, 2], [3, 0], [35, 0]] : type === 'elite' ? [[11, 1], [27, 1]] : type === 'vault' ? [[13, 13]] : [];
      for (const [ax, ay] of [[16, 27], [0, 0], [38, 0], ...anchors]) expect(seen[ay * W2 + ax]).toBe(1);
      if (type === 'vault') {
        // The vault ring (x 16..23, y 11..17) sits in a cleared reserve with a reachable west approach
        expect(stage.layer1[13 * PLAY_COLS + 15]).toBeLessThan(24);
        expect(stage.layer1[11 * PLAY_COLS + 16]).toBeGreaterThanOrEqual(24);
      }
      expect(stage.caption).toMatch(/^ACT \d+ /);
    }
    expect(run.recentMapTemplates!.length).toBeLessThanOrEqual(6);
    expect(families.size).toBeGreaterThanOrEqual(7);
  });

  it('never seals off open ground or top-row spawn slots behind iron / crystal / water', () => {
    const types: NodeType[] = ['skirmish', 'elite', 'blitz', 'vault', 'skirmish', 'boss'];
    const hard = (l0: Int16Array, l1: Int16Array, x: number, y: number) => {
      for (let dy = 0; dy <= 1; dy++) {
        for (let dx = 0; dx <= 1; dx++) {
          const i = (y + dy) * PLAY_COLS + x + dx;
          if ((l0[i] >= 4 && l0[i] <= 7) || l1[i] >= 56) return true;
        }
      }
      return false;
    };
    for (let seed = 1; seed <= 60; seed++) {
      const run = createFreshRunState();
      run.act = 1 + (seed % 3);
      const rng = new DelphiRng(seed * 7919);
      for (let floor = 0; floor < 12; floor++) {
        const type = types[(floor + seed) % types.length];
        const envTag = type === 'vault' ? ['central_vault', 'guarded_vault', 'scattered_caches'][seed % 3] : undefined;
        const node: SectorNode = { id: `n${floor}`, act: run.act, floor, col: 2, type, nextIds: [], visited: false, envTag };
        const stage = generateRoguelikeStageForNode(run, node, rng, seed % 6);
        const seen = reachable(stage.layer0, stage.layer1);
        const sealed: string[] = [];
        for (let y = 0; y < PLAY_ROWS - 1; y++) {
          for (let x = 0; x < W2; x++) {
            if (x >= 17 && x <= 21 && y >= 26) continue; // Flag interior
            if (!hard(stage.layer0, stage.layer1, x, y) && !seen[y * W2 + x]) sealed.push(`${x},${y}`);
          }
        }
        expect(sealed, `seed ${seed} floor ${floor} ${type}`).toEqual([]);
      }
    }
  });

  it('caps 1P enemy counts at 40, scales 2P enemy counts (~1.5x, capped at 80), and raises concurrent enemy cap', () => {
    const sum = (arr: number[]) => arr.reduce((a, b) => a + b, 0);
    // Unit check on cap clamping: large pools cap cleanly at 80 (2P) and 40 (1P)
    const capped2P = scaleEnemyCountsForCoop([25, 20, 15, 0, 0, 5]);
    expect(sum(capped2P)).toBe(COOP_ENEMY_COUNT_CAP);
    const capped1P = scaleEnemyCountsForCoop([25, 20, 15, 0, 0, 5], 1, SOLO_ENEMY_COUNT_CAP);
    expect(sum(capped1P)).toBe(SOLO_ENEMY_COUNT_CAP);

    const types: NodeType[] = ['skirmish', 'elite', 'blitz', 'vault', 'boss'];
    for (const act of [1, 2, 3]) {
      for (const type of types) {
        const soloRun = createFreshRunState();
        soloRun.act = act;
        soloRun.playerCount = 1;
        const coopRun = createFreshRunState();
        coopRun.act = act;
        coopRun.playerCount = 2;
        const node: SectorNode = { id: `n-${act}-${type}`, act, floor: 6, col: 2, type, nextIds: [], visited: false };
        const soloStage = generateRoguelikeStageForNode(soloRun, node, new DelphiRng(4242), 2);
        const coopStage = generateRoguelikeStageForNode(coopRun, node, new DelphiRng(4242), 2);
        const soloTotal = sum(soloStage.enemyCounts);
        const coopTotal = sum(coopStage.enemyCounts);

        expect(soloTotal).toBeLessThanOrEqual(SOLO_ENEMY_COUNT_CAP);
        expect(coopTotal).toBeLessThanOrEqual(COOP_ENEMY_COUNT_CAP);
        if (soloTotal < COOP_ENEMY_COUNT_CAP) {
          expect(coopTotal).toBeGreaterThan(soloTotal);
        }
        expect(coopStage.enemyAppearMax).toBe(
          Math.min(COOP_ENEMY_APPEAR_MAX_CAP, soloStage.enemyAppearMax + COOP_ENEMY_APPEAR_MAX_BONUS)
        );
      }
    }
  });
});
