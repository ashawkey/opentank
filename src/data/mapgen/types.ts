import type { DelphiRng } from '../../engine/rng';
import type { M, MapCanvas } from './canvas';

export type BiomeId =
  | 'classic_brickyard'
  | 'iron_foundry'
  | 'overgrown_ruins'
  | 'river_delta'
  | 'glacier_outpost'
  | 'scorched_wasteland'
  | 'desert_dunes'
  | 'emerald_jungle'
  | 'crystal_sanctum'
  | 'steel_citadel';

/** Design families distilled from the 51 official Stage.dat maps */
export type MapFamilyId =
  | 'rampart'  // full-width walls you dig through (Great Wall, Hiding Snow, X, Move Mark)
  | 'maze'     // corridor mazes over the whole map (Maze of Desert, Behind You, Iron Hollow, River Zone)
  | 'grid'     // periodic pillars / boxes / rooms (Tourist, Boxes, Room of Grid, Silk Road)
  | 'keeps'    // several fortified strongholds (Yesterday, Evil Gate, Palace, Frame, Final Battle)
  | 'rivers'   // rivers, lakes, bridges (River Valley, Interfluve, Waterfall, Diamond)
  | 'funnel'   // diagonal / converging structures (Golden Towner, Chunnel, Iron Zone)
  | 'stamps'   // repeated motifs (Flower Zone, Snowflake, Dream of Heaven, Adornment)
  | 'gradient' // material gradient bands (Gradational Pattern)
  | 'sparse'   // open sniper fields with thin lines (Iron Wall, Mario)
  | 'glyph';   // big picture / letters (Love Deeply, WIN, TXP)

/**
 * - open: many lanes, no digging needed (Blitz-safe)
 * - dig: progress requires shooting through lots of walls (slow pacing)
 * - boss_ok: big readable arena with room to dodge (Boss / milestone fights)
 */
export type TemplateTag = 'open' | 'dig' | 'boss_ok';

export interface TemplateCtx {
  rng: DelphiRng;
  difficulty: number;
  biome: BiomeId;
  /** rng.random(n) */
  r(n: number): number;
  chance(pct: number): boolean;
  /** Inclusive integer range */
  range(a: number, b: number): number;
  pick<T>(arr: readonly T[]): T;
  /** Biome material ladder (each call rolls once) */
  soft(): M;
  mid(): M;
  hard(): M;
  anchor(): M;
  cover(): M;
  liquid(): M;
}

export interface MapTemplate {
  id: string;
  family: MapFamilyId;
  name: string;
  tags: readonly TemplateTag[];
  weight: number;
  /** Lowest map difficulty this template appears on (default 0) */
  minDifficulty?: number;
  /** Draws the bottom base band (rows 24..29) itself; otherwise a base module is added */
  fullCanvas?: boolean;
  /** Max hard-block cells the connectivity repair may convert before the layout is re-rolled */
  maxRepair?: number;
  build(c: MapCanvas, ctx: TemplateCtx): void;
}

/** Bottom band (rows 24..29) around the Flag; drawn after the template unless it is fullCanvas */
export interface BaseModule {
  id: string;
  build(c: MapCanvas, ctx: TemplateCtx): void;
}

export type OverlayId = 'camouflage' | 'ruins' | 'frost' | 'flood' | 'scorch' | 'spikes' | 'rubble';

export interface Overlay {
  id: OverlayId;
  /** Never applied to these families (e.g. flooding a maze) */
  excludeFamilies?: readonly MapFamilyId[];
  apply(c: MapCanvas, ctx: TemplateCtx): void;
}
