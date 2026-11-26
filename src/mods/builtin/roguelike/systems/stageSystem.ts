import { PLAY_COLS } from '../../../../data/constants';
import {
  BiomeId,
  LayoutArchetypeId,
  generateEnhancedRandomStage,
} from '../../../../data/randomMapGenerator';
import type { StageData } from '../../../../data/stageLoader';
import type { DelphiRng } from '../../../../engine/rng';
import { BOSS_SPECS, getActBossId } from '../content/affixes';
import { hasRelic } from '../state';
import type { RunState, SectorNode } from '../types';

const ACT_BIOMES: Record<number, readonly BiomeId[]> = {
  1: ['classic_brickyard', 'overgrown_ruins', 'river_delta', 'desert_dunes'],
  2: ['glacier_outpost', 'emerald_jungle', 'iron_foundry', 'crystal_sanctum'],
  3: ['scorched_wasteland', 'steel_citadel', 'crystal_sanctum', 'iron_foundry'],
};

/** Open, many-lane layouts: no single corner to camp in while hunters converge */
const BLITZ_LAYOUTS: readonly LayoutArchetypeId[] = ['urban_grid', 'room_of_grid', 'grass_sea', 'diamond_star'];

export function generateRoguelikeStageForNode(
  run: RunState,
  node: SectorNode,
  rng: DelphiRng
): StageData {
  const actMod = ((run.act - 1) % 3) + 1;
  const biomes = ACT_BIOMES[actMod] ?? ACT_BIOMES[1];
  const biome = biomes[rng.random(biomes.length)];

  // Effective depth scales smoothly across Act 1 (1..12), Act 2 (13..24), Act 3 (25..36)
  const effectiveStageNum = (run.act - 1) * 8 + node.floor + 1;
  const difficulty = Math.min(5, Math.max(1, 1 + run.act + Math.floor(run.protocol / 3)));

  const isBoss = node.type === 'boss';
  const isElite = node.type === 'elite';
  const isBlitz = node.type === 'blitz';
  const isVault = node.type === 'vault';

  const result = generateEnhancedRandomStage(effectiveStageNum, rng, {
    difficulty,
    forceBiome: biome,
    forceLayout: isBoss
      ? 'boss_arena'
      : isVault
        ? 'concentric_citadel'
        : isBlitz
          ? BLITZ_LAYOUTS[rng.random(BLITZ_LAYOUTS.length)]
          : undefined,
    forceEncounter: isBoss ? 'boss_wave' : isBlitz ? 'blitzkrieg' : undefined,
    // Boss & Blitz arenas have no base: the Flag is removed when the battle starts
    noFlag: isBoss || isBlitz,
  });

  const stage = result.stage;
  const p1 = run.players['1'];

  // Tune enemy counts for crisp Roguelike pacing
  const counts = stage.enemyCounts.slice();
  if (isBoss) {
    // Boss arena: light escort squad (the Boss itself is spawned by combatSystem!)
    for (let i = 0; i < counts.length; i++) {
      counts[i] = Math.floor(counts[i] * 0.25);
    }
    // Ensure at least 6 escort grunts so player can farm ammo/combos during Boss fight
    counts[1] = Math.max(counts[1], 3);
    counts[5] = Math.max(counts[5], 3);
    stage.enemyAppearMax = Math.min(7, 4 + Math.floor(run.protocol / 4));
  } else if (isElite) {
    // Fewer total trash mobs, stronger elites spawned by combatSystem
    for (let i = 0; i < counts.length; i++) {
      counts[i] = Math.ceil(counts[i] * 0.65);
    }
    stage.enemyAppearMax = Math.min(9, 5 + Math.floor(run.act / 2));
  } else if (isBlitz) {
    // Hunter waves: the pool is topped up for the whole 45s, so only concurrency matters
    for (let i = 0; i < counts.length; i++) {
      counts[i] = Math.ceil(counts[i] * 1.6);
    }
    stage.enemyAppearMax = Math.min(10, 6 + Math.floor(run.act / 2));
  } else {
    // Standard skirmish / vault: brisk 12-22 enemy battles so 12 floors feel snappy
    let total = counts.reduce((a, b) => a + b, 0);
    const targetTotal = Math.min(24, 11 + run.act * 3 + Math.floor(node.floor / 2));
    if (total > targetTotal && total > 0) {
      const ratio = targetTotal / total;
      for (let i = 0; i < counts.length; i++) {
        counts[i] = Math.floor(counts[i] * ratio);
      }
      counts[1] = Math.max(counts[1], 3); // Guarantee Red tanks
      counts[0] = Math.max(counts[0], 3);
    }
  }

  // Cursed Blood Debt / Protocol concurrency modifiers
  if (hasRelic(p1, 'cursed_blood_gold') || hasRelic(run.players['2'], 'cursed_blood_gold')) {
    stage.enemyAppearMax = Math.min(14, stage.enemyAppearMax + 2);
  }
  if (run.protocol >= 6) stage.enemyAppearMax = Math.min(14, stage.enemyAppearMax + 1);
  if (run.protocol >= 10) stage.enemyAppearMax = Math.min(16, stage.enemyAppearMax + 2);

  stage.enemyCounts = counts;

  // Vault node: reinforce central treasure vault with brick/concrete walls
  if (isVault) {
    for (let y = 11; y <= 17; y++) {
      for (let x = 16; x <= 23; x++) {
        const isEdge = x === 16 || x === 23 || y === 11 || y === 17;
        if (isEdge) {
          stage.layer1[y * PLAY_COLS + x] = (x + y) % 2 === 0 ? 40 : 24; // Concrete & Brick vault
        } else {
          stage.layer1[y * PLAY_COLS + x] = -1;
          stage.layer0[y * PLAY_COLS + x] = -1;
        }
      }
    }
  }

  // Caption
  const bossId = isBoss ? (node.bossId ?? getActBossId(run.act)) : null;
  if (bossId) {
    const spec = BOSS_SPECS[bossId];
    stage.caption = `ACT ${run.act} BOSS - ${typeof spec.name === 'string' ? spec.name : spec.name.en}`;
  } else {
    const tag =
      node.type === 'elite'
        ? 'ELITE AMBUSH'
        : node.type === 'blitz'
          ? 'SURVIVAL BLITZ (45s)'
          : node.type === 'vault'
            ? 'TREASURE VAULT'
            : result.meta.biomeName.toUpperCase();
    stage.caption = `ACT ${run.act} F${node.floor + 1} - ${tag}`;
  }

  return stage;
}
