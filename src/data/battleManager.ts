import { DelphiRng } from '../engine/rng';
import { StageData, generateRandomStage, isStageExcluded, parseStageDat } from './stageLoader';

export const OFFICIAL_BATTLE_ID = 'official';
export const MT_BATTLE_ID = 'mt-pack';
export const RANDOM_BATTLE_ID = 'random';
export const ROGUELIKE_BATTLE_ID = 'roguelike';
export const STORAGE_CUSTOM_BATTLES = 'tank1d22_custom_battles_v1';

/**
 * Extensible battle mode:
 * - 'campaign': Fixed sequence of stages from a Stage.dat pack (Official, MT Pack, MapEditor custom packs)
 * - 'random': Endless procedurally generated stages
 * - 'roguelike': Reserved for future infinite roguelike mode with custom stage/reward generators
 */
export type BattleMode = 'campaign' | 'random' | 'roguelike';
export type BattleSource = 'builtin' | 'custom';

export interface BattleDefinition {
  id: string;
  mode: BattleMode;
  source: BattleSource;
  name: string;
  nameKey?: 'battleOfficialName' | 'battleMtName' | 'battleRandomName' | 'battleRoguelikeName';
  description?: string;
  descriptionKey?: 'battleOfficialDesc' | 'battleMtDesc' | 'battleRandomDesc' | 'battleRoguelikeDesc';
  hasSplashRecord: boolean;
  stageCount: number;
  stages: StageData[];
  dataUrl?: string;
  createdAt?: string;
  rawBase64?: string;
}

export interface PersistedCustomBattle {
  id: string;
  name: string;
  description?: string;
  createdAt: string;
  rawBase64: string;
}

export interface BattleStageResolution {
  stage: StageData;
  resolvedStageIndex: number;
  isRandom: boolean;
  difficultyIncreased: boolean;
}

export interface PlayableStageEntry {
  recordIndex: number;
  displayNum: number;
  stage: StageData;
}

export interface BattleStageProvider {
  readonly battle: BattleDefinition;
  readonly isEndless: boolean;
  getFirstPlayableIndex(): number;
  getPlayableStages(): PlayableStageEntry[];
  getSplashStage(fallbackStages?: StageData[]): StageData | null;
  resolveStage(
    stageIndex: number,
    stageNumber: number,
    difficulty: number,
    rng: DelphiRng
  ): BattleStageResolution;
}

/** Detect whether record 0 is a demo Splash Stage (e.g., Official Stage.dat) vs. a playable level */
export function detectHasSplashRecord(stages: StageData[]): boolean {
  if (stages.length <= 1) return false;
  return stages[0].caption.trim().toLowerCase().startsWith('splash');
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  if (typeof btoa === 'function') return btoa(binary);
  return Buffer.from(bytes).toString('base64');
}

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  if (typeof atob === 'function') {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
  }
  const buf = Buffer.from(base64, 'base64');
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

export class CampaignStageProvider implements BattleStageProvider {
  readonly battle: BattleDefinition;
  readonly isEndless = false;

  constructor(battle: BattleDefinition) {
    this.battle = battle;
  }

  getFirstPlayableIndex(): number {
    return this.battle.hasSplashRecord && this.battle.stages.length > 1 ? 1 : 0;
  }

  getPlayableStages(): PlayableStageEntry[] {
    const start = this.getFirstPlayableIndex();
    const result: PlayableStageEntry[] = [];
    for (let i = start; i < this.battle.stages.length; i++) {
      result.push({
        recordIndex: i,
        displayNum: i - start + 1,
        stage: this.battle.stages[i],
      });
    }
    return result;
  }

  getSplashStage(fallbackStages?: StageData[]): StageData | null {
    if (this.battle.hasSplashRecord && this.battle.stages.length > 0) {
      return this.battle.stages[0];
    }
    if (fallbackStages && fallbackStages.length > 0) {
      return fallbackStages[0];
    }
    return this.battle.stages[0] ?? null;
  }

  resolveStage(
    stageIndex: number,
    stageNumber: number,
    difficulty: number,
    rng: DelphiRng
  ): BattleStageResolution {
    const stages = this.battle.stages;
    if (stages.length === 0) {
      return {
        stage: generateRandomStage(stageNumber, rng, difficulty),
        resolvedStageIndex: 0,
        isRandom: true,
        difficultyIncreased: false,
      };
    }

    const minRec = this.getFirstPlayableIndex();
    let idx = stageIndex < minRec ? minRec : stageIndex;
    let diff = difficulty;
    let difficultyIncreased = false;
    let attempts = stages.length;

    while (attempts > 0) {
      if (idx >= stages.length) {
        idx = minRec;
        if (diff < 5) {
          diff++;
          difficultyIncreased = true;
        }
      }
      if (!isStageExcluded(stages[idx], diff)) {
        break;
      }
      idx++;
      attempts--;
    }

    const finalIdx = idx % stages.length;
    return {
      stage: stages[finalIdx],
      resolvedStageIndex: finalIdx,
      isRandom: false,
      difficultyIncreased,
    };
  }
}

export class RandomStageProvider implements BattleStageProvider {
  readonly battle: BattleDefinition;
  readonly isEndless = true;

  constructor(battle: BattleDefinition) {
    this.battle = battle;
  }

  getFirstPlayableIndex(): number {
    return 0;
  }

  getPlayableStages(): PlayableStageEntry[] {
    return [];
  }

  getSplashStage(fallbackStages?: StageData[]): StageData | null {
    return fallbackStages?.[0] ?? null;
  }

  resolveStage(
    _stageIndex: number,
    stageNumber: number,
    difficulty: number,
    rng: DelphiRng
  ): BattleStageResolution {
    return {
      stage: generateRandomStage(stageNumber, rng, difficulty),
      resolvedStageIndex: stageNumber,
      isRandom: true,
      difficultyIncreased: false,
    };
  }
}

export function createBattleProvider(battle: BattleDefinition): BattleStageProvider {
  switch (battle.mode) {
    case 'random':
    case 'roguelike':
      return new RandomStageProvider(battle);
    case 'campaign':
    default:
      return new CampaignStageProvider(battle);
  }
}

export class BattleManager {
  private battles = new Map<string, BattleDefinition>();

  constructor() {
    this.registerBuiltInPlaceholders();
  }

  private registerBuiltInPlaceholders(): void {
    this.battles.set(OFFICIAL_BATTLE_ID, {
      id: OFFICIAL_BATTLE_ID,
      mode: 'campaign',
      source: 'builtin',
      name: 'Official Campaign',
      nameKey: 'battleOfficialName',
      description: 'Classic 51-level campaign from Battle Tank v1.2.2.',
      descriptionKey: 'battleOfficialDesc',
      hasSplashRecord: true,
      stageCount: 0,
      stages: [],
      dataUrl: './assets/data/Stage.dat',
    });

    this.battles.set(MT_BATTLE_ID, {
      id: MT_BATTLE_ID,
      mode: 'campaign',
      source: 'builtin',
      name: 'MT Map Pack',
      nameKey: 'battleMtName',
      description: 'Challenging 5-level MT custom map pack.',
      descriptionKey: 'battleMtDesc',
      hasSplashRecord: false,
      stageCount: 0,
      stages: [],
      dataUrl: './assets/data/MT_Stage.dat',
    });

    this.battles.set(RANDOM_BATTLE_ID, {
      id: RANDOM_BATTLE_ID,
      mode: 'random',
      source: 'builtin',
      name: 'Endless Random',
      nameKey: 'battleRandomName',
      description: 'Infinite procedurally generated battlefields.',
      descriptionKey: 'battleRandomDesc',
      hasSplashRecord: false,
      stageCount: 0,
      stages: [],
    });

    this.battles.set(ROGUELIKE_BATTLE_ID, {
      id: ROGUELIKE_BATTLE_ID,
      mode: 'roguelike',
      source: 'builtin',
      name: 'Iron Protocol (Roguelike)',
      nameKey: 'battleRoguelikeName',
      description: '3-Act branching Roguelike campaign with chassis, weapon mods, relics, elites, and bosses.',
      descriptionKey: 'battleRoguelikeDesc',
      hasSplashRecord: false,
      stageCount: 0,
      stages: [],
    });
  }

  async loadBuiltInBattles(fetchFn: typeof fetch = fetch): Promise<void> {
    const builtinIds = [OFFICIAL_BATTLE_ID, MT_BATTLE_ID];
    await Promise.all(
      builtinIds.map(async (id) => {
        const def = this.battles.get(id);
        if (!def?.dataUrl) return;
        try {
          const resp = await fetchFn(def.dataUrl);
          if (!resp.ok) return;
          const ab = await resp.arrayBuffer();
          this.setBattleStages(id, parseStageDat(ab));
        } catch (err) {
          console.error(`Failed to load battle ${id} from ${def.dataUrl}`, err);
        }
      })
    );
  }

  setBattleStages(id: string, stages: StageData[]): void {
    const def = this.battles.get(id);
    if (!def) return;
    const hasSplash = detectHasSplashRecord(stages);
    def.stages = stages;
    def.hasSplashRecord = hasSplash;
    def.stageCount = hasSplash ? Math.max(0, stages.length - 1) : stages.length;
  }

  registerBattle(battle: BattleDefinition): void {
    this.battles.set(battle.id, battle);
  }

  getBattle(id: string): BattleDefinition | undefined {
    return this.battles.get(id);
  }

  getDefaultBattle(): BattleDefinition {
    return this.battles.get(OFFICIAL_BATTLE_ID)!;
  }

  getAllBattles(): BattleDefinition[] {
    return Array.from(this.battles.values());
  }

  getOfficialSplashStage(): StageData | null {
    const official = this.battles.get(OFFICIAL_BATTLE_ID);
    return official && official.stages.length > 0 ? official.stages[0] : null;
  }

  importCustomBattle(name: string, buffer: ArrayBuffer, description?: string): BattleDefinition {
    const stages = parseStageDat(buffer);
    if (stages.length === 0) {
      throw new Error('INVALID_STAGE_DAT');
    }
    const cleanName = name.trim() || 'Custom Battle';
    const hasSplash = detectHasSplashRecord(stages);
    const id = `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const def: BattleDefinition = {
      id,
      mode: 'campaign',
      source: 'custom',
      name: cleanName,
      description: description?.trim() || undefined,
      hasSplashRecord: hasSplash,
      stageCount: hasSplash ? Math.max(0, stages.length - 1) : stages.length,
      stages,
      createdAt: new Date().toLocaleDateString(),
      rawBase64: arrayBufferToBase64(buffer),
    };
    this.battles.set(id, def);
    return def;
  }

  deleteCustomBattle(id: string): boolean {
    const def = this.battles.get(id);
    if (!def || def.source !== 'custom') return false;
    return this.battles.delete(id);
  }

  exportCustomBattlesForStorage(): PersistedCustomBattle[] {
    const list: PersistedCustomBattle[] = [];
    for (const def of this.battles.values()) {
      if (def.source === 'custom' && def.rawBase64) {
        list.push({
          id: def.id,
          name: def.name,
          description: def.description,
          createdAt: def.createdAt ?? '',
          rawBase64: def.rawBase64,
        });
      }
    }
    return list;
  }

  loadCustomBattlesFromList(items: PersistedCustomBattle[]): void {
    for (const item of items) {
      if (!item || !item.id || !item.rawBase64) continue;
      try {
        const ab = base64ToArrayBuffer(item.rawBase64);
        const stages = parseStageDat(ab);
        if (stages.length === 0) continue;
        const hasSplash = detectHasSplashRecord(stages);
        this.battles.set(item.id, {
          id: item.id,
          mode: 'campaign',
          source: 'custom',
          name: item.name || 'Custom Battle',
          description: item.description,
          hasSplashRecord: hasSplash,
          stageCount: hasSplash ? Math.max(0, stages.length - 1) : stages.length,
          stages,
          createdAt: item.createdAt,
          rawBase64: item.rawBase64,
        });
      } catch {
        // Ignore corrupted persisted custom battles
      }
    }
  }
}
