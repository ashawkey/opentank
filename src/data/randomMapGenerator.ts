import {
  DIFFICULTIES,
  ENEMY_ARCHETYPES,
  PLAY_COLS,
  PLAY_ROWS,
} from './constants';
import { DelphiRng } from '../engine/rng';
import type { StageData } from './stageLoader';

const BLOCK_COLS = PLAY_COLS / 2; // 20
const BLOCK_ROWS = PLAY_ROWS / 2; // 15

export type LayoutArchetypeId =
  | 'urban_grid'
  | 'twin_bridges'
  | 'concentric_citadel'
  | 'trench_cavern'
  | 'island_archipelago'
  | 'bunker_gauntlet'
  | 'frozen_basin'
  | 'room_of_grid'
  | 'diamond_star'
  | 'desert_maze'
  | 'grass_sea'
  | 'iron_chunnel'
  | 'great_wall'
  | 'boss_arena';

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

export type EnvVariantId =
  | 'standard'
  | 'frozen_roads'
  | 'overgrown_cover'
  | 'flooded_flanks'
  | 'ruined_masonry'
  | 'crystal_obelisks';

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
  layout: LayoutArchetypeId;
  layoutName: string;
  biome: BiomeId;
  biomeName: string;
  envVariant: EnvVariantId;
  envVariantName: string;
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
}

export interface GeneratedStageResult {
  stage: StageData;
  meta: GeneratedStageMeta;
}

export interface RandomStageOptions {
  difficulty?: number;
  forceLayout?: LayoutArchetypeId;
  forceBiome?: BiomeId;
  forceEnvVariant?: EnvVariantId;
  forceEncounter?: EncounterThemeId;
  /** Flagless arena: no Flag fortress, the base area is left open (mod modes that remove the Flag) */
  noFlag?: boolean;
}

// Abstract block cell types for the 20x15 macro-layout grid
const enum MacroCell {
  Empty = 0,
  SoftWall = 1,      // Brick / weathered brick
  HeavyWall = 2,     // Concrete
  HardWall = 3,      // Iron
  AnchorWall = 4,    // Crystal
  Water = 5,         // Layer 0 water
  Ice = 6,           // Layer 0 ice
  Grass = 7,         // Layer 1 grass
  BurnedGrass = 8,   // Layer 1 burned grass
  Bridge = 9,        // Passable floor over water (may get concrete/brick cheeks)
}

interface BiomeSpec {
  id: BiomeId;
  name: string;
  bgPool: readonly number[];
  siPool: readonly number[];
  preferredLayouts: readonly LayoutArchetypeId[];
  preferredEncounters: readonly EncounterThemeId[];
  softWallToWeatheredPct: number;
  heavyWallToIronPct: number;
  grassAccentPct: number;
  iceAccentPct: number;
  useBurnedGrass: boolean;
}

const BIOMES: Record<BiomeId, BiomeSpec> = {
  classic_brickyard: {
    id: 'classic_brickyard',
    name: 'Brickyard',
    bgPool: [0, 1, 2, 3],
    siPool: [0, 1, 2],
    preferredLayouts: ['urban_grid', 'great_wall', 'room_of_grid', 'concentric_citadel'],
    preferredEncounters: ['combined_arms', 'blitzkrieg', 'sapper_trapline'],
    softWallToWeatheredPct: 12,
    heavyWallToIronPct: 15,
    grassAccentPct: 12,
    iceAccentPct: 0,
    useBurnedGrass: false,
  },
  iron_foundry: {
    id: 'iron_foundry',
    name: 'Iron Foundry',
    bgPool: [4, 5, 6, 12],
    siPool: [3, 4, 5],
    preferredLayouts: ['concentric_citadel', 'bunker_gauntlet', 'iron_chunnel', 'room_of_grid'],
    preferredEncounters: ['siege_column', 'combined_arms', 'sapper_trapline'],
    softWallToWeatheredPct: 8,
    heavyWallToIronPct: 45,
    grassAccentPct: 4,
    iceAccentPct: 0,
    useBurnedGrass: true,
  },
  overgrown_ruins: {
    id: 'overgrown_ruins',
    name: 'Overgrown Ruins',
    bgPool: [1, 7, 8, 9],
    siPool: [1, 6, 7],
    preferredLayouts: ['trench_cavern', 'grass_sea', 'urban_grid', 'room_of_grid'],
    preferredEncounters: ['pyro_ambush', 'sapper_trapline', 'combined_arms'],
    softWallToWeatheredPct: 35,
    heavyWallToIronPct: 10,
    grassAccentPct: 35,
    iceAccentPct: 0,
    useBurnedGrass: false,
  },
  river_delta: {
    id: 'river_delta',
    name: 'River Delta',
    bgPool: [2, 8, 10, 11],
    siPool: [2, 6, 8],
    preferredLayouts: ['twin_bridges', 'island_archipelago', 'bunker_gauntlet', 'diamond_star'],
    preferredEncounters: ['amphibious_assault', 'combined_arms', 'siege_column'],
    softWallToWeatheredPct: 15,
    heavyWallToIronPct: 18,
    grassAccentPct: 22,
    iceAccentPct: 0,
    useBurnedGrass: false,
  },
  glacier_outpost: {
    id: 'glacier_outpost',
    name: 'Glacier Outpost',
    bgPool: [10, 11, 12, 13],
    siPool: [5, 8, 9],
    preferredLayouts: ['frozen_basin', 'diamond_star', 'island_archipelago', 'concentric_citadel'],
    preferredEncounters: ['blitzkrieg', 'pyro_ambush', 'combined_arms'],
    softWallToWeatheredPct: 10,
    heavyWallToIronPct: 30,
    grassAccentPct: 5,
    iceAccentPct: 38,
    useBurnedGrass: false,
  },
  scorched_wasteland: {
    id: 'scorched_wasteland',
    name: 'Scorched Wastes',
    bgPool: [3, 5, 6, 13],
    siPool: [4, 7, 9],
    preferredLayouts: ['trench_cavern', 'bunker_gauntlet', 'great_wall', 'urban_grid'],
    preferredEncounters: ['siege_column', 'pyro_ambush', 'blitzkrieg'],
    softWallToWeatheredPct: 40,
    heavyWallToIronPct: 25,
    grassAccentPct: 18,
    iceAccentPct: 0,
    useBurnedGrass: true,
  },
  // 4 additional classic biomes inspired by Official Stage.dat (Desert, Grass Sea, Crystal Sanctum, Steel Citadel)
  desert_dunes: {
    id: 'desert_dunes',
    name: 'Desert Maze',
    bgPool: [0, 3, 6, 9],
    siPool: [0, 3, 7],
    preferredLayouts: ['desert_maze', 'great_wall', 'bunker_gauntlet', 'diamond_star'],
    preferredEncounters: ['blitzkrieg', 'siege_column', 'combined_arms'],
    softWallToWeatheredPct: 18,
    heavyWallToIronPct: 12,
    grassAccentPct: 0,
    iceAccentPct: 0,
    useBurnedGrass: false,
  },
  emerald_jungle: {
    id: 'emerald_jungle',
    name: 'Emerald Jungle',
    bgPool: [1, 7, 8, 11],
    siPool: [1, 2, 6],
    preferredLayouts: ['grass_sea', 'trench_cavern', 'twin_bridges', 'room_of_grid'],
    preferredEncounters: ['pyro_ambush', 'sapper_trapline', 'amphibious_assault'],
    softWallToWeatheredPct: 22,
    heavyWallToIronPct: 8,
    grassAccentPct: 55,
    iceAccentPct: 0,
    useBurnedGrass: false,
  },
  crystal_sanctum: {
    id: 'crystal_sanctum',
    name: 'Crystal Sanctum',
    bgPool: [4, 10, 12, 13],
    siPool: [5, 8, 9],
    preferredLayouts: ['diamond_star', 'concentric_citadel', 'frozen_basin', 'room_of_grid'],
    preferredEncounters: ['blitzkrieg', 'combined_arms', 'siege_column'],
    softWallToWeatheredPct: 10,
    heavyWallToIronPct: 35,
    grassAccentPct: 6,
    iceAccentPct: 22,
    useBurnedGrass: false,
  },
  steel_citadel: {
    id: 'steel_citadel',
    name: 'Steel Citadel',
    bgPool: [4, 5, 11, 12],
    siPool: [3, 4, 8],
    preferredLayouts: ['iron_chunnel', 'room_of_grid', 'concentric_citadel', 'bunker_gauntlet'],
    preferredEncounters: ['siege_column', 'sapper_trapline', 'combined_arms'],
    softWallToWeatheredPct: 6,
    heavyWallToIronPct: 52,
    grassAccentPct: 6,
    iceAccentPct: 10,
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

const LAYOUT_NAMES: Record<LayoutArchetypeId, string> = {
  urban_grid: 'Urban Grid',
  twin_bridges: 'Twin Bridges',
  concentric_citadel: 'Citadel',
  trench_cavern: 'Trench Maze',
  island_archipelago: 'Archipelago',
  bunker_gauntlet: 'Bunker Line',
  frozen_basin: 'Frozen Basin',
  room_of_grid: 'Room Grid',
  diamond_star: 'Diamond Star',
  desert_maze: 'Desert Maze',
  grass_sea: 'Grass Sea',
  iron_chunnel: 'Iron Chunnel',
  great_wall: 'Great Wall',
  boss_arena: 'Boss Citadel',
};

const ENV_VARIANT_NAMES: Record<EnvVariantId, string> = {
  standard: 'Standard',
  frozen_roads: 'Frozen Roads',
  overgrown_cover: 'Overgrown',
  flooded_flanks: 'Flooded Flanks',
  ruined_masonry: 'Ruined Masonry',
  crystal_obelisks: 'Crystal Obelisks',
};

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

function pickOne<T>(arr: readonly T[], rng: DelphiRng): T {
  return arr[rng.random(arr.length)];
}

// --- 20x15 Macro Grid Helpers ---

class MacroGrid {
  readonly cells = new Uint8Array(BLOCK_COLS * BLOCK_ROWS);

  get(bx: number, by: number): MacroCell {
    if (bx < 0 || bx >= BLOCK_COLS || by < 0 || by >= BLOCK_ROWS) return MacroCell.Empty;
    return this.cells[by * BLOCK_COLS + bx] as MacroCell;
  }

  set(bx: number, by: number, val: MacroCell): void {
    if (bx < 0 || bx >= BLOCK_COLS || by < 0 || by >= BLOCK_ROWS) return;
    this.cells[by * BLOCK_COLS + bx] = val;
  }

  setSym(bx: number, by: number, val: MacroCell): void {
    this.set(bx, by, val);
    this.set(BLOCK_COLS - 1 - bx, by, val);
  }

  fillRect(x: number, y: number, w: number, h: number, val: MacroCell): void {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        this.set(x + dx, y + dy, val);
      }
    }
  }

  fillRectSym(x: number, y: number, w: number, h: number, val: MacroCell): void {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        this.setSym(x + dx, y + dy, val);
      }
    }
  }

  mirrorLeftToRight(): void {
    for (let by = 0; by < BLOCK_ROWS; by++) {
      for (let bx = 0; bx < BLOCK_COLS / 2; bx++) {
        const v = this.get(bx, by);
        this.set(BLOCK_COLS - 1 - bx, by, v);
      }
    }
  }
}

// --- 8 Macro Layout Synthesizers ---

function buildUrbanGrid(grid: MacroGrid, rng: DelphiRng): void {
  // Street avenues at regular intervals; rectangular city blocks filled with soft/heavy walls
  const vLanes = [0, 4, 9, 10, 15, 19];
  const hLanes = [0, 4, 8, 12];
  const isLane = (bx: number, by: number) => vLanes.includes(bx) || hLanes.includes(by);

  // Fill half-map city blocks
  for (let by = 1; by < BLOCK_ROWS - 2; by++) {
    for (let bx = 1; bx < BLOCK_COLS / 2; bx++) {
      if (isLane(bx, by)) continue;
      // Leave occasional courtyards/plazas
      if (bx >= 5 && bx <= 8 && by >= 5 && by <= 7 && rng.random(100) < 35) {
        grid.set(bx, by, MacroCell.Grass);
        continue;
      }
      const r = rng.random(100);
      if (r < 52) grid.set(bx, by, MacroCell.SoftWall);
      else if (r < 76) grid.set(bx, by, MacroCell.HeavyWall);
      else if (r < 84) grid.set(bx, by, MacroCell.HardWall);
      else if (r < 92) grid.set(bx, by, MacroCell.Grass);
      else grid.set(bx, by, MacroCell.Empty);
    }
  }

  // Add corner bollards at key intersections
  if (rng.random(2) === 0) {
    grid.set(3, 3, MacroCell.AnchorWall);
    grid.set(6, 7, MacroCell.HardWall);
  } else {
    grid.set(5, 3, MacroCell.HardWall);
    grid.set(3, 9, MacroCell.AnchorWall);
  }

  // Carve cross-alleys through blocks for flanking
  const alleyY = 2 + rng.random(2);
  grid.fillRect(1, alleyY, 8, 1, MacroCell.Empty);
  const alleyY2 = 9 + rng.random(2);
  grid.fillRect(1, alleyY2, 7, 1, MacroCell.Empty);

  grid.mirrorLeftToRight();
}

function buildTwinBridges(grid: MacroGrid, rng: DelphiRng): void {
  // Horizontal or stepped river cutting across mid-map
  const riverY = 5 + rng.random(3); // 5..7
  const riverThickness = 2;
  for (let bx = 0; bx < BLOCK_COLS / 2; bx++) {
    const wave = bx >= 4 && bx <= 6 ? (rng.random(3) - 1) : 0;
    const ry = Math.max(4, Math.min(8, riverY + wave));
    for (let dy = 0; dy < riverThickness; dy++) {
      grid.set(bx, ry + dy, MacroCell.Water);
    }
  }
  grid.mirrorLeftToRight();

  // Carve 2 or 3 symmetrical bridges
  const sideBridgeX = 2 + rng.random(3); // 2..4 (mirrored to 15..17)
  for (let by = riverY - 1; by <= riverY + riverThickness; by++) {
    grid.setSym(sideBridgeX, by, MacroCell.Bridge);
    // Bridgehead cover
    if (by === riverY - 1 || by === riverY + riverThickness) {
      grid.setSym(sideBridgeX - 1, by, MacroCell.HeavyWall);
      grid.setSym(sideBridgeX + 1, by, MacroCell.SoftWall);
    }
  }

  // Optional center bridge (sometimes barricaded with brick/concrete)
  if (rng.random(100) < 70) {
    for (let by = riverY - 1; by <= riverY + riverThickness; by++) {
      grid.set(9, by, MacroCell.Bridge);
      grid.set(10, by, MacroCell.Bridge);
    }
    if (rng.random(2) === 0) {
      grid.set(9, riverY, MacroCell.SoftWall);
      grid.set(10, riverY, MacroCell.SoftWall);
    }
  }

  // North & South shore defensive structures
  for (let bx = 1; bx < BLOCK_COLS / 2; bx++) {
    if (bx === sideBridgeX) continue;
    if (rng.random(100) < 55) {
      grid.setSym(bx, 2, rng.random(100) < 65 ? MacroCell.SoftWall : MacroCell.HeavyWall);
    }
    if (rng.random(100) < 40) {
      grid.setSym(bx, 3, MacroCell.Grass);
    }
    if (rng.random(100) < 55) {
      grid.setSym(bx, riverY + 3, rng.random(100) < 60 ? MacroCell.SoftWall : MacroCell.HeavyWall);
    }
    if (bx < 7 && rng.random(100) < 45) {
      grid.setSym(bx, 11, MacroCell.SoftWall);
    }
  }
  grid.setSym(7, 2, MacroCell.HardWall);
}

function buildConcentricCitadel(grid: MacroGrid, rng: DelphiRng): void {
  // Outer ring (bx: 2..17, by: 2..11) and inner keep (bx: 5..14, by: 4..9)
  const outerWall = rng.random(2) === 0 ? MacroCell.HeavyWall : MacroCell.SoftWall;
  const innerWall = rng.random(2) === 0 ? MacroCell.HardWall : MacroCell.HeavyWall;

  // Outer perimeter
  for (let bx = 2; bx <= 9; bx++) {
    grid.setSym(bx, 2, outerWall);
    grid.setSym(bx, 11, MacroCell.SoftWall);
  }
  for (let by = 2; by <= 11; by++) {
    grid.setSym(2, by, outerWall);
  }

  // Inner keep
  for (let bx = 5; bx <= 9; bx++) {
    grid.setSym(bx, 4, innerWall);
    grid.setSym(bx, 9, MacroCell.HeavyWall);
  }
  for (let by = 4; by <= 9; by++) {
    grid.setSym(5, by, innerWall);
  }

  // Corner anchors
  grid.setSym(2, 2, MacroCell.AnchorWall);
  grid.setSym(5, 4, MacroCell.AnchorWall);

  // Carve cardinal & flanking gates through both rings
  grid.setSym(9, 2, MacroCell.Empty);
  grid.setSym(9, 4, MacroCell.SoftWall); // breachable north gate
  grid.setSym(9, 9, MacroCell.Empty);
  grid.setSym(9, 11, MacroCell.Empty);
  grid.setSym(2, 6, MacroCell.Empty);
  grid.setSym(2, 7, MacroCell.Empty);
  grid.setSym(5, 6, MacroCell.SoftWall);
  grid.setSym(5, 7, MacroCell.Empty);
  grid.setSym(6, 2, MacroCell.Empty);

  // Central courtyard cover & grass
  grid.setSym(7, 6, MacroCell.SoftWall);
  grid.setSym(8, 6, MacroCell.Grass);
  grid.setSym(8, 7, MacroCell.Grass);
  if (rng.random(2) === 0) {
    grid.setSym(9, 6, MacroCell.HeavyWall);
  }
}

function buildTrenchCavern(grid: MacroGrid, rng: DelphiRng): void {
  // Cellular automata on left half (10x15), then mirror for organic yet balanced canyons
  const w = BLOCK_COLS / 2;
  let state = new Uint8Array(w * BLOCK_ROWS);

  for (let by = 1; by < BLOCK_ROWS - 2; by++) {
    for (let bx = 0; bx < w; bx++) {
      state[by * w + bx] = rng.random(100) < 46 ? 1 : 0;
    }
  }
  // Keep vertical spawn spine & center spine open
  for (let by = 0; by < BLOCK_ROWS; by++) {
    state[by * w + 0] = 0;
    state[by * w + (w - 1)] = 0;
  }

  // 2 smoothing iterations
  for (let iter = 0; iter < 2; iter++) {
    const next = new Uint8Array(w * BLOCK_ROWS);
    for (let by = 1; by < BLOCK_ROWS - 2; by++) {
      for (let bx = 0; bx < w; bx++) {
        let walls = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = bx + dx;
            const ny = by + dy;
            if (nx < 0 || ny < 0 || ny >= BLOCK_ROWS) continue;
            const mx = nx >= w ? w - 1 : nx;
            walls += state[ny * w + mx];
          }
        }
        next[by * w + bx] = walls >= 4 ? 1 : 0;
      }
    }
    state = next;
  }

  for (let by = 1; by < BLOCK_ROWS - 2; by++) {
    for (let bx = 0; bx < w; bx++) {
      if (state[by * w + bx] === 1) {
        // Interior rock gets heavier material than edges
        const isInterior =
          bx > 0 && bx < w - 1 &&
          state[(by - 1) * w + bx] === 1 &&
          state[(by + 1) * w + bx] === 1;
        if (isInterior && rng.random(100) < 45) {
          grid.set(bx, by, rng.random(100) < 40 ? MacroCell.HardWall : MacroCell.HeavyWall);
        } else {
          grid.set(bx, by, rng.random(100) < 72 ? MacroCell.SoftWall : MacroCell.HeavyWall);
        }
      } else if (rng.random(100) < 22) {
        grid.set(bx, by, MacroCell.Grass);
      }
    }
  }

  grid.mirrorLeftToRight();
}

function buildIslandArchipelago(grid: MacroGrid, rng: DelphiRng): void {
  // Water basin in middle with 3 islands (left, center, right) connected by causeways
  for (let by = 3; by <= 10; by++) {
    for (let bx = 1; bx < BLOCK_COLS / 2; bx++) {
      grid.set(bx, by, MacroCell.Water);
    }
  }

  // Left island (bx: 2..5, by: 4..9)
  grid.fillRect(2, 4, 4, 6, MacroCell.Empty);
  grid.set(3, 5, MacroCell.HeavyWall);
  grid.set(4, 5, MacroCell.SoftWall);
  grid.set(3, 7, MacroCell.SoftWall);
  grid.set(4, 7, MacroCell.Grass);

  // Center island (bx: 8..9 -> mirrored 8..11, by: 4..9)
  grid.fillRect(8, 4, 2, 6, MacroCell.Empty);
  grid.set(8, 5, MacroCell.SoftWall);
  grid.set(9, 6, MacroCell.HardWall);
  grid.set(8, 8, MacroCell.Grass);

  // Causeways: north-to-islands, island-to-island, islands-to-south
  grid.set(3, 3, MacroCell.Bridge);
  grid.set(4, 10, MacroCell.Bridge);
  grid.set(9, 3, MacroCell.Bridge);
  grid.set(9, 10, MacroCell.Bridge);
  const crossY = 6 + rng.random(2);
  grid.set(6, crossY, MacroCell.Bridge);
  grid.set(7, crossY, MacroCell.Bridge);

  // Northern shore cover
  for (let bx = 2; bx <= 8; bx += 2) {
    grid.set(bx, 1, MacroCell.SoftWall);
  }
  grid.mirrorLeftToRight();
}

function buildBunkerGauntlet(grid: MacroGrid, rng: DelphiRng): void {
  // 3 horizontal fortified lines with staggered gaps and pillboxes
  const rows = [3, 6, 9];
  for (let rIdx = 0; rIdx < rows.length; rIdx++) {
    const by = rows[rIdx];
    const gap1 = rIdx % 2 === 0 ? 3 : 1;
    const gap2 = rIdx % 2 === 0 ? 8 : 6;
    for (let bx = 0; bx < BLOCK_COLS / 2; bx++) {
      if (bx === gap1 || bx === gap2) {
        grid.set(bx, by, MacroCell.Empty);
        continue;
      }
      if (bx === gap1 + 1 || bx === gap2 - 1) {
        // Fortified pillbox cheeks next to gaps
        grid.set(bx, by, rIdx === 1 ? MacroCell.HardWall : MacroCell.HeavyWall);
      } else {
        grid.set(bx, by, rng.random(100) < 65 ? MacroCell.SoftWall : MacroCell.HeavyWall);
      }
    }
    // Grass trench or ice strip behind the line
    if (rng.random(100) < 55) {
      for (let bx = 2; bx <= 7; bx++) {
        if (grid.get(bx, by + 1) === MacroCell.Empty && rng.random(100) < 45) {
          grid.set(bx, by + 1, MacroCell.Grass);
        }
      }
    }
  }
  grid.set(5, 6, MacroCell.AnchorWall);
  grid.mirrorLeftToRight();
}

function buildFrozenBasin(grid: MacroGrid, rng: DelphiRng): void {
  // Wide central ice sheet framed by crystal pillars & perimeter bunker islands
  for (let by = 2; by <= 10; by++) {
    for (let bx = 2; bx < BLOCK_COLS / 2; bx++) {
      grid.set(bx, by, MacroCell.Ice);
    }
  }

  // Structural crystal & iron pillars inside the ice arena
  grid.set(4, 4, MacroCell.AnchorWall);
  grid.set(4, 8, MacroCell.AnchorWall);
  grid.set(7, 6, MacroCell.HardWall);
  grid.set(9, 4, MacroCell.HeavyWall);
  grid.set(9, 8, MacroCell.SoftWall);

  // Soft brick cover islands so players can stop/anchor on ice
  const islands: readonly [number, number][] = [
    [2, 5], [2, 6], [6, 3], [6, 9], [8, 6],
  ];
  for (const [ix, iy] of islands) {
    grid.set(ix, iy, rng.random(100) < 65 ? MacroCell.SoftWall : MacroCell.HeavyWall);
  }

  // Outer snowy rim cover
  for (let by = 2; by <= 10; by += 2) {
    if (rng.random(100) < 60) {
      grid.set(1, by, MacroCell.SoftWall);
    }
  }

  grid.mirrorLeftToRight();
}

function buildBossArena(grid: MacroGrid, rng: DelphiRng): void {
  // Grand symmetrical milestone arena: central monolith fortress + flanked approaches
  // Central monolith (bx: 7..12, by: 4..8)
  grid.setSym(7, 4, MacroCell.AnchorWall);
  grid.setSym(8, 4, MacroCell.HardWall);
  grid.setSym(9, 4, MacroCell.HeavyWall);
  grid.setSym(7, 5, MacroCell.HardWall);
  grid.setSym(7, 6, MacroCell.SoftWall);
  grid.setSym(7, 7, MacroCell.HardWall);
  grid.setSym(7, 8, MacroCell.AnchorWall);
  grid.setSym(8, 8, MacroCell.HeavyWall);
  grid.setSym(9, 8, MacroCell.Empty); // south breach

  // Interior courtyard of monolith
  grid.setSym(8, 5, MacroCell.Grass);
  grid.setSym(9, 5, MacroCell.Grass);
  grid.setSym(8, 6, MacroCell.Empty);
  grid.setSym(9, 6, MacroCell.SoftWall);
  grid.setSym(8, 7, MacroCell.Empty);
  grid.setSym(9, 7, MacroCell.Empty);

  // Flank bastions (bx: 2..4, by: 3..9)
  grid.setSym(2, 3, MacroCell.HeavyWall);
  grid.setSym(3, 3, MacroCell.SoftWall);
  grid.setSym(4, 3, MacroCell.HeavyWall);
  grid.setSym(2, 6, MacroCell.HardWall);
  grid.setSym(3, 6, MacroCell.SoftWall);
  grid.setSym(2, 9, MacroCell.HeavyWall);
  grid.setSym(3, 9, MacroCell.SoftWall);
  grid.setSym(4, 9, MacroCell.SoftWall);

  // Decorative hazard wings (water or ice depending on roll)
  const hazard = rng.random(2) === 0 ? MacroCell.Water : MacroCell.Ice;
  grid.setSym(4, 5, hazard);
  grid.setSym(4, 6, hazard);
  grid.setSym(4, 7, hazard);

  // Forward screening walls in front of Flag
  grid.setSym(6, 11, MacroCell.SoftWall);
  grid.setSym(7, 11, MacroCell.HeavyWall);
}

// --- 6 Additional Official-Inspired Layout Synthesizers ---

// Inspired by Stage #16 "Boxes" & #41 "Room of Grid"
function buildRoomOfGrid(grid: MacroGrid, rng: DelphiRng): void {
  // 3x3 symmetrical rooms on the left half (mirrored to 6 rooms across), each 3x3 blocks with 1-block doors
  const roomOriginsX = [1, 5];
  const roomOriginsY = [2, 6, 9];
  const wallType = rng.random(100) < 45 ? MacroCell.HeavyWall : MacroCell.SoftWall;

  for (const rx of roomOriginsX) {
    for (const ry of roomOriginsY) {
      for (let dy = 0; dy < 3; dy++) {
        for (let dx = 0; dx < 3; dx++) {
          const isEdge = dx === 0 || dx === 2 || dy === 0 || dy === 2;
          if (isEdge) {
            const isCorner = (dx === 0 || dx === 2) && (dy === 0 || dy === 2);
            grid.set(rx + dx, ry + dy, isCorner && rng.random(100) < 35 ? MacroCell.HardWall : wallType);
          } else {
            // Room interior: empty, grass ambush, or ice patch
            const r = rng.random(100);
            if (r < 45) grid.set(rx + dx, ry + dy, MacroCell.Grass);
            else if (r < 60) grid.set(rx + dx, ry + dy, MacroCell.Ice);
            else grid.set(rx + dx, ry + dy, MacroCell.Empty);
          }
        }
      }
      // Open cardinal doors on each room so tanks flow cleanly through the grid
      grid.set(rx + 1, ry, MacroCell.Empty);     // North door
      grid.set(rx + 1, ry + 2, MacroCell.Empty); // South door
      grid.set(rx + 2, ry + 1, MacroCell.Empty); // East door
      if (rx > 1 || rng.random(2) === 0) {
        grid.set(rx, ry + 1, MacroCell.Empty);   // West door
      }
    }
  }
  // Center spine checkpoint
  grid.set(9, 4, MacroCell.HeavyWall);
  grid.set(9, 8, MacroCell.SoftWall);
  grid.mirrorLeftToRight();
}

// Inspired by Stage #32 "Diamond", #25 "Rings", & #40 "Snowflake"
function buildDiamondStar(grid: MacroGrid, rng: DelphiRng): void {
  const cx = 9.5;
  const cy = 6.5;
  const ringWall = rng.random(2) === 0 ? MacroCell.HeavyWall : MacroCell.SoftWall;
  const useIceAccent = rng.random(2) === 0;

  for (let by = 1; by < BLOCK_ROWS - 2; by++) {
    for (let bx = 1; bx < BLOCK_COLS / 2; bx++) {
      const dist = Math.abs(bx - cx) + Math.abs(by - cy);
      if (dist >= 4.5 && dist <= 5.6) {
        // Outer diamond ring with cardinal entry gates
        const isGate = by === 6 || by === 7 || bx === 9;
        grid.set(bx, by, isGate ? MacroCell.Empty : ringWall);
      } else if (dist >= 1.8 && dist <= 2.7) {
        // Inner star core
        grid.set(bx, by, bx === 8 && by === 6 ? MacroCell.AnchorWall : MacroCell.HardWall);
      } else if (dist < 1.8) {
        grid.set(bx, by, useIceAccent ? MacroCell.Ice : MacroCell.Grass);
      } else if (Math.abs(bx - cx) === Math.abs(by - cy) && dist <= 8.5) {
        // Diagonal snowflake arms
        grid.set(bx, by, MacroCell.SoftWall);
      }
    }
  }
  // Flanking corner cover
  grid.set(2, 2, MacroCell.HeavyWall);
  grid.set(2, 10, MacroCell.SoftWall);
  grid.mirrorLeftToRight();
}

// Inspired by Stage #19 "Maze Of Desert" & #31 "Maze Of Desert 2"
function buildDesertMaze(grid: MacroGrid, rng: DelphiRng): void {
  // Carve a genuine 2-tile-wide corridor maze on left half (10x12), then mirror
  const w = BLOCK_COLS / 2; // 10
  const maxBy = 11;

  // Fill with concrete walls initially
  for (let by = 1; by <= maxBy; by++) {
    for (let bx = 0; bx < w; bx++) {
      grid.set(bx, by, rng.random(100) < 78 ? MacroCell.HeavyWall : MacroCell.SoftWall);
    }
  }

  // Randomized DFS on odd coordinates (bx in 1,3,5,7,9; by in 1,3,5,7,9,11)
  const visited = new Uint8Array(w * BLOCK_ROWS);
  const stack: [number, number][] = [[1, 1]];
  visited[1 * w + 1] = 1;
  grid.set(1, 1, MacroCell.Empty);

  const dirs: readonly [number, number][] = [[0, -2], [2, 0], [0, 2], [-2, 0]];
  while (stack.length > 0) {
    const [cx, cy] = stack[stack.length - 1];
    const neighbors: [number, number][] = [];
    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx >= 1 && nx < w && ny >= 1 && ny <= maxBy && !visited[ny * w + nx]) {
        neighbors.push([nx, ny]);
      }
    }
    if (neighbors.length === 0) {
      stack.pop();
      continue;
    }
    const [nx, ny] = neighbors[rng.random(neighbors.length)];
    visited[ny * w + nx] = 1;
    grid.set(nx, ny, MacroCell.Empty);
    grid.set((cx + nx) >> 1, (cy + ny) >> 1, MacroCell.Empty);
    stack.push([nx, ny]);
  }

  // Braid ~25% of dead-ends / extra loops so combat stays fluid and flanking works
  for (let by = 2; by < maxBy; by++) {
    for (let bx = 1; bx < w; bx++) {
      if (grid.get(bx, by) !== MacroCell.Empty && rng.random(100) < 28) {
        grid.set(bx, by, MacroCell.Empty);
      }
    }
  }
  // Open center seam & outer flank entry
  grid.set(0, 1, MacroCell.Empty);
  grid.set(9, 3, MacroCell.Empty);
  grid.set(9, 7, MacroCell.Empty);
  grid.set(9, 11, MacroCell.Empty);

  grid.mirrorLeftToRight();
}

// Inspired by Stage #07 "Hidden in Grass", #12 "Hidden in Garden", & #36 "Behind You"
function buildGrassSea(grid: MacroGrid, rng: DelphiRng): void {
  // Vast central grass ocean with hidden brick walls and small water ponds
  for (let by = 2; by <= 10; by++) {
    for (let bx = 1; bx < BLOCK_COLS / 2; bx++) {
      grid.set(bx, by, MacroCell.Grass);
    }
  }

  // Carve a central sightline road & crossroad
  for (let by = 1; by <= 11; by++) {
    grid.set(9, by, MacroCell.Empty);
  }
  const crossY = 5 + rng.random(2);
  for (let bx = 1; bx < BLOCK_COLS / 2; bx++) {
    if (rng.random(100) < 70) grid.set(bx, crossY, MacroCell.Empty);
  }

  // Embed hidden brick/concrete ambush ridges inside the grass
  const ridges: readonly [number, number][] = [
    [2, 3], [3, 3], [6, 3], [7, 3],
    [2, 8], [3, 8], [6, 8], [7, 8],
    [4, 5], [4, 6],
  ];
  for (const [rx, ry] of ridges) {
    grid.set(rx, ry, rng.random(100) < 75 ? MacroCell.SoftWall : MacroCell.HeavyWall);
  }

  // Optional symmetrical lotus ponds inside the jungle
  if (rng.random(100) < 65) {
    grid.set(5, 4, MacroCell.Water);
    grid.set(5, 7, MacroCell.Water);
  }

  grid.mirrorLeftToRight();
}

// Inspired by Stage #44 "Chunnel", #33 "Iron Wall", & #47 "Iron Zone"
function buildIronChunnel(grid: MacroGrid, rng: DelphiRng): void {
  // Parallel north-south armored corridors separated by Iron/Concrete bulkheads with cross-gates
  const wallCols = [2, 5, 8];
  for (const wx of wallCols) {
    for (let by = 2; by <= 10; by++) {
      // Staggered cross-corridor doorways
      if (by === 4 || by === 8) {
        grid.set(wx, by, MacroCell.Empty);
      } else if (by === 6) {
        grid.set(wx, by, MacroCell.SoftWall); // breachable bulkhead
      } else {
        grid.set(wx, by, rng.random(100) < 55 ? MacroCell.HardWall : MacroCell.HeavyWall);
      }
    }
  }

  // Horizontal choke barriers inside the lanes
  const laneCols = [1, 3, 4, 6, 7, 9];
  for (const lx of laneCols) {
    const chokeY = 3 + ((lx * 3 + rng.random(3)) % 7);
    grid.set(lx, chokeY, rng.random(100) < 60 ? MacroCell.SoftWall : MacroCell.HeavyWall);
    if (rng.random(100) < 30 && chokeY + 2 <= 10) {
      grid.set(lx, chokeY + 2, MacroCell.Grass);
    }
  }

  grid.mirrorLeftToRight();
}

// Inspired by Stage #04 "Great Wall", #22 "Pinnacle Guide", & #50 "X"
function buildGreatWall(grid: MacroGrid, rng: DelphiRng): void {
  // Thick destructible rampart bands across the battlefield — players blast their own breach routes
  const pattern = rng.random(2);
  if (pattern === 0) {
    // Classic thick horizontal Great Wall bands with narrow crenels
    for (const bandY of [3, 4, 7, 8]) {
      for (let bx = 1; bx < BLOCK_COLS / 2; bx++) {
        if (bx === 4 || (bandY >= 7 && bx === 9)) {
          grid.set(bx, bandY, MacroCell.Empty);
        } else {
          const isBattlement = bandY === 3 || bandY === 7;
          grid.set(
            bx,
            bandY,
            isBattlement && rng.random(100) < 40 ? MacroCell.HeavyWall : MacroCell.SoftWall
          );
        }
      }
    }
    // Watchtower anchors
    grid.set(3, 3, MacroCell.HardWall);
    grid.set(7, 7, MacroCell.HeavyWall);
  } else {
    // Giant "X" cross-fortification (inspired by Stage #50)
    for (let by = 2; by <= 10; by++) {
      for (let bx = 1; bx < BLOCK_COLS / 2; bx++) {
        const d1 = Math.abs(bx - (by - 1));
        const d2 = Math.abs(bx - (11 - by));
        if (d1 <= 1 || d2 <= 1) {
          grid.set(bx, by, d1 === 0 || d2 === 0 ? MacroCell.HeavyWall : MacroCell.SoftWall);
        }
      }
    }
    // Carve clean center passage
    grid.set(9, 6, MacroCell.Empty);
    grid.set(5, 6, MacroCell.SoftWall);
  }

  grid.mirrorLeftToRight();
}

// --- Environmental Variants (Roguelike Battlefield Modifiers) ---

function selectEnvVariant(biome: BiomeSpec, rng: DelphiRng): EnvVariantId {
  const weights: Record<EnvVariantId, number> = {
    standard: 42,
    frozen_roads: biome.id === 'glacier_outpost' ? 22 : 12,
    overgrown_cover: biome.id === 'emerald_jungle' || biome.id === 'overgrown_ruins' ? 22 : 12,
    flooded_flanks: biome.id === 'river_delta' ? 22 : 11,
    ruined_masonry: biome.id === 'scorched_wasteland' ? 22 : 12,
    crystal_obelisks: biome.id === 'crystal_sanctum' ? 24 : 11,
  };
  const ids: readonly EnvVariantId[] = [
    'standard',
    'frozen_roads',
    'overgrown_cover',
    'flooded_flanks',
    'ruined_masonry',
    'crystal_obelisks',
  ];
  let total = 0;
  for (const id of ids) total += weights[id];
  let roll = rng.random(total);
  for (const id of ids) {
    roll -= weights[id];
    if (roll < 0) return id;
  }
  return 'standard';
}

function applyEnvironmentalVariant(
  variant: EnvVariantId,
  layer0: Int16Array,
  layer1: Int16Array,
  biome: BiomeSpec,
  rng: DelphiRng
): void {
  if (variant === 'standard') return;

  switch (variant) {
    case 'frozen_roads': {
      // Turn open mid-field horizontal/vertical roads into slick ice highways
      for (let by = 2; by < BLOCK_ROWS - 3; by++) {
        for (let bx = 1; bx < BLOCK_COLS - 1; bx++) {
          const tx = bx * 2;
          const ty = by * 2;
          const idx = ty * PLAY_COLS + tx;
          if (layer0[idx] < 0 && layer1[idx] < 24 && (by % 3 === 1 || bx === 9 || bx === 10)) {
            for (let dy = 0; dy < 2; dy++) {
              for (let dx = 0; dx < 2; dx++) {
                layer0[(ty + dy) * PLAY_COLS + (tx + dx)] = rng.random(4);
              }
            }
          }
        }
      }
      break;
    }

    case 'overgrown_cover': {
      // Sprout grass ambush fringes next to solid walls
      const grassBase = biome.useBurnedGrass ? 12 : 8;
      for (let by = 2; by < BLOCK_ROWS - 3; by++) {
        for (let bx = 1; bx < BLOCK_COLS - 1; bx++) {
          const tx = bx * 2;
          const ty = by * 2;
          const idx = ty * PLAY_COLS + tx;
          if (layer0[idx] >= 4 || layer1[idx] >= 0) continue;
          const hasWallNeighbor =
            layer1[ty * PLAY_COLS + Math.max(0, tx - 2)] >= 24 ||
            layer1[ty * PLAY_COLS + Math.min(PLAY_COLS - 1, tx + 2)] >= 24;
          if (hasWallNeighbor && rng.random(100) < 35) {
            for (let dy = 0; dy < 2; dy++) {
              for (let dx = 0; dx < 2; dx++) {
                layer1[(ty + dy) * PLAY_COLS + (tx + dx)] = grassBase + rng.random(4);
              }
            }
          }
        }
      }
      break;
    }

    case 'flooded_flanks': {
      // Symmetrical intermittent water canals along left & right outer columns (x=0..1 and x=38..39, y=6..21)
      for (let by = 3; by <= 10; by++) {
        if (by === 6 || by === 7) continue; // leave mid-flank crossing dry
        for (const tx of [0, PLAY_COLS - 2]) {
          const ty = by * 2;
          for (let dy = 0; dy < 2; dy++) {
            for (let dx = 0; dx < 2; dx++) {
              layer0[(ty + dy) * PLAY_COLS + (tx + dx)] = 4 + rng.random(4);
              layer1[(ty + dy) * PLAY_COLS + (tx + dx)] = -1;
            }
          }
        }
      }
      break;
    }

    case 'ruined_masonry': {
      // Battle-scarred walls: chip a portion of full bricks into half-bricks and concrete into damaged concrete
      for (let y = 3; y < PLAY_ROWS - 5; y++) {
        for (let x = 1; x < PLAY_COLS - 1; x++) {
          const idx = y * PLAY_COLS + x;
          const t1 = layer1[idx];
          if (t1 >= 24 && t1 <= 27 && rng.random(100) < 28) {
            layer1[idx] = 28 + rng.random(8);
          } else if (t1 >= 40 && t1 <= 43 && rng.random(100) < 25) {
            layer1[idx] = 44 + rng.random(8); // damaged concrete tiers
          }
        }
      }
      break;
    }

    case 'crystal_obelisks': {
      // Place 4 symmetrical 2x2 indestructible crystal obelisks at mid-field tactical junctions
      const spots: readonly [number, number][] = [
        [8, 8], [30, 8],
        [12, 18], [26, 18],
      ];
      for (const [tx, ty] of spots) {
        if (layer0[ty * PLAY_COLS + tx] >= 4) continue;
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            layer1[(ty + dy) * PLAY_COLS + (tx + dx)] = 60 + rng.random(4);
          }
        }
      }
      break;
    }
  }
}

// --- Tile Painting & Micro-Detailing ---

function paintMacroToTiles(
  grid: MacroGrid,
  biome: BiomeSpec,
  rng: DelphiRng,
  layer0: Int16Array,
  layer1: Int16Array
): void {
  const set0 = (x: number, y: number, v: number) => {
    if (x >= 0 && x < PLAY_COLS && y >= 0 && y < PLAY_ROWS) layer0[y * PLAY_COLS + x] = v;
  };
  const set1 = (x: number, y: number, v: number) => {
    if (x >= 0 && x < PLAY_COLS && y >= 0 && y < PLAY_ROWS) layer1[y * PLAY_COLS + x] = v;
  };
  const fill2x2_0 = (tx: number, ty: number, tileFn: () => number) => {
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) set0(tx + dx, ty + dy, tileFn());
    }
  };
  const fill2x2_1 = (tx: number, ty: number, tileFn: () => number) => {
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) set1(tx + dx, ty + dy, tileFn());
    }
  };

  for (let by = 0; by < BLOCK_ROWS; by++) {
    for (let bx = 0; bx < BLOCK_COLS; bx++) {
      const cell = grid.get(bx, by);
      const tx = bx * 2;
      const ty = by * 2;

      switch (cell) {
        case MacroCell.Empty:
        case MacroCell.Bridge:
          // Optional biome ambient ice/grass accents on open ground (never on bridges)
          if (cell === MacroCell.Empty && by >= 2 && by <= 11) {
            if (biome.iceAccentPct > 0 && rng.random(100) < biome.iceAccentPct) {
              fill2x2_0(tx, ty, () => rng.random(4));
            } else if (biome.grassAccentPct > 0 && rng.random(100) < Math.trunc(biome.grassAccentPct / 3)) {
              const base = biome.useBurnedGrass ? 12 : 8;
              fill2x2_1(tx, ty, () => base + rng.random(4));
            }
          }
          break;

        case MacroCell.Water:
          fill2x2_0(tx, ty, () => 4 + rng.random(4));
          break;

        case MacroCell.Ice:
          fill2x2_0(tx, ty, () => rng.random(4));
          break;

        case MacroCell.Grass: {
          const base = biome.useBurnedGrass && rng.random(100) < 60 ? 12 : 8;
          fill2x2_1(tx, ty, () => base + rng.random(4));
          break;
        }

        case MacroCell.BurnedGrass:
          fill2x2_1(tx, ty, () => 12 + rng.random(4));
          break;

        case MacroCell.SoftWall: {
          if (rng.random(100) < biome.softWallToWeatheredPct) {
            // Weathered ruins: mix full bricks and half-bricks
            fill2x2_1(tx, ty, () =>
              rng.random(100) < 55 ? 24 + rng.random(4) : 28 + rng.random(8)
            );
          } else {
            fill2x2_1(tx, ty, () => 24 + rng.random(4));
          }
          break;
        }

        case MacroCell.HeavyWall: {
          if (rng.random(100) < biome.heavyWallToIronPct) {
            fill2x2_1(tx, ty, () => 56 + rng.random(4));
          } else {
            // Fresh or slightly weathered concrete (40..43)
            fill2x2_1(tx, ty, () => 40 + rng.random(4));
          }
          break;
        }

        case MacroCell.HardWall:
          fill2x2_1(tx, ty, () => 56 + rng.random(4));
          break;

        case MacroCell.AnchorWall:
          // 2x2 Crystal pillar or Crystal core with Iron corners
          if (rng.random(100) < 70) {
            fill2x2_1(tx, ty, () => 60 + rng.random(4));
          } else {
            set1(tx, ty, 60 + rng.random(4));
            set1(tx + 1, ty, 56 + rng.random(4));
            set1(tx, ty + 1, 56 + rng.random(4));
            set1(tx + 1, ty + 1, 60 + rng.random(4));
          }
          break;
      }
    }
  }
}

// Controlled asymmetric mutations so mirrored maps feel organic and unpredictable
function applyAsymmetricMutations(
  layer0: Int16Array,
  layer1: Int16Array,
  biome: BiomeSpec,
  rng: DelphiRng
): void {
  const mutations = 4 + rng.random(5); // 4..8 small local tweaks
  for (let i = 0; i < mutations; i++) {
    const bx = 1 + rng.random(BLOCK_COLS - 2);
    const by = 2 + rng.random(BLOCK_ROWS - 5);
    const tx = bx * 2;
    const ty = by * 2;
    const cur0 = layer0[ty * PLAY_COLS + tx];
    const cur1 = layer1[ty * PLAY_COLS + tx];
    if (cur0 >= 4) continue; // don't break water geometry

    const roll = rng.random(100);
    if (cur1 >= 24 && cur1 <= 55 && roll < 45) {
      // Punch a 2x2 breach or weathered gap on one side
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          layer1[(ty + dy) * PLAY_COLS + (tx + dx)] = roll < 22 ? -1 : 28 + rng.random(8);
        }
      }
    } else if (cur1 < 0 && roll < 50) {
      // Add a small grass ambush patch or half-height brick barricade
      const grassBase = biome.useBurnedGrass ? 12 : 8;
      if (roll < 30) {
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            layer1[(ty + dy) * PLAY_COLS + (tx + dx)] = grassBase + rng.random(4);
          }
        }
      } else {
        // Horizontal 2x1 thin brick wall (leaves room to maneuver around)
        layer1[ty * PLAY_COLS + tx] = 24 + rng.random(4);
        layer1[ty * PLAY_COLS + (tx + 1)] = 24 + rng.random(4);
      }
    }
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

// --- 2x2 Tank Connectivity Validator & Auto-Repair ---

function is2x2HardPassable(layer0: Int16Array, layer1: Int16Array, tx: number, ty: number): boolean {
  if (tx < 0 || tx > PLAY_COLS - 2 || ty < 0 || ty > PLAY_ROWS - 2) return false;
  for (let dy = 0; dy <= 1; dy++) {
    for (let dx = 0; dx <= 1; dx++) {
      const idx = (ty + dy) * PLAY_COLS + (tx + dx);
      if (layer0[idx] >= 4 && layer0[idx] <= 7) return false; // Water
      if (layer1[idx] >= 56) return false; // Iron or Crystal
    }
  }
  return true;
}

function computeReachable2x2(layer0: Int16Array, layer1: Int16Array, startX: number, startY: number): Uint8Array {
  const w = PLAY_COLS - 1; // 39 (0..38)
  const h = PLAY_ROWS - 1; // 29 (0..28)
  const visited = new Uint8Array(w * h);
  if (!is2x2HardPassable(layer0, layer1, startX, startY)) return visited;

  const qx = new Int16Array(w * h);
  const qy = new Int16Array(w * h);
  let head = 0;
  let tail = 0;
  visited[startY * w + startX] = 1;
  qx[tail] = startX;
  qy[tail] = startY;
  tail++;

  const dirs = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
  while (head < tail) {
    const cx = qx[head];
    const cy = qy[head];
    head++;
    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
      const nIdx = ny * w + nx;
      if (visited[nIdx]) continue;
      if (!is2x2HardPassable(layer0, layer1, nx, ny)) continue;
      visited[nIdx] = 1;
      qx[tail] = nx;
      qy[tail] = ny;
      tail++;
    }
  }
  return visited;
}

function carve2x2Corridor(
  layer0: Int16Array,
  layer1: Int16Array,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): void {
  const clear2x2 = (tx: number, ty: number) => {
    for (let dy = 0; dy <= 1; dy++) {
      for (let dx = 0; dx <= 1; dx++) {
        const cx = Math.max(0, Math.min(PLAY_COLS - 1, tx + dx));
        const cy = Math.max(0, Math.min(PLAY_ROWS - 1, ty + dy));
        const idx = cy * PLAY_COLS + cx;
        if (layer0[idx] >= 4 && layer0[idx] <= 7) layer0[idx] = -1;
        if (layer1[idx] >= 56) layer1[idx] = -1;
      }
    }
  };

  let cx = x0;
  let cy = y0;
  clear2x2(cx, cy);
  while (cx !== x1 || cy !== y1) {
    if (cy !== y1 && (cx === x1 || Math.abs(cy - y1) >= Math.abs(cx - x1))) {
      cy += cy < y1 ? 1 : -1;
    } else {
      cx += cx < x1 ? 1 : -1;
    }
    clear2x2(cx, cy);
  }
}

export function ensureMapConnectivity(layer0: Int16Array, layer1: Int16Array): void {
  const w = PLAY_COLS - 1;
  const h = PLAY_ROWS - 1;
  const flagApronX = 19;
  const flagApronY = 25;

  // Ensure flag apron itself is passable
  carve2x2Corridor(layer0, layer1, flagApronX, flagApronY, flagApronX, flagApronY);

  const requiredAnchors: readonly [number, number][] = [
    [16, 27], // P1 spawn
    [22, 27], // P2 spawn
    [0, 0],   // Top-left enemy spawn
    [19, 0],  // Top-center enemy spawn
    [38, 0],  // Top-right enemy spawn
  ];

  for (const [ax, ay] of requiredAnchors) {
    const visited = computeReachable2x2(layer0, layer1, flagApronX, flagApronY);
    if (visited[ay * w + ax] === 1) continue;

    // Find nearest already-reachable cell to anchor (ax, ay)
    let bestX = flagApronX;
    let bestY = flagApronY;
    let bestDist = Infinity;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (visited[y * w + x] === 1) {
          const d = Math.abs(x - ax) + Math.abs(y - ay);
          if (d < bestDist) {
            bestDist = d;
            bestX = x;
            bestY = y;
          }
        }
      }
    }
    carve2x2Corridor(layer0, layer1, ax, ay, bestX, bestY);
  }
}

// --- Density Guardrails ---

function isProtectedTile(x: number, y: number): boolean {
  // Top spawn gates
  if (y <= 1 && (x <= 1 || (x >= 18 && x <= 21) || x >= 38)) return true;
  // Bottom flag fortress & player spawn strip
  if (y >= 25 && x >= 15 && x <= 24) return true;
  return false;
}

function enforceDensityGuardrails(
  layer0: Int16Array,
  layer1: Int16Array,
  rng: DelphiRng
): { solidRatio: number; indestructibleRatio: number } {
  const totalTiles = PLAY_COLS * PLAY_ROWS; // 1200
  const maxIndestructible = Math.floor(totalTiles * 0.16);
  const maxSolid = Math.floor(totalTiles * 0.46);
  const minSolid = Math.floor(totalTiles * 0.18);

  const countStats = () => {
    let solid = 0;
    let indest = 0;
    for (let i = 0; i < totalTiles; i++) {
      const t1 = layer1[i];
      if (t1 >= 24) solid++;
      if (t1 >= 56) indest++;
    }
    return { solid, indest };
  };

  let { solid, indest } = countStats();

  // 1. Cap indestructible (Iron + Crystal) <= 16% by downgrading excess to Concrete
  if (indest > maxIndestructible) {
    const candidates: number[] = [];
    for (let y = 2; y < PLAY_ROWS - 4; y++) {
      for (let x = 1; x < PLAY_COLS - 1; x++) {
        const idx = y * PLAY_COLS + x;
        if (layer1[idx] >= 56 && !isProtectedTile(x, y)) {
          candidates.push(idx);
        }
      }
    }
    while (indest > maxIndestructible && candidates.length > 0) {
      const pick = rng.random(candidates.length);
      const idx = candidates.splice(pick, 1)[0];
      layer1[idx] = 40 + rng.random(4); // Downgrade to concrete
      indest--;
    }
  }

  // 2. Cap total solid walls <= 46% by clearing interior 2x2 blocks
  if (solid > maxSolid) {
    const blocks: [number, number][] = [];
    for (let by = 1; by < BLOCK_ROWS - 2; by++) {
      for (let bx = 1; bx < BLOCK_COLS - 1; bx++) {
        const tx = bx * 2;
        const ty = by * 2;
        if (isProtectedTile(tx, ty)) continue;
        if (layer1[ty * PLAY_COLS + tx] >= 24 && layer1[ty * PLAY_COLS + tx] < 56) {
          blocks.push([tx, ty]);
        }
      }
    }
    while (solid > maxSolid && blocks.length > 0) {
      const pick = rng.random(blocks.length);
      const [tx, ty] = blocks.splice(pick, 1)[0];
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const idx = (ty + dy) * PLAY_COLS + (tx + dx);
          if (layer1[idx] >= 24 && layer1[idx] < 56) {
            layer1[idx] = -1;
            solid--;
          }
        }
      }
    }
  }

  // 3. Ensure minimum cover >= 18% by adding symmetrical 2x2 Brick/Concrete cover pillars
  if (solid < minSolid) {
    for (let tries = 0; tries < 80 && solid < minSolid; tries++) {
      const bx = 1 + rng.random(BLOCK_COLS / 2 - 1);
      const by = 2 + rng.random(BLOCK_ROWS - 5);
      const txL = bx * 2;
      const txR = (BLOCK_COLS - 1 - bx) * 2;
      const ty = by * 2;
      if (isProtectedTile(txL, ty) || isProtectedTile(txR, ty)) continue;
      if (layer0[ty * PLAY_COLS + txL] >= 4 || layer0[ty * PLAY_COLS + txR] >= 4) continue;
      if (layer1[ty * PLAY_COLS + txL] >= 24 || layer1[ty * PLAY_COLS + txR] >= 24) continue;

      const tileBase = rng.random(100) < 70 ? 24 : 40;
      for (const tx of [txL, txR]) {
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            layer1[(ty + dy) * PLAY_COLS + (tx + dx)] = tileBase + rng.random(4);
            solid++;
          }
        }
      }
    }
  }

  const finalStats = countStats();
  return {
    solidRatio: finalStats.solid / totalTiles,
    indestructibleRatio: finalStats.indest / totalTiles,
  };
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

  // 1. Select Biome, Layout Archetype, and Encounter Theme
  const biomeId = options.forceBiome ?? pickOne(BIOME_LIST, rng);
  const biome = BIOMES[biomeId];

  const layoutId: LayoutArchetypeId =
    options.forceLayout ??
    (isMilestone ? 'boss_arena' : pickOne(biome.preferredLayouts, rng));

  const encounterId: EncounterThemeId =
    options.forceEncounter ??
    (isMilestone ? 'boss_wave' : pickOne(biome.preferredEncounters, rng));

  const envVariantId: EnvVariantId =
    options.forceEnvVariant ?? selectEnvVariant(biome, rng);

  // 2. Synthesize 20x15 Macro Layout
  const macro = new MacroGrid();
  switch (layoutId) {
    case 'urban_grid':
      buildUrbanGrid(macro, rng);
      break;
    case 'twin_bridges':
      buildTwinBridges(macro, rng);
      break;
    case 'concentric_citadel':
      buildConcentricCitadel(macro, rng);
      break;
    case 'trench_cavern':
      buildTrenchCavern(macro, rng);
      break;
    case 'island_archipelago':
      buildIslandArchipelago(macro, rng);
      break;
    case 'bunker_gauntlet':
      buildBunkerGauntlet(macro, rng);
      break;
    case 'frozen_basin':
      buildFrozenBasin(macro, rng);
      break;
    case 'room_of_grid':
      buildRoomOfGrid(macro, rng);
      break;
    case 'diamond_star':
      buildDiamondStar(macro, rng);
      break;
    case 'desert_maze':
      buildDesertMaze(macro, rng);
      break;
    case 'grass_sea':
      buildGrassSea(macro, rng);
      break;
    case 'iron_chunnel':
      buildIronChunnel(macro, rng);
      break;
    case 'great_wall':
      buildGreatWall(macro, rng);
      break;
    case 'boss_arena':
      buildBossArena(macro, rng);
      break;
  }

  // 3. Paint Macro Grid to 40x30 Tiles using Biome Palette & Environmental Variant
  const layer0 = new Int16Array(PLAY_COLS * PLAY_ROWS).fill(-1);
  const layer1 = new Int16Array(PLAY_COLS * PLAY_ROWS).fill(-1);
  paintMacroToTiles(macro, biome, rng, layer0, layer1);
  applyEnvironmentalVariant(envVariantId, layer0, layer1, biome, rng);

  // 4. Controlled Asymmetric Mutations + Spawn Gates + Difficulty-Driven Flag Fortress
  applyAsymmetricMutations(layer0, layer1, biome, rng);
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

  // 5. Connectivity Verification & Auto-Repair + Density Guardrails
  ensureMapConnectivity(layer0, layer1);
  const { solidRatio, indestructibleRatio } = enforceDensityGuardrails(layer0, layer1, rng);
  // Final connectivity safety check after density adjustments
  ensureMapConnectivity(layer0, layer1);

  // 6. Budget-Driven Enemy Squad Setup
  const squad = generateEnemySquad(safeStage, difficulty, encounterId, biomeId, isMilestone, rng);

  // 7. Visual Polish & Metadata
  const bgIdx = pickOne(biome.bgPool, rng);
  const siIdx = pickOne(biome.siPool, rng);
  const prefix = isMilestone ? `Stage ${safeStage} [BOSS]` : `Stage ${safeStage}`;
  const caption = `${prefix} - ${biome.name} (${ENCOUNTER_NAMES[encounterId]})`;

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
    layout: layoutId,
    layoutName: LAYOUT_NAMES[layoutId],
    biome: biomeId,
    biomeName: biome.name,
    envVariant: envVariantId,
    envVariantName: ENV_VARIANT_NAMES[envVariantId],
    encounter: encounterId,
    encounterName: ENCOUNTER_NAMES[encounterId],
    flagFortress,
    isMilestone,
    threatBudget: squad.threatBudget,
    totalEnemies: squad.totalEnemies,
    redEnemies: squad.redEnemies,
    solidRatio,
    indestructibleRatio,
  };

  return { stage, meta };
}
