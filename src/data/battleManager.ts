import { DelphiRng } from '../engine/rng';
import type { LocalizedText } from '../mods/modHost';
import { StageData, generateRandomStage, isStageExcluded, parseStageDat } from './stageLoader';

export const OFFICIAL_BATTLE_ID = 'official';
export const RANDOM_BATTLE_ID = 'random';
export const ROGUELIKE_BATTLE_ID = 'roguelike';

/**
 * Extensible battle mode:
 * - 'campaign': Fixed sequence of stages from a Stage.dat pack (Official; mods may register more via registerBattle)
 * - 'random': Endless procedurally generated stages
 * - 'roguelike': Reserved for future infinite roguelike mode with custom stage/reward generators
 */
export type BattleMode = 'campaign' | 'random' | 'roguelike';

export interface BattleDefinition {
  id: string;
  mode: BattleMode;
  name: LocalizedText;
  nameKey?: 'battleOfficialName' | 'battleRandomName' | 'battleRoguelikeName';
  description?: LocalizedText;
  descriptionKey?: 'battleOfficialDesc' | 'battleRandomDesc' | 'battleRoguelikeDesc';
  hasSplashRecord: boolean;
  stageCount: number;
  stages: StageData[];
  dataUrl?: string;
  /** Mod that registered this battle (removed when the mod is disabled; required by both online peers) */
  ownerModId?: string;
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
      name: 'Official Campaign',
      nameKey: 'battleOfficialName',
      description: 'Classic 51-level campaign from Battle Tank v1.2.2.',
      descriptionKey: 'battleOfficialDesc',
      hasSplashRecord: true,
      stageCount: 0,
      stages: [],
      dataUrl: './assets/data/Stage.dat',
    });

    this.battles.set(RANDOM_BATTLE_ID, {
      id: RANDOM_BATTLE_ID,
      mode: 'random',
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
    const builtinIds = [OFFICIAL_BATTLE_ID];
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

  unregisterByOwner(ownerModId: string): void {
    for (const [id, def] of this.battles) {
      if (def.ownerModId === ownerModId) this.battles.delete(id);
    }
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
}
