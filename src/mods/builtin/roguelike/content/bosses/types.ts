import type { StageData } from '../../../../../data/stageLoader';
import type { BiomeId, TemplateTag } from '../../../../../data/mapgen/types';
import type { TankEntity } from '../../../../../engine/entities';
import type { GameEngine } from '../../../../../engine/gameEngine';
import type { DelphiRng } from '../../../../../engine/rng';
import type { LocalizedText } from '../../../../modHost';
import type { BossId, BossRuntimeMeta, RunState } from '../../types';

export interface BossSpec {
  id: BossId;
  /** Acts (1..3) whose boss pool contains this boss; Endless Act N uses the pool of ((N - 1) % 3) + 1 */
  acts: readonly (1 | 2 | 3)[];
  name: LocalizedText;
  subtitle: LocalizedText;
  /** One-line hint shown on the sector map / codex: how to beat it */
  tip: LocalizedText;
  baseHp: number;
  accentColor: string;
}

/** Arena requirements passed to the stage generator for this boss's node */
export interface BossArena {
  /** Template tags required (default ['boss_ok']) */
  requireTags?: readonly TemplateTag[];
  /** Biome override (otherwise the Act's biome pool) */
  forceBiome?: BiomeId;
  /** 2x2 spawn spots (playable tile coords) kept clear and reachable: boss tanks, escorts, pylons */
  anchors: readonly (readonly [number, number])[];
  /** Rects [x, y, w, h] (playable tiles) kept empty by the generator */
  reserveRects?: readonly (readonly [number, number, number, number])[];
  /** Final touch-up of the generated stage (playable tile layers) */
  postProcess?(stage: StageData, rng: DelphiRng): void;
}

export interface BossCtx {
  engine: GameEngine;
  run: RunState;
}

/**
 * Data + behavior of one Act Boss. All state must live in `run.bosses` (BossRuntimeMeta, use `vars`
 * for custom numbers) so it saves, syncs and hashes. Only `engine.rng` may be used for randomness.
 */
export interface BossBehavior {
  spec: BossSpec;
  arena: BossArena;
  /** Signature Boss relic offered in this boss's reward (must exist in RELICS with rarity 'boss') */
  rewardRelic?: string;
  /** Spawn the boss tank(s) and push their BossRuntimeMeta entries; `hpMult` covers Act / Protocol scaling */
  spawn(ctx: BossCtx, hpMult: number): void;
  /** 25Hz control tick for one boss tank (replaces vanilla AI) */
  control(ctx: BossCtx, bm: BossRuntimeMeta, tank: TankEntity): void;
  /** Optional 50Hz tick per boss meta (pylons, auras, hazards) */
  tick?(ctx: BossCtx, bm: BossRuntimeMeta, dt: number): void;
  /** One tank of a multi-tank boss died while others remain (`bm` already removed from run.bosses) */
  onPartKilled?(ctx: BossCtx, bm: BossRuntimeMeta, tank: TankEntity): void;
  /** Optional playfield overlay drawn after the generic boss brackets (screen offsets OX / OY applied by caller) */
  renderOverlay?(ctx: CanvasRenderingContext2D, ctxB: BossCtx, bm: BossRuntimeMeta, ox: number, oy: number, tick: number): void;
}
