import {
  BiomeId,
  RandomStageOptions,
  generateEnhancedRandomStage,
} from '../../../../data/randomMapGenerator';
import type { StageData } from '../../../../data/stageLoader';
import type { DelphiRng } from '../../../../engine/rng';
import { getBossBehavior } from '../content/bosses';
import { getVaultVariant } from '../content/vaults';
import { hasRelic } from '../state';
import type { RunState, SectorNode } from '../types';

const ACT_BIOMES: Record<number, readonly BiomeId[]> = {
  1: ['classic_brickyard', 'overgrown_ruins', 'river_delta', 'desert_dunes'],
  2: ['glacier_outpost', 'emerald_jungle', 'iron_foundry', 'crystal_sanctum'],
  3: ['scorched_wasteland', 'steel_citadel', 'crystal_sanctum', 'iron_foundry'],
};

// Mod spawn spots (playable tile coords of the 2x2 footprint = padded engine tile - 1), kept clear & reachable
const ELITE_ANCHORS: readonly [number, number][] = [[11, 1], [27, 1]];

/** Act 1 early floors: tier-3 archetype -> same-role lighter archetype (red stays red for the drop economy) */
const ACT1_TIER3_DOWNGRADE: readonly (readonly [number, number])[] = [
  [7, 5],
  [11, 9],
  [13, 17],
  [14, 12],
  [15, 17],
  [18, 16],
  [19, 17],
  [23, 21],
];

/** Layouts played recently in this run (soft-avoided by the generator) */
const RECENT_FAMILIES = 2;
const RECENT_TEMPLATES = 6;

function remember(list: string[] | undefined, id: string, max: number): string[] {
  const out = (list ?? []).filter((v) => v !== id);
  out.push(id);
  return out.slice(-max);
}

export function generateRoguelikeStageForNode(
  run: RunState,
  node: SectorNode,
  rng: DelphiRng,
  /** Selected game difficulty (0 Very Easy .. 5 Hell); Normal = 2 */
  gameDifficulty = 2
): StageData {
  const actMod = ((run.act - 1) % 3) + 1;
  const biomes = ACT_BIOMES[actMod] ?? ACT_BIOMES[1];
  const biome = biomes[rng.random(biomes.length)];

  // Effective depth rises monotonically: Act 1 (1..12), Act 2 (13..24), Act 3 (25..36), so a new Act never
  // starts easier than the previous Act's boss floor
  const effectiveStageNum = (run.act - 1) * 12 + node.floor + 1;
  // Map/encounter tier: game difficulty in Act 1, +1 per later Act and per 3 Protocol levels
  // (drives Flag fortress strength, the anti-AP midfield bulwark, and the enemy threat budget)
  const difficulty = Math.min(5, Math.max(0, gameDifficulty + run.act - 1 + Math.floor(run.protocol / 3)));

  const isBoss = node.type === 'boss';
  const isElite = node.type === 'elite';
  const isBlitz = node.type === 'blitz';
  const isVault = node.type === 'vault';

  const boss = isBoss ? getBossBehavior(node.bossId ?? run.battleBossId) : null;
  const vault = isVault ? getVaultVariant(node.envTag) : null;

  const options: RandomStageOptions = {
    difficulty,
    forceBiome: boss?.arena.forceBiome ?? biome,
    // Boss: big readable arena; Blitz: many open lanes while hunters converge;
    // Elite / Vault: no dig-through layouts (elites spawn on top, the vault must stay approachable)
    requireTags: boss ? (boss.arena.requireTags ?? ['boss_ok']) : isBlitz ? ['open'] : [],
    excludeTags: vault ? (vault.excludeTags ?? ['dig']) : isElite ? ['dig'] : [],
    avoidFamilies: run.recentMapFamilies ?? [],
    avoidTemplates: run.recentMapTemplates ?? [],
    extraAnchors: boss ? boss.arena.anchors : isElite ? ELITE_ANCHORS : vault ? vault.anchors : [],
    reserveRects: boss ? (boss.arena.reserveRects ?? []) : vault ? vault.reserveRects : [],
    forceEncounter: isBoss ? 'boss_wave' : isBlitz ? 'blitzkrieg' : undefined,
    // Boss & Blitz arenas have no base: the Flag is removed when the battle starts
    noFlag: isBoss || isBlitz,
  };
  const result = generateEnhancedRandomStage(effectiveStageNum, rng, options);
  run.recentMapFamilies = remember(run.recentMapFamilies, result.meta.family, RECENT_FAMILIES);
  run.recentMapTemplates = remember(run.recentMapTemplates, result.meta.template, RECENT_TEMPLATES);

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
    // Act 1 is the tutorial Act: heavy tier-3 hulls only show up from floor 6
    if (run.act === 1 && node.floor < 6) {
      for (const [from, to] of ACT1_TIER3_DOWNGRADE) {
        counts[to] += counts[from];
        counts[from] = 0;
      }
    }
    // Later Acts get better enemies (veterans, variants, laws), not just more of them at once
    stage.enemyAppearMax = Math.min(stage.enemyAppearMax, 7 + Math.min(run.act, 4) * 2 + Math.floor(node.floor / 3));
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

  // Boss arena / vault structure touch-ups
  boss?.arena.postProcess?.(stage, rng);
  vault?.build(stage, rng);

  // Caption
  if (boss) {
    const spec = boss.spec;
    stage.caption = `ACT ${run.act} BOSS - ${typeof spec.name === 'string' ? spec.name : spec.name.en}`;
  } else {
    const tag =
      node.type === 'elite'
        ? 'ELITE AMBUSH'
        : node.type === 'blitz'
          ? 'SURVIVAL BLITZ (45s)'
          : vault
            ? `VAULT - ${typeof vault.name === 'string' ? vault.name : vault.name.en}`.toUpperCase()
            : result.meta.templateName.toUpperCase();
    stage.caption = `ACT ${run.act} F${node.floor + 1} - ${tag}`;
  }

  return stage;
}
