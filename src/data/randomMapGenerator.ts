import {
  DIFFICULTIES,
  ENEMY_ARCHETYPES,
  PLAY_COLS,
  PLAY_ROWS,
} from './constants';
import { DelphiRng } from '../engine/rng';
import type { StageData } from './stageLoader';
import { M, MapCanvas } from './mapgen/canvas';
import {
  CORE_ANCHORS,
  capIndestructible,
  lockReservedCells,
  openGateExits,
  placeBulwark,
  openSlots,
  repairConnectivity,
  topSpawnSlots,
} from './mapgen/constraints';
import { BASE_MODULES } from './mapgen/baseModules';
import { OVERLAYS } from './mapgen/overlays';
import { layoutMetrics } from './mapgen/metrics';
import { paintCanvas } from './mapgen/paint';
import { MAP_TEMPLATES, getMapTemplate } from './mapgen/templates';
import type { BiomeId, MapFamilyId, MapTemplate, OverlayId, TemplateCtx, TemplateTag } from './mapgen/types';

export type { BiomeId, MapFamilyId, OverlayId, TemplateTag } from './mapgen/types';
export { MAP_TEMPLATES, MAP_TEMPLATE_IDS } from './mapgen/templates';

export type EncounterThemeId =
  | 'combined_arms'
  | 'blitzkrieg'
  | 'siege_column'
  | 'pyro_ambush'
  | 'amphibious_assault'
  | 'sapper_trapline'
  | 'boss_wave';

export type FlagFortressId =
  | 'iron_bunker'
  | 'concrete_fort'
  | 'reinforced_brick'
  | 'classic_brick'
  | 'weathered_brick'
  | 'breached_gate'
  | 'exposed_outpost';

export interface GeneratedStageMeta {
  stageNumber: number;
  difficulty: number;
  family: MapFamilyId;
  template: string;
  templateName: string;
  tags: readonly TemplateTag[];
  overlays: OverlayId[];
  /** 'template' when the template draws the base band itself */
  baseModule: string;
  biome: BiomeId;
  biomeName: string;
  encounter: EncounterThemeId;
  encounterName: string;
  /** 'none' on flagless arenas (RandomStageOptions.noFlag) */
  flagFortress: FlagFortressId | 'none';
  isMilestone: boolean;
  threatBudget: number;
  totalEnemies: number;
  redEnemies: number;
  solidRatio: number;
  indestructibleRatio: number;
  /** Non-open share of the outer 2 / 4 columns (rows 0..25) */
  edge2: number;
  edge4: number;
  mirrorLR: number;
  /** Layout attempts (re-rolls after excessive connectivity repair) */
  attempts: number;
}

export interface GeneratedStageResult {
  stage: StageData;
  meta: GeneratedStageMeta;
}

export interface RandomStageOptions {
  difficulty?: number;
  forceBiome?: BiomeId;
  forceTemplate?: string;
  forceOverlays?: readonly OverlayId[];
  forceEncounter?: EncounterThemeId;
  /** Flagless arena: no Flag fortress or anti-AP bulwark, the base area is left open */
  noFlag?: boolean;
  /** Only templates carrying every one of these tags */
  requireTags?: readonly TemplateTag[];
  /** Never templates carrying any of these tags */
  excludeTags?: readonly TemplateTag[];
  /** Soft avoidance (ignored if it would leave no candidate): recently played families / templates */
  avoidFamilies?: readonly string[];
  avoidTemplates?: readonly string[];
  /** Extra 2x2 positions (playable tile coords) kept clear and reachable, e.g. mod boss / elite spawns */
  extraAnchors?: readonly (readonly [number, number])[];
  /** Extra rects [x, y, w, h] kept empty (not necessarily reachable), e.g. a mod-built vault */
  reserveRects?: readonly (readonly [number, number, number, number])[];
}

interface BiomeSpec {
  id: BiomeId;
  name: string;
  bgPool: readonly number[];
  siPool: readonly number[];
  /** Family weight multipliers (unlisted families = 1) */
  families: Partial<Record<MapFamilyId, number>>;
  /** Signature templates get double weight */
  signature: readonly string[];
  /** Overlay weight multipliers (unlisted overlays = 1) */
  overlays: Partial<Record<OverlayId, number>>;
  preferredEncounters: readonly EncounterThemeId[];
  /** % of soft walls painted as weathered brick */
  weatheredPct: number;
  /** % of mid-tier walls upgraded from concrete to iron */
  midToIronPct: number;
  /** % of liquid painted as ice instead of water */
  liquidIcePct: number;
  useBurnedGrass: boolean;
}

const BIOMES: Record<BiomeId, BiomeSpec> = {
  classic_brickyard: {
    id: 'classic_brickyard',
    name: 'Brickyard',
    bgPool: [0, 1, 2, 3],
    siPool: [0, 1, 2],
    families: { rampart: 3, grid: 3, keeps: 3, glyph: 2 },
    signature: ['great_wall', 'pillar_grid', 'tiered_keeps', 'glyph'],
    overlays: { rubble: 3, ruins: 2 },
    preferredEncounters: ['combined_arms', 'blitzkrieg', 'sapper_trapline'],
    weatheredPct: 10,
    midToIronPct: 10,
    liquidIcePct: 10,
    useBurnedGrass: false,
  },
  iron_foundry: {
    id: 'iron_foundry',
    name: 'Iron Foundry',
    bgPool: [4, 5, 6, 12],
    siPool: [3, 4, 5],
    families: { funnel: 3, maze: 2, grid: 2, keeps: 2, sparse: 2 },
    signature: ['iron_lattice', 'chunnel', 'iron_zone', 'iron_wall', 'box_lattice'],
    overlays: { spikes: 3, rubble: 2, scorch: 2 },
    preferredEncounters: ['siege_column', 'combined_arms', 'sapper_trapline'],
    weatheredPct: 8,
    midToIronPct: 35,
    liquidIcePct: 0,
    useBurnedGrass: true,
  },
  overgrown_ruins: {
    id: 'overgrown_ruins',
    name: 'Overgrown Ruins',
    bgPool: [1, 7, 8, 9],
    siPool: [1, 6, 7],
    families: { maze: 3, rampart: 2, keeps: 2, stamps: 2 },
    signature: ['grass_maze', 'hiding_snow', 'routeway', 'gatehouse'],
    overlays: { ruins: 4, camouflage: 3 },
    preferredEncounters: ['pyro_ambush', 'sapper_trapline', 'combined_arms'],
    weatheredPct: 35,
    midToIronPct: 8,
    liquidIcePct: 0,
    useBurnedGrass: false,
  },
  river_delta: {
    id: 'river_delta',
    name: 'River Delta',
    bgPool: [2, 8, 10, 11],
    siPool: [2, 6, 8],
    families: { rivers: 4, maze: 2, keeps: 2 },
    signature: ['meander_river', 'interfluve', 'water_maze', 'strata', 'tiered_keeps'],
    overlays: { flood: 3, camouflage: 3 },
    preferredEncounters: ['amphibious_assault', 'combined_arms', 'siege_column'],
    weatheredPct: 12,
    midToIronPct: 12,
    liquidIcePct: 0,
    useBurnedGrass: false,
  },
  glacier_outpost: {
    id: 'glacier_outpost',
    name: 'Glacier Outpost',
    bgPool: [10, 11, 12, 13],
    siPool: [5, 8, 9],
    families: { sparse: 3, stamps: 3, rivers: 2, rampart: 2, keeps: 2 },
    signature: ['hiding_snow', 'snowflake_tile', 'ice_ledges', 'waterfall'],
    overlays: { frost: 5 },
    preferredEncounters: ['blitzkrieg', 'pyro_ambush', 'combined_arms'],
    weatheredPct: 8,
    midToIronPct: 25,
    liquidIcePct: 55,
    useBurnedGrass: false,
  },
  scorched_wasteland: {
    id: 'scorched_wasteland',
    name: 'Scorched Wastes',
    bgPool: [3, 5, 6, 13],
    siPool: [4, 7, 9],
    families: { rampart: 3, keeps: 2, funnel: 2 },
    signature: ['breach_x', 'gatehouse', 'golden_v', 'routeway'],
    overlays: { scorch: 4, ruins: 3, rubble: 2 },
    preferredEncounters: ['siege_column', 'pyro_ambush', 'blitzkrieg'],
    weatheredPct: 40,
    midToIronPct: 20,
    liquidIcePct: 0,
    useBurnedGrass: true,
  },
  desert_dunes: {
    id: 'desert_dunes',
    name: 'Desert Maze',
    bgPool: [0, 3, 6, 9],
    siPool: [0, 3, 7],
    families: { maze: 4, funnel: 2, rampart: 2 },
    signature: ['corridor_maze', 'golden_v', 'breach_x', 'cloud_scatter'],
    overlays: { rubble: 3, ruins: 2 },
    preferredEncounters: ['blitzkrieg', 'siege_column', 'combined_arms'],
    weatheredPct: 18,
    midToIronPct: 10,
    liquidIcePct: 0,
    useBurnedGrass: false,
  },
  emerald_jungle: {
    id: 'emerald_jungle',
    name: 'Emerald Jungle',
    bgPool: [1, 7, 8, 11],
    siPool: [1, 2, 6],
    families: { maze: 3, rivers: 2, stamps: 2 },
    signature: ['grass_maze', 'flower_field', 'meander_river', 'final_fort'],
    overlays: { camouflage: 5, flood: 2 },
    preferredEncounters: ['pyro_ambush', 'sapper_trapline', 'amphibious_assault'],
    weatheredPct: 20,
    midToIronPct: 8,
    liquidIcePct: 0,
    useBurnedGrass: false,
  },
  crystal_sanctum: {
    id: 'crystal_sanctum',
    name: 'Crystal Sanctum',
    bgPool: [4, 10, 12, 13],
    siPool: [5, 8, 9],
    families: { stamps: 3, keeps: 2, grid: 2, gradient: 2 },
    signature: ['adornment', 'palace_steps', 'citadel', 'gradient_bands', 'snowflake_tile'],
    overlays: { spikes: 3, frost: 2 },
    preferredEncounters: ['blitzkrieg', 'combined_arms', 'siege_column'],
    weatheredPct: 8,
    midToIronPct: 30,
    liquidIcePct: 30,
    useBurnedGrass: false,
  },
  steel_citadel: {
    id: 'steel_citadel',
    name: 'Steel Citadel',
    bgPool: [4, 5, 11, 12],
    siPool: [3, 4, 8],
    families: { keeps: 3, grid: 2, funnel: 2 },
    signature: ['frame', 'final_fort', 'silk_road', 'chunnel', 'room_grid'],
    overlays: { spikes: 2, ruins: 2 },
    preferredEncounters: ['siege_column', 'sapper_trapline', 'combined_arms'],
    weatheredPct: 6,
    midToIronPct: 40,
    liquidIcePct: 10,
    useBurnedGrass: true,
  },
};

const BIOME_LIST: readonly BiomeId[] = [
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

const ENCOUNTER_NAMES: Record<EncounterThemeId, string> = {
  combined_arms: 'Combined Arms',
  blitzkrieg: 'Blitzkrieg',
  siege_column: 'Siege Column',
  pyro_ambush: 'Pyro Ambush',
  amphibious_assault: 'Amphibious',
  sapper_trapline: 'Sapper Line',
  boss_wave: 'Elite Siege',
};

// Per-archetype tier & threat cost matching ENEMY_ARCHETYPES in constants.ts
interface ArchetypeMeta {
  id: number;
  tier: 1 | 2 | 3;
  cost: number;
  isRed: boolean;
  role: 'grunt' | 'flanker' | 'pyro' | 'siege' | 'artillery' | 'sapper';
  amphibious: boolean;
  antiSkid: boolean;
}

const ARCHETYPE_META: readonly ArchetypeMeta[] = [
  { id: 0,  tier: 1, cost: 1, isRed: false, role: 'grunt',     amphibious: false, antiSkid: false },
  { id: 1,  tier: 1, cost: 2, isRed: true,  role: 'grunt',     amphibious: true,  antiSkid: false },
  { id: 2,  tier: 1, cost: 2, isRed: false, role: 'grunt',     amphibious: false, antiSkid: false },
  { id: 3,  tier: 2, cost: 3, isRed: true,  role: 'grunt',     amphibious: false, antiSkid: false },
  { id: 4,  tier: 1, cost: 2, isRed: false, role: 'flanker',   amphibious: false, antiSkid: false },
  { id: 5,  tier: 1, cost: 3, isRed: true,  role: 'flanker',   amphibious: false, antiSkid: true  },
  { id: 6,  tier: 2, cost: 3, isRed: false, role: 'flanker',   amphibious: false, antiSkid: false },
  { id: 7,  tier: 3, cost: 4, isRed: true,  role: 'flanker',   amphibious: false, antiSkid: false },
  { id: 8,  tier: 1, cost: 2, isRed: false, role: 'pyro',      amphibious: false, antiSkid: false },
  { id: 9,  tier: 2, cost: 3, isRed: true,  role: 'pyro',      amphibious: false, antiSkid: false },
  { id: 10, tier: 2, cost: 3, isRed: false, role: 'pyro',      amphibious: false, antiSkid: false },
  { id: 11, tier: 3, cost: 4, isRed: true,  role: 'pyro',      amphibious: false, antiSkid: false },
  { id: 12, tier: 2, cost: 4, isRed: false, role: 'siege',     amphibious: false, antiSkid: false },
  { id: 13, tier: 3, cost: 5, isRed: true,  role: 'siege',     amphibious: false, antiSkid: false },
  { id: 14, tier: 3, cost: 5, isRed: false, role: 'siege',     amphibious: false, antiSkid: false },
  { id: 15, tier: 3, cost: 6, isRed: true,  role: 'siege',     amphibious: true,  antiSkid: false },
  { id: 16, tier: 2, cost: 3, isRed: false, role: 'artillery', amphibious: false, antiSkid: false },
  { id: 17, tier: 2, cost: 4, isRed: true,  role: 'artillery', amphibious: true,  antiSkid: false },
  { id: 18, tier: 3, cost: 4, isRed: false, role: 'artillery', amphibious: false, antiSkid: false },
  { id: 19, tier: 3, cost: 5, isRed: true,  role: 'artillery', amphibious: false, antiSkid: true  },
  { id: 20, tier: 1, cost: 2, isRed: false, role: 'sapper',    amphibious: false, antiSkid: false },
  { id: 21, tier: 2, cost: 3, isRed: true,  role: 'sapper',    amphibious: false, antiSkid: true  },
  { id: 22, tier: 2, cost: 3, isRed: false, role: 'sapper',    amphibious: false, antiSkid: false },
  { id: 23, tier: 3, cost: 4, isRed: true,  role: 'sapper',    amphibious: false, antiSkid: false },
];

// --- Template / Overlay Selection ---

function pickOne<T>(arr: readonly T[], rng: DelphiRng): T {
  return arr[rng.random(arr.length)];
}

function pickWeighted<T>(items: readonly T[], weight: (t: T) => number, rng: DelphiRng): T {
  let total = 0;
  for (const it of items) total += weight(it);
  let roll = rng.random(Math.max(1, total));
  for (const it of items) {
    roll -= weight(it);
    if (roll < 0) return it;
  }
  return items[items.length - 1];
}

function selectTemplate(biome: BiomeSpec, difficulty: number, opts: RandomStageOptions, rng: DelphiRng): MapTemplate {
  if (opts.forceTemplate) {
    const forced = getMapTemplate(opts.forceTemplate);
    if (!forced) throw new Error(`Unknown map template: ${opts.forceTemplate}`);
    return forced;
  }
  const req = opts.requireTags ?? [];
  const exc = opts.excludeTags ?? [];
  let pool = MAP_TEMPLATES.filter(
    (t) =>
      (t.minDifficulty ?? 0) <= difficulty &&
      req.every((tag) => t.tags.includes(tag)) &&
      !exc.some((tag) => t.tags.includes(tag))
  );
  if (pool.length === 0) pool = MAP_TEMPLATES.filter((t) => req.every((tag) => t.tags.includes(tag)));
  if (pool.length === 0) pool = MAP_TEMPLATES.slice();
  const fresh = pool.filter(
    (t) => !(opts.avoidFamilies ?? []).includes(t.family) && !(opts.avoidTemplates ?? []).includes(t.id)
  );
  if (fresh.length > 0) pool = fresh;
  return pickWeighted(
    pool,
    (t) => t.weight * (biome.families[t.family] ?? 1) * (biome.signature.includes(t.id) ? 2 : 1),
    rng
  );
}

function selectOverlays(biome: BiomeSpec, template: MapTemplate, rng: DelphiRng): OverlayId[] {
  const roll = rng.random(100);
  const n = roll < 35 ? 0 : roll < 80 ? 1 : 2;
  const out: OverlayId[] = [];
  for (let k = 0; k < n; k++) {
    const pool = OVERLAYS.filter((o) => !out.includes(o.id) && !(o.excludeFamilies ?? []).includes(template.family));
    if (pool.length === 0) break;
    out.push(pickWeighted(pool, (o) => 2 * (biome.overlays[o.id] ?? 1), rng).id);
  }
  return out;
}

function makeTemplateCtx(rng: DelphiRng, difficulty: number, biome: BiomeSpec): TemplateCtx {
  const chance = (pct: number) => rng.random(100) < pct;
  // Harder maps: more weathered (1-hit) bricks; easier maps: more concrete in the "mid" tier
  const weatheredPct = Math.min(70, biome.weatheredPct + Math.max(0, difficulty - 2) * 6);
  return {
    rng,
    difficulty,
    biome: biome.id,
    r: (n) => rng.random(n),
    chance,
    range: (a, b) => a + rng.random(Math.max(0, b - a) + 1),
    pick: (arr) => arr[rng.random(arr.length)],
    soft: () => (chance(weatheredPct) ? M.Weathered : M.Brick),
    mid: () => (chance(biome.midToIronPct) ? M.Iron : M.Concrete),
    hard: () => M.Iron,
    anchor: () => M.Crystal,
    cover: () => (biome.useBurnedGrass && chance(60) ? M.Scorch : M.Grass),
    liquid: () => (chance(biome.liquidIcePct) ? M.Ice : M.Water),
  };
}

/** Default number of hard-block cells the connectivity repair may soften before a layout is re-rolled */
const DEFAULT_MAX_REPAIR = 16;
const MAX_LAYOUT_ATTEMPTS = 3;

interface CanvasResult {
  canvas: MapCanvas;
  template: MapTemplate;
  overlays: OverlayId[];
  baseModule: string;
  attempts: number;
}

/**
 * Builds the material canvas: template (+ random mirror flip) -> base module -> overlays -> gate exits
 * -> connectivity repair. A layout whose repair softens more than the template allows is re-rolled
 * (same template on the first retry, any template after that), then the bulwark and the iron cap apply.
 */
function buildCanvas(biome: BiomeSpec, difficulty: number, opts: RandomStageOptions, rng: DelphiRng): CanvasResult {
  const anchors = [...CORE_ANCHORS, ...(opts.extraAnchors ?? [])];
  const ctx = makeTemplateCtx(rng, difficulty, biome);
  let template = selectTemplate(biome, difficulty, opts, rng);
  for (let attempt = 1; ; attempt++) {
    const canvas = new MapCanvas();
    lockReservedCells(canvas, opts);
    template.build(canvas, ctx);
    if (rng.random(2) === 0) canvas.flipX();
    let baseModule = 'template';
    if (!template.fullCanvas) {
      const mod = pickOne(BASE_MODULES, rng);
      mod.build(canvas, ctx);
      baseModule = mod.id;
    }
    const overlays = opts.forceOverlays ? opts.forceOverlays.slice() : selectOverlays(biome, template, rng);
    for (const id of overlays) OVERLAYS.find((o) => o.id === id)!.apply(canvas, ctx);
    openGateExits(canvas);

    // The wave spawner uses any open top-row slot, so those must be reachable too (not just the 3 gates)
    const withSpawns = () => [...anchors, ...topSpawnSlots(canvas)];
    const repaired = repairConnectivity(canvas, withSpawns());
    if (repaired > (template.maxRepair ?? DEFAULT_MAX_REPAIR) && attempt < MAX_LAYOUT_ATTEMPTS) {
      if (attempt >= 2 && !opts.forceTemplate) template = selectTemplate(biome, difficulty, opts, rng);
      continue;
    }

    if (!opts.noFlag) placeBulwark(canvas, difficulty, rng, withSpawns());
    capIndestructible(canvas, rng, 26);
    repairConnectivity(canvas, withSpawns());
    // Finally open any sealed pocket (decorative iron / crystal boxes, water-locked islands); softening can
    // expose new open slots, so repeat until nothing changes
    while (repairConnectivity(canvas, openSlots(canvas)) > 0);
    return { canvas, template, overlays, baseModule, attempts: attempt };
  }
}

// Difficulty-driven Flag Fortress weights calibrated against Official 51-stage baseline
// (where 39/51 stages use full concrete, 5/51 use iron/concrete, and fragile walls are rare).
// Higher difficulty gradually shifts from iron/concrete toward brick, weathered brick, and breached/exposed defenses.
const FLAG_FORTRESS_WEIGHTS_BY_DIFF: readonly Readonly<Record<FlagFortressId, number>>[] = [
  // 0: Very Easy — Iron & Concrete only
  { iron_bunker: 55, concrete_fort: 45, reinforced_brick: 0, classic_brick: 0, weathered_brick: 0, breached_gate: 0, exposed_outpost: 0 },
  // 1: Easy — Full Concrete & Iron dominant
  { iron_bunker: 30, concrete_fort: 60, reinforced_brick: 10, classic_brick: 0, weathered_brick: 0, breached_gate: 0, exposed_outpost: 0 },
  // 2: Normal — Mostly Full Concrete (matching official campaign), occasional iron/reinforced/brick
  { iron_bunker: 10, concrete_fort: 60, reinforced_brick: 20, classic_brick: 10, weathered_brick: 0, breached_gate: 0, exposed_outpost: 0 },
  // 3: Hard — Mix of Concrete, Reinforced Brick, and Classic Brick, rare weathered
  { iron_bunker: 0, concrete_fort: 35, reinforced_brick: 30, classic_brick: 25, weathered_brick: 10, breached_gate: 0, exposed_outpost: 0 },
  // 4: Evil — Classic & Weathered Brick dominant, occasional breached gate
  { iron_bunker: 0, concrete_fort: 10, reinforced_brick: 20, classic_brick: 35, weathered_brick: 25, breached_gate: 10, exposed_outpost: 0 },
  // 5: Hell — Fragile brick, breached gates, and rare exposed outposts
  { iron_bunker: 0, concrete_fort: 0, reinforced_brick: 5, classic_brick: 20, weathered_brick: 30, breached_gate: 30, exposed_outpost: 15 },
];

const FLAG_FORTRESS_IDS: readonly FlagFortressId[] = [
  'iron_bunker',
  'concrete_fort',
  'reinforced_brick',
  'classic_brick',
  'weathered_brick',
  'breached_gate',
  'exposed_outpost',
];

function selectFlagFortress(
  difficulty: number,
  stageNumber: number,
  biome: BiomeSpec,
  isMilestone: boolean,
  rng: DelphiRng
): FlagFortressId {
  const diffIdx = Math.max(0, Math.min(FLAG_FORTRESS_WEIGHTS_BY_DIFF.length - 1, difficulty));
  const base = FLAG_FORTRESS_WEIGHTS_BY_DIFF[diffIdx];

  const weights: Record<FlagFortressId, number> = { ...base };

  // Depth pressure: deeper runs gradually increase odds of more fragile defenses (within unlocked tiers)
  if (stageNumber >= 6) {
    if (weights.weathered_brick > 0) weights.weathered_brick += 8;
    if (weights.breached_gate > 0) weights.breached_gate += 8;
    if (weights.exposed_outpost > 0) weights.exposed_outpost += 6;
  }

  // Boss milestones avoid completely bare Flag unless on Hell, keeping a dramatic breachable defense
  if (isMilestone && diffIdx < 5 && weights.exposed_outpost > 0) {
    weights.breached_gate += weights.exposed_outpost;
    weights.exposed_outpost = 0;
  }

  // Subtle biome flavor (only boosts already-allowed fortress types so difficulty bounds stay strict)
  if (biome.id === 'iron_foundry') {
    if (weights.iron_bunker > 0) weights.iron_bunker += 12;
    if (weights.concrete_fort > 0) weights.concrete_fort += 10;
  } else if (biome.id === 'overgrown_ruins' || biome.id === 'scorched_wasteland') {
    if (weights.weathered_brick > 0) weights.weathered_brick += 10;
  }

  let total = 0;
  for (const id of FLAG_FORTRESS_IDS) total += weights[id];
  let roll = rng.random(Math.max(1, total));
  for (const id of FLAG_FORTRESS_IDS) {
    roll -= weights[id];
    if (roll < 0) return id;
  }
  return 'classic_brick';
}

function shapeSpawnZonesAndFlagFortress(
  layer0: Int16Array,
  layer1: Int16Array,
  stageNumber: number,
  difficulty: number,
  biome: BiomeSpec,
  isMilestone: boolean,
  rng: DelphiRng,
  noFlag = false
): FlagFortressId | 'none' {
  const clearRect = (x: number, y: number, w: number, h: number) => {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const cx = x + dx;
        const cy = y + dy;
        if (cx >= 0 && cx < PLAY_COLS && cy >= 0 && cy < PLAY_ROWS) {
          layer0[cy * PLAY_COLS + cx] = -1;
          layer1[cy * PLAY_COLS + cx] = -1;
        }
      }
    }
  };
  const set1 = (x: number, y: number, v: number) => {
    if (x >= 0 && x < PLAY_COLS && y >= 0 && y < PLAY_ROWS) layer1[y * PLAY_COLS + x] = v;
  };

  // 1. Top enemy spawn gates: always open left (0..1, 0..1), center (19..20, 0..1), right (38..39, 0..1)
  clearRect(0, 0, 2, 2);
  clearRect(18, 0, 4, 2);
  clearRect(38, 0, 2, 2);
  // Also ensure exit row directly beneath the 3 primary gates has no hard blocker (water/iron/crystal)
  for (const gx of [0, 19, 38]) {
    for (let dx = 0; dx < 2; dx++) {
      for (let dy = 2; dy < 4; dy++) {
        const idx = dy * PLAY_COLS + (gx + dx);
        if (layer0[idx] >= 4) layer0[idx] = -1;
        if (layer1[idx] >= 56) layer1[idx] = 24 + rng.random(4);
      }
    }
  }

  // 2. Player spawns (P1: 16..17, 27..29; P2: 22..23, 27..29), Flag interior (19..20, 28..29), and Flag apron
  clearRect(16, 27, 2, 3);
  clearRect(22, 27, 2, 3);
  clearRect(19, 28, 2, 2);
  // Clear layer0 under bottom spawn strip (matches TileMap.loadStage 17..24, 28..30 in 1-indexed)
  for (let y = 27; y <= 29; y++) {
    for (let x = 16; x <= 23; x++) {
      layer0[y * PLAY_COLS + x] = -1;
    }
  }
  // Clear immediate exit apron above players & flag (x: 16..23, y: 25..26) of hard blockers
  for (let y = 25; y <= 26; y++) {
    for (let x = 16; x <= 23; x++) {
      const idx = y * PLAY_COLS + x;
      if (layer0[idx] >= 4) layer0[idx] = -1;
      if (layer1[idx] >= 40) layer1[idx] = -1;
    }
  }

  // 3. Difficulty-driven Flag Fortress (ring: x=18..21 y=27, and x=18/21 y=28..29)
  if (noFlag) {
    // Flagless arena: open the whole base strip so the bottom plays like the rest of the map
    clearRect(18, 27, 4, 3);
    return 'none';
  }
  const fortress = selectFlagFortress(difficulty, stageNumber, biome, isMilestone, rng);
  const brick = () => 24 + rng.random(4);
  const halfBrickTop = () => 28 + rng.random(2);
  const halfBrickLeft = () => 34 + rng.random(2);
  const halfBrickRight = () => 30 + rng.random(2);
  const concrete = () => 40 + rng.random(4);
  const iron = () => 56 + rng.random(4);
  const grass = () => (biome.useBurnedGrass ? 12 : 8) + rng.random(4);

  // Clear ring before painting the selected fortress variant
  for (let x = 18; x <= 21; x++) set1(x, 27, -1);
  set1(18, 28, -1);
  set1(18, 29, -1);
  set1(21, 28, -1);
  set1(21, 29, -1);

  switch (fortress) {
    case 'iron_bunker': {
      // Very Easy has a chance for full iron ring; otherwise iron roof + concrete pillars
      const fullIron = difficulty === 0 && rng.random(100) < 55;
      for (let x = 18; x <= 21; x++) set1(x, 27, iron());
      set1(18, 28, fullIron ? iron() : concrete());
      set1(18, 29, fullIron ? iron() : concrete());
      set1(21, 28, fullIron ? iron() : concrete());
      set1(21, 29, fullIron ? iron() : concrete());
      break;
    }

    case 'concrete_fort': {
      for (let x = 18; x <= 21; x++) set1(x, 27, concrete());
      set1(18, 28, concrete());
      set1(18, 29, concrete());
      set1(21, 28, concrete());
      set1(21, 29, concrete());
      break;
    }

    case 'reinforced_brick': {
      const solidRoof = rng.random(2) === 0;
      for (let x = 18; x <= 21; x++) {
        const isCorner = x === 18 || x === 21;
        set1(x, 27, solidRoof || isCorner ? concrete() : brick());
      }
      set1(18, 28, brick());
      set1(18, 29, brick());
      set1(21, 28, brick());
      set1(21, 29, brick());
      break;
    }

    case 'classic_brick': {
      for (let x = 18; x <= 21; x++) set1(x, 27, brick());
      set1(18, 28, brick());
      set1(18, 29, brick());
      set1(21, 28, brick());
      set1(21, 29, brick());
      break;
    }

    case 'weathered_brick': {
      // Fragile mix of half-bricks and full bricks (1-hit breachable segments)
      set1(18, 27, brick());
      set1(19, 27, halfBrickTop());
      set1(20, 27, halfBrickTop());
      set1(21, 27, brick());
      set1(18, 28, rng.random(2) === 0 ? halfBrickLeft() : brick());
      set1(18, 29, halfBrickLeft());
      set1(21, 28, rng.random(2) === 0 ? halfBrickRight() : brick());
      set1(21, 29, halfBrickRight());
      break;
    }

    case 'breached_gate': {
      // Open or grass-screened front firing slot, protected only on corners & sides
      set1(18, 27, brick());
      set1(21, 27, brick());
      if (biome.id === 'overgrown_ruins' || rng.random(100) < 40) {
        set1(19, 27, grass());
        set1(20, 27, grass());
      }
      set1(18, 28, brick());
      set1(18, 29, halfBrickLeft());
      set1(21, 28, brick());
      set1(21, 29, halfBrickRight());
      break;
    }

    case 'exposed_outpost': {
      // High-pressure bare Flag: no roof, only minimal corner bollards or grass camouflage
      if (rng.random(100) < 55) {
        set1(18, 27, halfBrickTop());
        set1(21, 27, halfBrickTop());
      } else if (biome.id === 'overgrown_ruins') {
        for (let x = 18; x <= 21; x++) set1(x, 27, grass());
      }
      break;
    }
  }

  // Optional outer wing buffers beside player spawns (x=15 and x=24, y=27..28)
  if (rng.random(100) < 55) {
    const wingTile = biome.id === 'overgrown_ruins' ? grass : brick;
    for (let y = 27; y <= 28; y++) {
      if (layer0[y * PLAY_COLS + 15] < 4) set1(15, y, wingTile());
      if (layer0[y * PLAY_COLS + 24] < 4) set1(24, y, wingTile());
    }
  }

  return fortress;
}

// --- Budget-Driven Enemy Squad Director ---

function getArchetypeWeight(
  meta: ArchetypeMeta,
  theme: EncounterThemeId,
  biome: BiomeId,
  stageNumber: number
): number {
  let w = 10;

  // Encounter role synergy
  switch (theme) {
    case 'combined_arms':
      if (meta.role === 'grunt') w = 22;
      else if (meta.role === 'flanker') w = 18;
      else if (meta.role === 'artillery' || meta.role === 'pyro') w = 14;
      else w = 12;
      break;
    case 'blitzkrieg':
      if (meta.role === 'flanker') w = 36;
      else if (meta.role === 'grunt') w = 18;
      else if (meta.role === 'pyro') w = 10;
      else w = 6;
      break;
    case 'siege_column':
      if (meta.role === 'siege') w = 32;
      else if (meta.role === 'artillery') w = 28;
      else if (meta.role === 'grunt') w = 16;
      else w = 7;
      break;
    case 'pyro_ambush':
      if (meta.role === 'pyro') w = 38;
      else if (meta.role === 'flanker') w = 18;
      else if (meta.role === 'sapper') w = 14;
      else w = 8;
      break;
    case 'amphibious_assault':
      if (meta.amphibious) w = 42;
      else if (meta.role === 'artillery') w = 22;
      else if (meta.role === 'flanker') w = 16;
      else w = 8;
      break;
    case 'sapper_trapline':
      if (meta.role === 'sapper') w = 36;
      else if (meta.role === 'flanker') w = 20;
      else if (meta.role === 'grunt') w = 16;
      else w = 8;
      break;
    case 'boss_wave':
      if (meta.tier === 3) w = 30;
      else if (meta.tier === 2) w = 24;
      else w = 10;
      if (meta.role === 'siege' || meta.role === 'artillery') w += 12;
      break;
  }

  // Biome terrain bonuses
  if (biome === 'river_delta' && meta.amphibious) w += 14;
  if (biome === 'glacier_outpost' && meta.antiSkid) w += 14;
  if ((biome === 'overgrown_ruins' || biome === 'emerald_jungle') && meta.role === 'pyro') w += 12;
  if (biome === 'steel_citadel' && (meta.role === 'siege' || meta.role === 'artillery')) w += 12;
  if (biome === 'desert_dunes' && (meta.role === 'flanker' || meta.role === 'artillery')) w += 10;
  if (biome === 'crystal_sanctum' && (meta.role === 'flanker' || meta.role === 'siege')) w += 10;

  // Late-stage tier scaling: gradually shift weight toward Tier 2/3
  if (stageNumber >= 6 && meta.tier === 1) {
    w = Math.max(4, Math.trunc(w * 0.65));
  }
  if (stageNumber >= 8 && meta.tier === 3) {
    w = Math.trunc(w * 1.35);
  }

  return w;
}

function generateEnemySquad(
  stageNumber: number,
  difficulty: number,
  theme: EncounterThemeId,
  biome: BiomeId,
  isMilestone: boolean,
  rng: DelphiRng
): { enemyCounts: number[]; enemyAppearMax: number; threatBudget: number; totalEnemies: number; redEnemies: number } {
  const safeStage = Math.max(1, stageNumber);
  const diffCfg = DIFFICULTIES[Math.max(0, Math.min(DIFFICULTIES.length - 1, difficulty))];

  // Tier gating by depth
  const maxTier: 1 | 2 | 3 = safeStage === 1 ? 1 : safeStage <= 3 ? 2 : 3;

  // Threat budget scales smoothly with stage depth and difficulty
  const rawBudget = 24 + safeStage * 7 + Math.floor(safeStage * safeStage * 0.25) + (isMilestone ? 14 : 0);
  const threatBudget = Math.max(18, Math.round((rawBudget * diffCfg.enemyCountPct) / 100));

  // Target total count bounds keep pacing crisp
  const minCount = Math.min(24, 12 + Math.floor(safeStage * 0.8));
  const maxCount = Math.min(48, 22 + Math.floor(safeStage * 1.4) + (isMilestone ? 4 : 0));

  // Target Red ratio (cookie loot economy)
  const targetRedRatio = isMilestone ? 0.34 : 0.28;

  const eligible = ARCHETYPE_META.filter((m) => m.tier <= maxTier);
  const enemyCounts = new Array<number>(ENEMY_ARCHETYPES.length).fill(0);

  let spent = 0;
  let total = 0;
  let redCount = 0;

  const pickWeighted = (pool: readonly ArchetypeMeta[]): ArchetypeMeta => {
    let totalW = 0;
    const weights = pool.map((m) => {
      const w = getArchetypeWeight(m, theme, biome, safeStage);
      totalW += w;
      return w;
    });
    let roll = rng.random(Math.max(1, totalW));
    for (let i = 0; i < pool.length; i++) {
      roll -= weights[i];
      if (roll < 0) return pool[i];
    }
    return pool[pool.length - 1];
  };

  // Spend threat budget while respecting Red ratio & total bounds
  let guard = 0;
  while ((spent < threatBudget || total < minCount) && total < maxCount && guard < 200) {
    guard++;
    const curRedRatio = total > 0 ? redCount / total : 0;
    const wantRed = curRedRatio < targetRedRatio - 0.04;
    const avoidRed = curRedRatio > targetRedRatio + 0.06;

    let pool = eligible;
    if (wantRed) {
      const reds = eligible.filter((m) => m.isRed);
      if (reds.length > 0) pool = reds;
    } else if (avoidRed) {
      const nonReds = eligible.filter((m) => !m.isRed);
      if (nonReds.length > 0) pool = nonReds;
    }

    // Prefer affordable units when near budget cap (unless still below minCount)
    const remaining = threatBudget - spent;
    if (total >= minCount && remaining > 0) {
      const affordable = pool.filter((m) => m.cost <= remaining + 1);
      if (affordable.length > 0) pool = affordable;
    }

    const chosen = pickWeighted(pool);
    enemyCounts[chosen.id]++;
    spent += chosen.cost;
    total++;
    if (chosen.isRed) redCount++;
  }

  // Guarantee at least 3 Red enemies so player always gets meaningful cookie drops
  const minReds = Math.min(total, isMilestone ? 5 : 3);
  const redEligible = eligible.filter((m) => m.isRed);
  while (redCount < minReds && redEligible.length > 0) {
    const chosen = pickWeighted(redEligible);
    enemyCounts[chosen.id]++;
    total++;
    redCount++;
    spent += chosen.cost;
  }

  // Concurrent enemies on field scales smoothly with stage + difficulty
  const rawAppear = 5 + Math.floor(safeStage / 2) + (isMilestone ? 2 : 0);
  const scaledAppear = Math.round((rawAppear * diffCfg.maxAppearPct) / 100);
  const enemyAppearMax = Math.max(4, Math.min(20, scaledAppear));

  return {
    enemyCounts,
    enemyAppearMax,
    threatBudget: spent,
    totalEnemies: total,
    redEnemies: redCount,
  };
}

// --- Public Entry Point ---

export function generateEnhancedRandomStage(
  stageNumber: number,
  rng: DelphiRng,
  options: RandomStageOptions = {}
): GeneratedStageResult {
  const safeStage = Math.max(1, stageNumber);
  const difficulty = Math.max(0, Math.min(DIFFICULTIES.length - 1, options.difficulty ?? 2));
  const isMilestone = safeStage % 5 === 0;

  // 1. Biome & encounter; milestones fight on a boss-ready arena
  const biomeId = options.forceBiome ?? pickOne(BIOME_LIST, rng);
  const biome = BIOMES[biomeId];
  const encounterId: EncounterThemeId =
    options.forceEncounter ?? (isMilestone ? 'boss_wave' : pickOne(biome.preferredEncounters, rng));
  const opts: RandomStageOptions =
    isMilestone && !options.requireTags ? { ...options, requireTags: ['boss_ok'] } : options;

  // 2. Template layout on the 40x30 material canvas (connectivity-repaired, bulwark placed)
  const built = buildCanvas(biome, difficulty, opts, rng);

  // 3. Paint tiles, then the difficulty-driven Flag fortress around the (locked, empty) base strip
  const layer0 = new Int16Array(PLAY_COLS * PLAY_ROWS);
  const layer1 = new Int16Array(PLAY_COLS * PLAY_ROWS);
  paintCanvas(built.canvas, rng, layer0, layer1);
  const flagFortress = shapeSpawnZonesAndFlagFortress(
    layer0,
    layer1,
    safeStage,
    difficulty,
    biome,
    isMilestone,
    rng,
    options.noFlag
  );
  const metrics = layoutMetrics(layer0, layer1);

  // 4. Budget-Driven Enemy Squad Setup
  const squad = generateEnemySquad(safeStage, difficulty, encounterId, biomeId, isMilestone, rng);

  // 5. Visual Polish & Metadata
  const bgIdx = pickOne(biome.bgPool, rng);
  const siIdx = pickOne(biome.siPool, rng);
  const prefix = isMilestone ? `Stage ${safeStage} [BOSS]` : `Stage ${safeStage}`;
  const caption = `${prefix} - ${built.template.name} (${ENCOUNTER_NAMES[encounterId]})`;

  const stage: StageData = {
    index: safeStage - 1,
    caption,
    bgBitmap: `BG${bgIdx.toString().padStart(2, '0')}.jpg`,
    bgColor: '#000000',
    bgHTile: true,
    bgVTile: true,
    enemyCounts: squad.enemyCounts,
    enemyAppearMax: squad.enemyAppearMax,
    difficultyExcludeMask: 0,
    includeMaxSpeedPower: true,
    includeMaxCaissonArmor: true,
    siBitmap: `SI${siIdx.toString().padStart(2, '0')}.jpg`,
    layer0,
    layer1,
  };

  const meta: GeneratedStageMeta = {
    stageNumber: safeStage,
    difficulty,
    family: built.template.family,
    template: built.template.id,
    templateName: built.template.name,
    tags: built.template.tags,
    overlays: built.overlays,
    baseModule: built.baseModule,
    biome: biomeId,
    biomeName: biome.name,
    encounter: encounterId,
    encounterName: ENCOUNTER_NAMES[encounterId],
    flagFortress,
    isMilestone,
    threatBudget: squad.threatBudget,
    totalEnemies: squad.totalEnemies,
    redEnemies: squad.redEnemies,
    solidRatio: metrics.solidRatio,
    indestructibleRatio: metrics.indestructibleRatio,
    edge2: metrics.edge2,
    edge4: metrics.edge4,
    mirrorLR: metrics.mirrorLR,
    attempts: built.attempts,
  };

  return { stage, meta };
}
