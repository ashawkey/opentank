import type { CookieType, WeaponType } from '../data/constants';
import type { StageData } from '../data/stageLoader';
import type { TankEntity } from '../engine/entities';
import type {
  GameEngine,
  GameScreenState,
  PlayerInputState,
  PlayerProfile,
  SaveSlotData,
} from '../engine/gameEngine';
import type { Renderer } from '../render/renderer';

// ---------- Hook Context Definitions ----------

export interface BeforeStageGenerateContext {
  engine: GameEngine;
  stageIndex: number;
  stageNumber: number;
  difficulty: number;
  isRandomStage: boolean;
  /** Set this to provide a custom StageData (e.g. Roguelike generator) instead of vanilla generation/loading */
  stage: StageData | null;
}

export interface AfterStageLoadContext {
  engine: GameEngine;
  stage: StageData;
  isRandomStage: boolean;
}

export interface BeforeStageAdvanceContext {
  engine: GameEngine;
  won: boolean;
  nextStageIndex: number;
  nextStageNumber: number;
  /** Set to true to pause automatic transition to the next stage (e.g. open a Roguelike Shop UI), then call engine.advanceToNextStage() */
  cancel: boolean;
}

export interface StateChangeHookContext {
  engine: GameEngine;
  prevState: GameScreenState;
  nextState: GameScreenState;
}

export interface TickHookContext {
  engine: GameEngine;
  dt: number;
  p1Input: PlayerInputState;
  p2Input: PlayerInputState;
}

export interface TankSpawnHookContext {
  engine: GameEngine;
  tank: TankEntity;
  isPlayer: boolean;
  playerProfile?: PlayerProfile;
}

export interface ComputeTankMovementStatsContext {
  engine: GameEngine;
  tank: TankEntity;
  /** Internal speed units (px/ms = maxSpeed / 10000) */
  maxSpeed: number;
  /** Internal acceleration units per 25Hz control tick */
  accel: number;
}

export interface ComputeFireStatsContext {
  engine: GameEngine;
  tank: TankEntity;
  weapon: WeaponType;
  maxSlots: number;
  slotCost: number;
  cooldownDelta: number;
  bulletLife: number;
  bulletSpeed: number;
  bulletAccel: number;
  bulletMaxSpeed: number;
  bulletLifetimeMs: number;
  consumeAmmo: boolean;
  /** Set to true to prevent firing */
  cancel: boolean;
}

export interface BeforeTankDamageContext {
  engine: GameEngine;
  tank: TankEntity;
  damage: number;
  attackerTeam: number;
  attackerId: number;
  skipGroundSideEffects: boolean;
  /** Set to true to nullify/dodge this damage instance completely */
  cancel: boolean;
}

export interface AfterTankDamageContext {
  engine: GameEngine;
  tank: TankEntity;
  damage: number;
  attackerTeam: number;
  attackerId: number;
  killed: boolean;
}

export interface TankKilledHookContext {
  engine: GameEngine;
  tank: TankEntity;
  attackerTeam: number;
  attackerId: number;
  /** True for non-scoring direct kills (Bomb, Invuln Flag contact, Flag destroyed) */
  directKill: boolean;
}

export interface BeforeEnemyDropContext {
  engine: GameEngine;
  enemy: TankEntity;
  /** Vanilla rolled cookie type; set to another CookieType to override or null to skip spawning */
  cookieType: CookieType | null;
  lifeMs: number;
  /** Set to true to cancel vanilla cookie drop completely */
  cancel: boolean;
}

export interface BeforeCookiePickupContext {
  engine: GameEngine;
  tank: TankEntity;
  cookie: CookieType;
  /** Set to true to replace vanilla cookie effect with custom mod logic */
  cancel: boolean;
}

export interface AfterCookiePickupContext {
  engine: GameEngine;
  tank: TankEntity;
  cookie: CookieType;
}

export interface SaveSlotHookContext {
  engine: GameEngine;
  slot: SaveSlotData;
}

export interface RenderHookContext {
  engine: GameEngine;
  ctx: CanvasRenderingContext2D;
  renderer: Renderer;
}

// ---------- Hook Name -> Context Map ----------

export interface EngineHookMap {
  beforeStageGenerate: BeforeStageGenerateContext;
  afterStageLoad: AfterStageLoadContext;
  beforeStageAdvance: BeforeStageAdvanceContext;
  onStateChange: StateChangeHookContext;
  beforeTick: TickHookContext;
  afterTick: TickHookContext;
  onTankSpawn: TankSpawnHookContext;
  computeTankMovementStats: ComputeTankMovementStatsContext;
  computeFireStats: ComputeFireStatsContext;
  beforeTankDamage: BeforeTankDamageContext;
  afterTankDamage: AfterTankDamageContext;
  onTankKilled: TankKilledHookContext;
  beforeEnemyDrop: BeforeEnemyDropContext;
  beforeCookiePickup: BeforeCookiePickupContext;
  afterCookiePickup: AfterCookiePickupContext;
  onExportSave: SaveSlotHookContext;
  onLoadSave: SaveSlotHookContext;
  afterRenderPlayfield: RenderHookContext;
  afterRenderHud: RenderHookContext;
}

export type HookName = keyof EngineHookMap;
export type HookHandler<K extends HookName> = (ctx: EngineHookMap[K]) => void;

export interface HookRegisterOptions {
  /** Lower priority executes first (default: 0). Ties preserve registration order for determinism. */
  priority?: number;
  /** Optional mod/plugin identifier for bulk cleanup via unregisterByOwner(owner) */
  owner?: string;
}

interface HookEntry<K extends HookName> {
  handler: HookHandler<K>;
  priority: number;
  order: number;
  owner?: string;
}

/**
 * Deterministic, priority-ordered hook registry for Mod/Plugin extensibility.
 * Zero-allocation fast path when no listeners are registered for a hook (`has(name) === false`).
 */
export class HookRegistry {
  private readonly listeners = new Map<HookName, HookEntry<HookName>[]>();
  private nextOrder = 0;

  on<K extends HookName>(
    name: K,
    handler: HookHandler<K>,
    options: HookRegisterOptions = {}
  ): () => void {
    const entry: HookEntry<HookName> = {
      handler: handler as HookHandler<HookName>,
      priority: options.priority ?? 0,
      order: this.nextOrder++,
      owner: options.owner,
    };

    let list = this.listeners.get(name);
    if (!list) {
      list = [];
      this.listeners.set(name, list);
    }
    list.push(entry);
    list.sort((a, b) => (a.priority !== b.priority ? a.priority - b.priority : a.order - b.order));

    return () => {
      this.off(name, handler);
    };
  }

  off<K extends HookName>(name: K, handler: HookHandler<K>): void {
    const list = this.listeners.get(name);
    if (!list) return;
    const idx = list.findIndex((e) => e.handler === (handler as HookHandler<HookName>));
    if (idx >= 0) {
      list.splice(idx, 1);
      if (list.length === 0) {
        this.listeners.delete(name);
      }
    }
  }

  /** Remove all hooks registered by a specific mod/plugin owner */
  unregisterByOwner(owner: string): void {
    for (const [name, list] of this.listeners.entries()) {
      const filtered = list.filter((e) => e.owner !== owner);
      if (filtered.length === 0) {
        this.listeners.delete(name);
      } else if (filtered.length !== list.length) {
        this.listeners.set(name, filtered);
      }
    }
  }

  /** Remove all registered hooks across all hook points */
  clear(): void {
    this.listeners.clear();
  }

  /** Fast-path check so callers can avoid allocating context objects when unused */
  has(name: HookName): boolean {
    const list = this.listeners.get(name);
    return Boolean(list && list.length > 0);
  }

  /** Number of listeners registered for a given hook */
  count(name: HookName): number {
    return this.listeners.get(name)?.length ?? 0;
  }

  /** Emit a hook synchronously in deterministic (priority, insertionOrder) sequence */
  emit<K extends HookName>(name: K, ctx: EngineHookMap[K]): EngineHookMap[K] {
    const list = this.listeners.get(name);
    if (!list || list.length === 0) return ctx;
    // Snapshot array so handlers can safely subscribe/unsubscribe during emit
    const snapshot = list.slice();
    for (let i = 0; i < snapshot.length; i++) {
      snapshot[i].handler(ctx);
    }
    return ctx;
  }
}
