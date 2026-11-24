import { PLAY_COLS, PLAY_ROWS, DifficultyConfig } from './constants';
import { DelphiRng } from '../engine/rng';
import { generateEnhancedRandomStage } from './randomMapGenerator';

export const STAGE_RECORD_SIZE = 6000;

export interface StageData {
  index: number;
  caption: string;
  bgBitmap: string;
  bgColor: string;          // CSS #RRGGBB decoded from Delphi BGR TColor
  bgHTile: boolean;
  bgVTile: boolean;
  enemyCounts: number[];    // length 24 (raw base counts)
  enemyAppearMax: number;   // raw max concurrent enemies
  difficultyExcludeMask: number;
  includeMaxSpeedPower: boolean;   // StageFlags bit 0
  includeMaxCaissonArmor: boolean; // StageFlags bit 1
  siBitmap: string;
  // Stored as [y * 40 + x] for x in 0..39, y in 0..29
  layer0: Int16Array;
  layer1: Int16Array;
}

function readShortString(view: DataView, offset: number, maxLen = 63): string {
  const len = Math.min(view.getUint8(offset), maxLen);
  const bytes = new Uint8Array(view.buffer, view.byteOffset + offset + 1, len);
  // Decode GBK/CP936 or fallback ASCII, converting 0xFF to '\n' (Tank.exe newline convention)
  let out = '';
  let segStart = 0;
  const decoder = typeof TextDecoder !== 'undefined'
    ? (() => {
        try { return new TextDecoder('gbk'); } catch { return new TextDecoder('utf-8'); }
      })()
    : null;

  const flush = (end: number) => {
    if (end <= segStart) return;
    const slice = bytes.subarray(segStart, end);
    if (decoder) {
      out += decoder.decode(slice);
    } else {
      for (let i = 0; i < slice.length; i++) out += String.fromCharCode(slice[i]);
    }
  };

  for (let i = 0; i < len; i++) {
    if (bytes[i] === 0xff) {
      flush(i);
      out += '\n';
      segStart = i + 1;
    }
  }
  flush(len);
  return out;
}

function tcolorToHex(bgr: number): string {
  const r = bgr & 0xff;
  const g = (bgr >> 8) & 0xff;
  const b = (bgr >> 16) & 0xff;
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

export function parseStageDat(buffer: ArrayBuffer): StageData[] {
  const count = Math.floor(buffer.byteLength / STAGE_RECORD_SIZE);
  const stages: StageData[] = [];
  const view = new DataView(buffer);

  for (let i = 0; i < count; i++) {
    const base = i * STAGE_RECORD_SIZE;
    const caption = readShortString(view, base + 0x0000);
    const bgBitmap = readShortString(view, base + 0x0040);
    const bgColor = tcolorToHex(view.getUint32(base + 0x0080, true));
    const bgHTile = view.getUint8(base + 0x0084) !== 0;
    const bgVTile = view.getUint8(base + 0x0085) !== 0;

    const enemyCounts: number[] = [];
    for (let e = 0; e < 24; e++) {
      let c = view.getUint16(base + 0x0090 + e * 2, true);
      if (c > 99) c = 0; // Matches 0x4cabb0: cmp word ptr [esi], 0x63; jbe ...
      enemyCounts.push(c);
    }

    const enemyAppearMax = view.getUint16(base + 0x00d0, true);
    const difficultyExcludeMask = view.getUint16(base + 0x00d2, true);
    const stageFlags = view.getUint8(base + 0x00d4);
    const siBitmap = readShortString(view, base + 0x00e0);

    // Layer 0 (0x04b0) and Layer 1 (0x0e10): stored column-major 40 cols x 30 rows x Int16
    const layer0 = new Int16Array(PLAY_COLS * PLAY_ROWS);
    const layer1 = new Int16Array(PLAY_COLS * PLAY_ROWS);

    for (let x = 0; x < PLAY_COLS; x++) {
      for (let y = 0; y < PLAY_ROWS; y++) {
        const colMajorOffset = (x * PLAY_ROWS + y) * 2;
        layer0[y * PLAY_COLS + x] = view.getInt16(base + 0x04b0 + colMajorOffset, true);
        layer1[y * PLAY_COLS + x] = view.getInt16(base + 0x0e10 + colMajorOffset, true);
      }
    }

    stages.push({
      index: i,
      caption,
      bgBitmap,
      bgColor,
      bgHTile,
      bgVTile,
      enemyCounts,
      enemyAppearMax,
      difficultyExcludeMask,
      includeMaxSpeedPower: (stageFlags & 1) !== 0,
      includeMaxCaissonArmor: (stageFlags & 2) !== 0,
      siBitmap,
      layer0,
      layer1,
    });
  }

  return stages;
}

// Exact stochastic difficulty scaling from 0x4cabb0..0x4cad25
export function scaleValueWithDiff(baseVal: number, pct: number, rng: DelphiRng): number {
  const exact = (baseVal * pct) / 100.0;
  let intPart = Math.trunc(exact);
  const frac = exact - intPart;
  if (frac >= 0.001) {
    if (rng.random(1000) < Math.trunc(frac * 1000)) {
      intPart++;
    }
  }
  return intPart;
}

export function scaleStageEnemies(
  stage: StageData,
  diff: DifficultyConfig,
  rng: DelphiRng
): { counts: number[]; total: number; appearMax: number } {
  const counts: number[] = [];
  let total = 0;
  for (let i = 0; i < 24; i++) {
    const c = scaleValueWithDiff(stage.enemyCounts[i], diff.enemyCountPct, rng);
    counts.push(c);
    total += c;
  }
  const scaledAppear = scaleValueWithDiff(stage.enemyAppearMax, diff.maxAppearPct, rng);
  const appearMax = Math.max(4, Math.min(20, scaledAppear));
  return { counts, total, appearMax };
}

// Check if stage is excluded for difficulty (0x4caa4a)
export function isStageExcluded(stage: StageData, difficulty: number): boolean {
  return ((stage.difficultyExcludeMask >> difficulty) & 1) !== 0;
}

// Enhanced roguelike-ready procedural stage generator (delegates to randomMapGenerator.ts)
export function generateRandomStage(stageNumber: number, rng: DelphiRng, difficulty = 2): StageData {
  return generateEnhancedRandomStage(stageNumber, rng, { difficulty }).stage;
}

// Legacy procedural random stage generator from sub_004cad6c (retained for reference)
export function generateLegacyRandomStage(stageNumber: number, rng: DelphiRng): StageData {
  const layer0 = new Int16Array(PLAY_COLS * PLAY_ROWS).fill(-1);
  const layer1 = new Int16Array(PLAY_COLS * PLAY_ROWS).fill(-1);

  const set0 = (x: number, y: number, v: number) => {
    if (x >= 0 && x < PLAY_COLS && y >= 0 && y < PLAY_ROWS) layer0[y * PLAY_COLS + x] = v;
  };
  const set1 = (x: number, y: number, v: number) => {
    if (x >= 0 && x < PLAY_COLS && y >= 0 && y < PLAY_ROWS) layer1[y * PLAY_COLS + x] = v;
  };
  const fill2x2_0 = (x: number, y: number, v: number) => {
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) set0(x + dx, y + dy, v);
    }
  };
  const fill2x2_1 = (x: number, y: number, v: number) => {
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) set1(x + dx, y + dy, v);
    }
  };

  // Pass 1 (0x4cad94..0x4cae0b): 2x2 water/ice patches on odd 1-indexed coords (even 0-indexed coords)
  const waterDenom = 9 - (stageNumber % 7);
  for (let y = 0; y < PLAY_ROWS; y += 2) {
    for (let x = 0; x < PLAY_COLS; x += 2) {
      if (rng.random(waterDenom) === 0) {
        fill2x2_0(x, y, rng.random(8)); // 0..3 ice, 4..7 water
      }
    }
  }

  // Pass 2 (0x4cae24..0x4caf44): tile-by-tile walls, 2x2 grass patches, and crystal
  const wallDenom = (stageNumber % 5) + 2;
  const grassDenom = 18 - ((stageNumber * 3) % 12);
  for (let y = 0; y < PLAY_ROWS; y++) {
    for (let x = 0; x < PLAY_COLS; x++) {
      if (layer0[y * PLAY_COLS + x] >= 4) continue; // skip water tiles
      if (rng.random(wallDenom) === 0) {
        set1(x, y, 24 + rng.random(36)); // 24..59 (brick, half/quarter brick, concrete, iron)
      } else if (rng.random(grassDenom) === 0) {
        fill2x2_1(x, y, 8 + rng.random(8)); // 8..15 (grass / burned grass)
      } else if (rng.random(30) === 0) {
        set1(x, y, 60 + rng.random(4)); // 60..63 (crystal)
      }
    }
  }

  // Flag brick fortress (x=18..21, y=27..29 in 0-indexed playable grid)
  for (let x = 18; x <= 21; x++) {
    set1(x, 27, 24 + rng.random(4));
  }
  set1(18, 28, 24 + rng.random(4));
  set1(18, 29, 24 + rng.random(4));
  set1(21, 28, 24 + rng.random(4));
  set1(21, 29, 24 + rng.random(4));

  // Exact enemy counts (0x4caffa..0x4cb043): random(2 + stageNumber / 5) across all 24 archetypes
  const enemyCounts = new Array<number>(24).fill(0);
  const perTypeRange = 2 + Math.trunc(stageNumber / 5);
  let total = 0;
  for (let i = 0; i < 24; i++) {
    let c = rng.random(perTypeRange);
    if (c > 99) c = 0;
    enemyCounts[i] = c;
    total += c;
  }
  if (total === 0) enemyCounts[0] = 1;

  const bgIdx = rng.random(14);
  const siIdx = rng.random(10);

  return {
    index: stageNumber - 1,
    caption: `Random Stage ${stageNumber}`,
    bgBitmap: `BG${bgIdx.toString().padStart(2, '0')}.jpg`,
    bgColor: '#000000',
    bgHTile: true,
    bgVTile: true,
    enemyCounts,
    enemyAppearMax: 8 + Math.trunc(stageNumber / 3),
    difficultyExcludeMask: 0,
    includeMaxSpeedPower: true,
    includeMaxCaissonArmor: true,
    siBitmap: `SI${siIdx.toString().padStart(2, '0')}.jpg`,
    layer0,
    layer1,
  };
}
