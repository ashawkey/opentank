import {
  AuxItem,
  COOKIE_NAMES,
  CookieType,
  DIFFICULTIES,
  DIR_DX,
  DIR_DY,
  Direction,
  ENEMY_ARCHETYPES,
  ENEMY_SPAWN_POINTS,
  EXTRA_LIFE_THRESHOLDS,
  FIXED_TICK_MS,
  FLAG_TILE_X,
  FLAG_TILE_Y,
  GAME_SPEED_TABLE,
  MAP_COLS,
  MAP_ROWS,
  MINE_PLACE_OFFSETS,
  MINE_SEARCH_ORDER,
  P1_SPAWN_X,
  P1_SPAWN_Y,
  P2_SPAWN_X,
  P2_SPAWN_Y,
  SHOT_OFFSET_LV2,
  SHOT_OFFSET_LV3,
  STAGE_SCORE_GROUP,
  TILE_SIZE,
  WEAPONS,
  WeaponType,
  getTankAccel,
  getTankMaxSpeed,
} from '../data/constants';
import {
  StageData,
  generateRandomStage,
  isStageExcluded,
  scaleStageEnemies,
} from '../data/stageLoader';
import {
  BattleDefinition,
  BattleMode,
  OFFICIAL_BATTLE_ID,
  detectHasSplashRecord,
} from '../data/battleManager';
import { DelphiRng } from './rng';
import { TileMap, isGrass, isIce, isSolidWall, isWater } from './tileMap';
import { HookRegistry } from '../mods/hooks';
import {
  BulletEntity,
  CookieEntity,
  ExplosionEntity,
  FireEntity,
  FlagEntity,
  FloatingTextEntity,
  FloatingTextPayload,
  FlyingTankEntity,
  FxSpriteEntity,
  MineEntity,
  Rect,
  TankEntity,
  allocId,
  applyExplosionWallDamage,
  canTankOccupy,
  checkTankOnIce,
  createEnemyTank,
  createExplosion,
  createPlayerTank,
  getExplosionTileFrame,
  getShieldRect,
  getTankBodyRect,
  getTankHitbox,
  getTankMaxSlots,
  rectsOverlap,
  resetEntityIdCounter,
} from './entities';

export type GameScreenState =
  | 'splash'
  | 'title'
  | 'hiscore'
  | 'stage_intro'
  | 'playing'
  | 'stage_out'
  | 'stage_score'
  | 'game_over';

export interface StageOutTransition {
  won: boolean;
  timerMs: number;
  durationMs: number; // 4000ms exact (0..3000ms live playfield + music + banner, 3000..3500ms 4-quadrant curtain wipe, 3500..4000ms hold)
  slideMode: 0 | 1 | 2; // 0=vertical, 1=diagonal corners, 2=horizontal (exact 0x4ca1e2 random(3))
}

/**
 * Online link exposed to mods while a lockstep session is active (null when offline).
 * Messages are reliable & ordered; each peer only receives messages sent by the other peer.
 */
export interface EngineNetLink {
  readonly role: 'host' | 'guest';
  readonly localPlayerNum: 1 | 2;
  send(modId: string, payload: unknown): void;
  /** Register the handler for messages addressed to `modId` (replaces any previous handler) */
  onMessage(modId: string, handler: ((payload: unknown) => void) | null): void;
  /** Called once when the link goes away (disconnect / back to lobby); `engine.net` is already null */
  onDetach(modId: string, handler: (() => void) | null): void;
  /** Host only: end the match for both peers and return to the online lobby */
  leaveToLobby(): void;
}

export interface PlayerInputState {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  fireNormal: boolean;   // Command 5 (U / Num4) — always fires Normal cannon
  fireSpecial: boolean;  // Command 6 (I / Num5) — fires Special Weapon (falls back to Normal if ammo=0)
  join: boolean;
}

export interface GameOptions {
  difficulty: number;      // 0..5
  credits: number;         // 0..99
  gameSpeed: number;       // 0..4 (index into GAME_SPEED_TABLE)
  startStage: number;      // 1..N
  p1Name: string;
  p2Name: string;
  shadowAlpha: number;     // 0..255
  volume: number;          // 0..100
  friendlyFire: boolean;
  friendlyFlagDamage: boolean;
  showFps: boolean;
  randomStages: boolean;
  crispScaling: boolean;
}

export const DEFAULT_OPTIONS: GameOptions = {
  difficulty: 2,
  credits: 5,
  gameSpeed: 1,
  startStage: 1,
  p1Name: 'Player 1',
  p2Name: 'Player 2',
  shadowAlpha: 128,
  volume: 40,
  friendlyFire: false,
  friendlyFlagDamage: false,
  showFps: false,
  randomStages: false,
  crispScaling: true,
};

export interface HighScoreEntry {
  name: string;
  score: number;
  stage: number;
  difficulty: number;
}

export interface PlayerProfile {
  playerNum: 1 | 2;
  name: string;
  joined: boolean;
  lives: number;
  score: number;
  nextExtraLifeIdx: number;
  // Persistent loadout carried across stages (exact single special weapon slot)
  speedLvl: number;
  powerLvl: number;
  armor: number;
  specialWeapon: WeaponType;
  specialAmmo: number;
  auxItem: AuxItem;
  // Saved Memory of Sea loadout restored on respawn (0x49986c / 0x498f10)
  savedMemory?: {
    specialWeapon: WeaponType;
    specialAmmo: number;
    speedLvl: number;
    powerLvl: number;
  } | null;
  // Stage stats
  stageKills: number[]; // length 24
  hits: number;
  maxHits: number;
  hitTimerMs: number;
  combos: number;
  maxCombos: number;
  comboTimerMs: number;
  respawnTimerMs: number;
  continuePromptMs: number;
}

export interface StageScoreSummary {
  won: boolean;
  timerMs: number;
  durationMs: number;
  players: {
    playerNum: 1 | 2;
    joined: boolean;
    name: string;
    groupKills: number[]; // length 8 (4 rows x 2 cols)
    rowScores: number[];  // length 4
    totalKillPts: number;
    maxHits: number;
    maxCombos: number;
    stageBonus: number;
  }[];
  bonusAwarded: boolean;
}

export interface SaveSlotData {
  savedAt: string;
  battleId?: string;
  battleName?: string;
  stageIndex: number;
  stageNumber: number;
  unlockedStages?: number[];
  difficulty: number;
  creditsLeft: number;
  twoPlayerMode: boolean;
  randomStages?: boolean;
  players: [PlayerProfile, PlayerProfile];
  modData?: Record<string, Record<string, unknown>>;
}

export interface OnlineMatchConfig {
  seed: number;
  customSeed?: boolean;
  battleId?: string;
  difficulty: number;
  credits: number;
  gameSpeed: number;
  startStage: number;
  friendlyFire: boolean;
  friendlyFlagDamage?: boolean;
  randomStages: boolean;
  p1Name: string;
  p2Name: string;
}

export interface EngineCallbacks {
  onPlaySfx?: (name: string, volumeScale?: number) => void;
  onStateChange?: (state: GameScreenState) => void;
  onAutoSaveRequest?: () => void;
}

interface StageStartSnapshot {
  stage: StageData;
  isRandomStage: boolean;
  creditsLeft: number;
  players: [PlayerProfile, PlayerProfile];
  modData: Record<string, Record<string, unknown>>;
}

function clonePlayerProfile(p: PlayerProfile): PlayerProfile {
  return {
    ...p,
    savedMemory: p.savedMemory ? { ...p.savedMemory } : p.savedMemory,
    stageKills: p.stageKills.slice(),
  };
}

export class GameEngine {
  readonly rng = new DelphiRng();
  readonly map = new TileMap();
  readonly hooks = new HookRegistry();
  readonly callbacks: EngineCallbacks;

  /** Mod-owned serializable state namespaced by modId (persisted in SaveSlotData and StageStartSnapshot) */
  modData: Record<string, Record<string, unknown>> = {};

  options: GameOptions = { ...DEFAULT_OPTIONS };
  stages: StageData[] = [];
  currentStage: StageData | null = null;
  battleId = OFFICIAL_BATTLE_ID;
  battleMode: BattleMode = 'campaign';
  hasSplashRecord = true;
  splashStageFallback: StageData | null = null;
  unlockedStages = new Set<number>();

  state: GameScreenState = 'title';
  titleSelection = 0; // 0=1P, 1=2P, 2=Hiscore
  paused = false;
  /**
   * Set by mods while an out-of-battle menu phase is active (e.g. a Roguelike map or shop).
   * Local `update()` and online lockstep stop stepping at the exact tick it is raised, so both
   * peers freeze on the same tick and apply menu decisions before simulation resumes.
   */
  simulationHeld = false;
  /** Active online lockstep link for mods (set by LockstepSession while a match is running) */
  net: EngineNetLink | null = null;
  /**
   * Vanilla score system (kill/cookie/hit points, StageScore bonus, score-threshold 1UPs).
   * Reset to true on every stage load; mods with their own economy clear it in `afterStageLoad`.
   */
  scoringEnabled = true;

  stageIndex = 0;      // 0-based index into stages[]
  stageNumber = 1;     // display stage counter (increments continuously)
  difficulty = 2;
  creditsLeft = 5;
  twoPlayerMode = false;
  hasActiveRun = false; // true while a run can be continued from current stage on Title screen

  // Timing
  private accMs = 0;
  tickCount = 0;
  stateTimerMs = 0;
  private pathRebuildTick = 240;

  // Global freeze timers (0x4d74d8 Hold Enemy, 0x4d74dc Hold Player)
  holdEnemyMs = 0;
  holdPlayerMs = 0;

  // StageOut transition (State 6, 0x4ca03c..0x4ca36c)
  stageOut: StageOutTransition | null = null;

  // Entities
  players: [PlayerProfile, PlayerProfile];
  tanks: TankEntity[] = [];
  bullets: BulletEntity[] = [];
  explosions: ExplosionEntity[] = [];
  fires: FireEntity[] = [];
  mines: MineEntity[] = [];
  flyingTanks: FlyingTankEntity[] = [];
  cookies: CookieEntity[] = [];
  fxSprites: FxSpriteEntity[] = [];
  floatingTexts: FloatingTextEntity[] = [];
  flag: FlagEntity = {
    x: FLAG_TILE_X * TILE_SIZE,
    y: FLAG_TILE_Y * TILE_SIZE,
    alive: true,
    invulnMs: 20000,
    guardTimerMs: 0,
    savedRing: new Int16Array(16).fill(-1),
    ringTimers: new Int32Array(16),
    animPhase: 0,
    removed: false,
  };

  // Enemy queue for current stage
  enemyPool: number[] = [];
  enemiesRemainingToSpawn = 0;
  enemyAppearMax = 6;
  enemySpawnTimerMs = 4000;
  private stageEndDelayMs = 0;

  // StageScore screen data
  stageScore: StageScoreSummary | null = null;
  private stageAdvanceDeferred = false;
  highScores: HighScoreEntry[] = [];

  // Snapshot captured at the start of each stage so "Restart Stage" restores the exact stage & pre-stage player state
  private stageStartSnapshot: StageStartSnapshot | null = null;

  // Edge detection for join button
  private prevJoin = [false, false];

  constructor(stages: StageData[], callbacks: EngineCallbacks = {}, seed?: number) {
    this.stages = stages;
    this.hasSplashRecord = detectHasSplashRecord(stages);
    this.splashStageFallback = stages.length > 0 ? stages[0] : null;
    this.callbacks = callbacks;
    if (seed !== undefined) this.rng.setSeed(seed);
    this.players = [
      this.createDefaultProfile(1, this.options.p1Name),
      this.createDefaultProfile(2, this.options.p2Name),
    ];

    this.map.onTreasureRevealed = (tx, ty, cookieId) => {
      this.spawnCookieAt(
        tx * TILE_SIZE,
        ty * TILE_SIZE,
        cookieId as CookieType,
        60000
      );
      this.playSfx('HitWall2');
    };
  }

  getModData<T extends Record<string, unknown>>(modId: string, createDefault?: () => T): T {
    let bucket = this.modData[modId] as T | undefined;
    if (!bucket) {
      bucket = createDefault ? createDefault() : ({} as T);
      this.modData[modId] = bucket;
    }
    return bucket;
  }

  setModData<T extends Record<string, unknown>>(modId: string, data: T): void {
    this.modData[modId] = data;
  }

  clearModData(modId?: string): void {
    if (modId === undefined) {
      this.modData = {};
    } else {
      delete this.modData[modId];
    }
  }

  /**
   * Check if a tank currently possesses an AuxItem capability.
   * Zero-overhead fast path when no `checkTankAux` hook is registered.
   */
  hasTankAux(tank: TankEntity, aux: AuxItem): boolean {
    const base = tank.auxItem === aux;
    if (!this.hooks.has('checkTankAux')) return base;
    return this.hooks.emit('checkTankAux', { engine: this, tank, aux, hasAux: base }).hasAux;
  }

  private readonly auxChecker = (tank: TankEntity, aux: AuxItem): boolean => this.hasTankAux(tank, aux);

  playSfx(name: string, volumeScale?: number): void {
    this.callbacks.onPlaySfx?.(name, volumeScale);
  }

  private setState(next: GameScreenState): void {
    const prevState = this.state;
    this.state = next;
    this.stateTimerMs = 0;
    this.callbacks.onStateChange?.(next);
    if (this.hooks.has('onStateChange')) {
      this.hooks.emit('onStateChange', { engine: this, prevState, nextState: next });
    }
  }

  private createFreshFlag(): FlagEntity {
    return {
      x: FLAG_TILE_X * TILE_SIZE,
      y: FLAG_TILE_Y * TILE_SIZE,
      alive: true,
      invulnMs: 20000, // Exact 0x49835f: Flag starts every stage with 20,000ms invulnerability
      guardTimerMs: 0,
      savedRing: new Int16Array(16).fill(-1),
      ringTimers: new Int32Array(16),
      animPhase: 0,
      removed: false,
    };
  }

  private createDefaultProfile(playerNum: 1 | 2, name: string): PlayerProfile {
    return {
      playerNum,
      name,
      joined: false,
      lives: 4, // Exact 0x4ce427: SetRest(player, 4) = 1 active + 3 reserve lives
      score: 0,
      nextExtraLifeIdx: 0,
      speedLvl: 0,
      powerLvl: 0,
      armor: 4,
      specialWeapon: WeaponType.Rapid,
      specialAmmo: 50,
      auxItem: AuxItem.None,
      savedMemory: null,
      stageKills: new Array<number>(24).fill(0),
      hits: 0,
      maxHits: 0,
      hitTimerMs: 0,
      combos: 0,
      maxCombos: 0,
      comboTimerMs: 0,
      respawnTimerMs: 0,
      continuePromptMs: 0,
    };
  }

  /** Exact player spawn defaults & Easter Eggs from 0x49850c */
  private applyFreshSpawnLoadout(p: PlayerProfile, isContinue: boolean): void {
    const diff = this.difficulty;
    p.specialWeapon = WeaponType.Rapid;
    p.auxItem = AuxItem.None;

    if (diff === 0) {
      p.speedLvl = 1;
      p.powerLvl = 1;
      p.armor = 6;
      p.specialAmmo = WEAPONS[WeaponType.Rapid].ammoBase * 2;
    } else if (diff === 1) {
      p.speedLvl = 0;
      p.powerLvl = 0;
      p.armor = 5;
      p.specialAmmo = WEAPONS[WeaponType.Rapid].ammoBase * 2;
    } else if (diff === 2) {
      p.speedLvl = 0;
      p.powerLvl = 0;
      p.armor = 4;
      p.specialAmmo = WEAPONS[WeaponType.Rapid].ammoBase;
    } else {
      p.speedLvl = 0;
      p.powerLvl = 0;
      p.armor = 3;
      p.specialAmmo = WEAPONS[WeaponType.Rapid].ammoBase;
    }

    // Exact author Easter Eggs from 0x49850c: applied BEFORE continue bonus (0x4985ea)
    const trimmed = p.name.trim();
    if (trimmed === 'Leonardo') {
      p.speedLvl = Math.max(p.speedLvl, 2);
      p.powerLvl = Math.max(p.powerLvl, 2);
      p.armor = 4;
      p.specialWeapon = WeaponType.Explose;
      p.specialAmmo = WEAPONS[WeaponType.Explose].ammoBase * 2;
      p.auxItem = AuxItem.AntiSkid;
    } else if (trimmed === 'River') {
      p.speedLvl = Math.max(p.speedLvl, 2);
      p.powerLvl = Math.max(p.powerLvl, 2);
      p.armor = 4;
      p.specialWeapon = WeaponType.Fire;
      p.specialAmmo = WEAPONS[WeaponType.Fire].ammoBase * 3;
      p.auxItem = AuxItem.AmphiTank;
    }

    // Exact 0x4985ea..0x49861e: Continue bonus applies AFTER Easter Egg presets
    if (isContinue) {
      p.speedLvl = Math.min(3, p.speedLvl + 1);
      p.powerLvl = Math.min(3, p.powerLvl + 1);
      p.specialAmmo = Math.min(
        WEAPONS[p.specialWeapon].ammoBase * 5,
        p.specialAmmo + WEAPONS[p.specialWeapon].ammoBase
      );
    }
  }

  /** Exact Memory of Sea loadout restore on respawn from 0x498f10 */
  private applySavedMemory(p: PlayerProfile): void {
    const mem = p.savedMemory;
    if (!mem) return;
    p.savedMemory = null;

    if (mem.specialWeapon === p.specialWeapon) {
      const maxAmmo = WEAPONS[p.specialWeapon].ammoBase * 5;
      p.specialAmmo = Math.min(maxAmmo, p.specialAmmo + mem.specialAmmo);
    } else {
      p.specialWeapon = mem.specialWeapon;
      const maxAmmo = WEAPONS[p.specialWeapon].ammoBase * 5;
      p.specialAmmo = Math.min(maxAmmo, mem.specialAmmo);
    }
    p.speedLvl = Math.max(p.speedLvl, mem.speedLvl);
    p.powerLvl = Math.max(p.powerLvl, mem.powerLvl);
  }

  /** Switch active battle definition (campaign, MT pack, custom MapEditor pack, random/roguelike) */
  setBattle(battle: BattleDefinition): void {
    this.battleId = battle.id;
    this.battleMode = battle.mode;
    this.hasSplashRecord = battle.hasSplashRecord;
    this.stages = battle.stages;
    this.options.randomStages = battle.mode === 'random' || battle.mode === 'roguelike';
  }

  getFirstPlayableStageIndex(): number {
    return this.hasSplashRecord && this.stages.length > 1 ? 1 : 0;
  }

  isStageUnlocked(recordIndex: number): boolean {
    return this.unlockedStages.has(recordIndex);
  }

  startNewGame(twoPlayers: boolean, startStageRecord?: number, startingPlayer: 1 | 2 = 1, customSeed?: number): void {
    this.twoPlayerMode = twoPlayers;
    this.difficulty = Math.max(0, Math.min(5, this.options.difficulty));
    this.creditsLeft = this.options.credits;
    if (customSeed !== undefined) {
      this.rng.setSeed((customSeed >>> 0) || 1);
    }
    // Stage.dat Record 0 is Splash Stage (demo) when hasSplashRecord is true; otherwise campaign starts at Record 0!
    const minRec = this.getFirstPlayableStageIndex();
    const requested = startStageRecord ?? Math.max(minRec, this.options.startStage);
    this.stageIndex = this.stages.length > 0
      ? Math.max(minRec, Math.min(this.stages.length - 1, requested))
      : 0;
    this.stageNumber = 1;
    this.unlockedStages.clear();
    this.paused = false;
    this.simulationHeld = false;
    this.hasActiveRun = true;

    this.players = [
      this.createDefaultProfile(1, this.options.p1Name || 'Player 1'),
      this.createDefaultProfile(2, this.options.p2Name || 'Player 2'),
    ];

    if (twoPlayers) {
      this.players[0].joined = true;
      this.players[0].lives = 4;
      this.applyFreshSpawnLoadout(this.players[0], false);
      this.players[1].joined = true;
      this.players[1].lives = 4;
      this.applyFreshSpawnLoadout(this.players[1], false);
    } else {
      const idx = startingPlayer - 1;
      this.players[idx].joined = true;
      this.players[idx].lives = 4;
      this.applyFreshSpawnLoadout(this.players[idx], false);
    }

    this.playSfx('SignIn');
    if (this.hooks.has('onNewGame')) {
      const ngCtx = this.hooks.emit('onNewGame', {
        engine: this,
        twoPlayers,
        startingPlayer,
        customSeed,
        cancelBeginStage: false,
      });
      if (ngCtx.cancelBeginStage) return;
    }
    this.beginStage();
  }

  /** Deterministic entry point for online 2P lockstep matches (new game or resume from save slot) */
  startOnlineMatch(config: OnlineMatchConfig, saveSlot?: SaveSlotData): void {
    resetEntityIdCounter();
    this.rng.setSeed(config.seed >>> 0);
    this.tickCount = 0;
    this.accMs = 0;
    this.pathRebuildTick = 240;
    this.prevJoin = [false, false];

    const p1Name = config.p1Name || saveSlot?.players[0]?.name || 'Player 1';
    const p2Name = config.p2Name || saveSlot?.players[1]?.name || 'Player 2';

    this.options = {
      ...this.options,
      difficulty: saveSlot ? saveSlot.difficulty : config.difficulty,
      credits: saveSlot ? saveSlot.creditsLeft : config.credits,
      gameSpeed: config.gameSpeed,
      startStage: saveSlot ? saveSlot.stageIndex : config.startStage,
      friendlyFire: config.friendlyFire,
      friendlyFlagDamage: config.friendlyFlagDamage ?? false,
      randomStages: saveSlot ? false : config.randomStages,
      p1Name,
      p2Name,
    };

    if (saveSlot) {
      const cloned: SaveSlotData = {
        ...saveSlot,
        twoPlayerMode: true,
        players: [
          JSON.parse(JSON.stringify(saveSlot.players[0])),
          JSON.parse(JSON.stringify(saveSlot.players[1])),
        ],
      };
      cloned.players[0].name = p1Name;
      cloned.players[1].name = p2Name;
      this.difficulty = cloned.difficulty;
      // Ensure both players are active if resuming a 1P save into 2P co-op
      for (const pl of cloned.players) {
        if (!pl.joined || pl.lives <= 0) {
          pl.joined = true;
          pl.lives = 4;
          pl.savedMemory = null;
          this.applyFreshSpawnLoadout(pl, false);
        }
      }
      this.playSfx('SignIn');
      this.loadSaveSlot(cloned);
      return;
    }

    this.startNewGame(true, config.startStage, 1, config.customSeed ? config.seed : undefined);
  }

  /** Fast 32-bit FNV-1a checksum of core simulation state for lockstep desync detection */
  computeSyncHash(): number {
    let h = 2166136261 >>> 0;
    const mix = (v: number) => {
      h ^= v >>> 0;
      h = Math.imul(h, 16777619) >>> 0;
    };

    mix(this.tickCount);
    mix(this.rng.getSeed());
    mix(this.stageIndex);
    mix(this.stageNumber);
    mix(this.difficulty);
    mix(this.creditsLeft);
    mix(this.holdEnemyMs);
    mix(this.holdPlayerMs);
    mix(this.flag.alive ? 1 : 0);
    mix(this.flag.invulnMs);
    mix(this.enemiesRemainingToSpawn);

    for (const p of this.players) {
      mix(p.joined ? 1 : 0);
      mix(p.lives);
      mix(p.score);
      mix(p.armor);
      mix(p.speedLvl);
      mix(p.powerLvl);
      mix(p.specialWeapon);
      mix(p.specialAmmo);
      mix(p.auxItem);
    }

    mix(this.tanks.length);
    for (const t of this.tanks) {
      mix(t.isPlayer ? 1 : 0);
      mix(t.playerNum);
      mix(t.archetypeId + 1);
      mix(Math.round(t.x * 16));
      mix(Math.round(t.y * 16));
      mix(t.dir);
      mix(t.armor);
      mix(t.dead ? 1 : 0);
    }

    mix(this.bullets.length);
    for (const b of this.bullets) {
      mix(b.team);
      mix(b.weapon);
      mix(Math.round(b.x * 16));
      mix(Math.round(b.y * 16));
      mix(b.dir);
      if (b.guard || b.noIntercept) mix((b.guard ?? 0) * 2 + (b.noIntercept ? 1 : 0));
    }

    mix(this.cookies.length);
    mix(this.mines.length);

    const modKeys = Object.keys(this.modData);
    if (modKeys.length > 0) {
      modKeys.sort();
      const serialized = JSON.stringify(
        modKeys.map((k) => [k, this.modData[k]])
      );
      for (let i = 0; i < serialized.length; i++) {
        mix(serialized.charCodeAt(i));
      }
    }
    return h >>> 0;
  }

  /** State 1: Live animated Splash Stage demo (Record 0 "TANK" map, exact 0x4c988c) */
  startSplashDemo(): void {
    this.paused = false;
    this.clearEntities();
    this.stageScore = null;
    this.difficulty = 2; // 0x4c98ba: mov dx, 2
    const splashStage =
      (this.hasSplashRecord && this.stages.length > 0 ? this.stages[0] : null) ??
      this.splashStageFallback ??
      (this.stages.length > 0 ? this.stages[0] : generateRandomStage(0, this.rng));
    this.currentStage = splashStage;
    this.map.loadStage(splashStage, this.rng);
    this.flag = this.createFreshFlag();
    const diffCfg = DIFFICULTIES[2];
    const { counts, appearMax } = scaleStageEnemies(splashStage, diffCfg, this.rng);
    this.enemyPool = [];
    for (let id = 0; id < 24; id++) {
      for (let c = 0; c < counts[id]; c++) this.enemyPool.push(id);
    }
    this.enemiesRemainingToSpawn = this.enemyPool.length;
    this.enemyAppearMax = appearMax;
    this.enemySpawnTimerMs = 800;
    this.setState('splash');
  }

  returnToTitle(): void {
    this.paused = false;
    this.simulationHeld = false;
    this.stageOut = null;
    // Sync active player tank loadouts to profiles before clearing entities so returning from ESC keeps current stage & progress
    for (const t of this.tanks) {
      if (t.isPlayer && !t.dead) this.syncProfileFromTank(t);
    }
    this.clearEntities();
    // Exact 0x4ca46e..0x4ca4c1: if out of credits and no alive players remain, reset run to Stage 1
    const hasAlivePlayer = this.players.some((p) => p.joined && p.lives > 0);
    if (!hasAlivePlayer && this.creditsLeft <= 0) {
      this.hasActiveRun = false;
      this.stageStartSnapshot = null;
      this.stageNumber = 1;
      const minRec = this.getFirstPlayableStageIndex();
      this.stageIndex = this.stages.length > 0
        ? Math.max(minRec, Math.min(this.stages.length - 1, this.options.startStage))
        : 0;
    }
    this.setState('title');
  }

  canContinueFromTitle(): boolean {
    if (!this.hasActiveRun) return false;
    const hasAlivePlayer = this.players.some((p) => p.joined && p.lives > 0);
    return hasAlivePlayer || this.creditsLeft > 0;
  }

  /** Pressing Fire on Title screen: continues from current stage if an active run exists, else starts new game (0x4ca46e / 0x4ce344) */
  startOrContinueFromTitle(startingPlayer: 1 | 2 = 1): void {
    if (!this.canContinueFromTitle()) {
      this.startNewGame(false, undefined, startingPlayer);
      return;
    }

    const p = this.players[startingPlayer - 1];
    const anyAlive = this.players.some((pl) => pl.joined && pl.lives > 0);

    if (!anyAlive) {
      // Continuing after Game Over / losing all lives (consumes 1 credit, keeps current stageIndex & stageNumber)
      if (this.creditsLeft <= 0) {
        this.startNewGame(false, undefined, startingPlayer);
        return;
      }
      this.creditsLeft--;
      p.joined = true;
      p.lives = 4;
      p.score = 0;
      p.nextExtraLifeIdx = 0;
      p.savedMemory = null;
      this.applyFreshSpawnLoadout(p, true);
    } else if (!p.joined || p.lives <= 0) {
      // Pressing P2 Fire when only P1 was alive (or vice versa): join/revive that player if credits allow
      if (this.creditsLeft > 0) {
        this.creditsLeft--;
        p.joined = true;
        p.lives = 4;
        p.savedMemory = null;
        this.applyFreshSpawnLoadout(p, false);
      }
    }

    this.paused = false;
    this.playSfx('SignIn');
    if (this.hooks.has('onContinueGame')) {
      const ctx = this.hooks.emit('onContinueGame', {
        engine: this,
        startingPlayer,
        cancelBeginStage: false,
      });
      if (ctx.cancelBeginStage) return;
    }
    this.beginStage();
  }

  /**
   * Web-remake settings action (Tank.exe has no such path): leave co-op and continue the current run as
   * single player. Removes P2's tank plus its pending respawn/continue state, clears `twoPlayerMode` and
   * `players[1].joined`, and rewrites the pre-stage snapshot so Restart Stage also stays solo.
   * Vanilla mid-game drop-in join (P2 Fire / Join key, consuming 1 credit) still re-adds P2 afterwards,
   * exactly as in a 1P run. Never allowed while an online lockstep match is linked (it would desync).
   * @returns true if the run was switched to single player.
   */
  leaveCoopMode(): boolean {
    if (this.net || !this.hasActiveRun) return false;
    const p2 = this.players[1];
    if (!this.twoPlayerMode && !p2.joined) return false;
    this.twoPlayerMode = false;
    p2.joined = false;
    p2.lives = 0;
    p2.respawnTimerMs = 0;
    p2.continuePromptMs = 0;
    p2.savedMemory = null;
    this.tanks = this.tanks.filter((t) => !(t.isPlayer && t.playerNum === 2));
    // Treat a held P2 Fire/Join as already pressed, so the drop-in join needs a fresh press
    this.prevJoin[1] = true;
    const snapP2 = this.stageStartSnapshot?.players[1];
    if (snapP2) {
      snapP2.joined = false;
      snapP2.lives = 0;
      snapP2.respawnTimerMs = 0;
      snapP2.continuePromptMs = 0;
      snapP2.savedMemory = null;
    }
    this.playSfx('Select');
    return true;
  }

  showHiscore(): void {
    this.paused = false;
    this.clearEntities();
    this.setState('hiscore');
  }

  private clearEntities(): void {
    this.tanks = [];
    this.bullets = [];
    this.explosions = [];
    this.fires = [];
    this.mines = [];
    this.flyingTanks = [];
    this.cookies = [];
    this.fxSprites = [];
    this.floatingTexts = [];
    this.holdEnemyMs = 0;
    this.holdPlayerMs = 0;
  }

  beginStage(forceRandom = false): void {
    let stage: StageData | null = null;
    const isRandomStage =
      forceRandom ||
      this.battleMode === 'random' ||
      this.battleMode === 'roguelike' ||
      this.options.randomStages ||
      this.stages.length === 0;

    if (this.hooks.has('beforeStageGenerate')) {
      const genCtx = this.hooks.emit('beforeStageGenerate', {
        engine: this,
        stageIndex: this.stageIndex,
        stageNumber: this.stageNumber,
        difficulty: this.difficulty,
        isRandomStage,
        stage: null,
      });
      stage = genCtx.stage;
    }

    if (!stage) {
      if (isRandomStage) {
        stage = generateRandomStage(this.stageNumber, this.rng, this.difficulty);
      } else {
        // Advance past difficulty-excluded stages (0x4caa01..0x4caa61)
        // When hasSplashRecord is true (Official Stage.dat), Record 0 is Splash Stage (demo), so playable records are 1..N-1.
        const minRec = this.getFirstPlayableStageIndex();
        if (this.stageIndex < minRec) this.stageIndex = minRec;
        let attempts = this.stages.length;
        while (attempts > 0) {
          if (this.stageIndex >= this.stages.length) {
            this.stageIndex = minRec;
            if (this.difficulty < 5) this.difficulty++;
          }
          if (!isStageExcluded(this.stages[this.stageIndex], this.difficulty)) {
            break;
          }
          this.stageIndex++;
          attempts--;
        }
        this.stageIndex = this.stageIndex % this.stages.length;
        stage = this.stages[this.stageIndex];
        this.unlockedStages.add(this.stageIndex);
      }
    }

    // Capture pre-stage snapshot (state carried over from previous stage / run start)
    // so Restart Stage replays the exact same map and restores pre-stage player loadouts, lives, score & credits.
    this.stageStartSnapshot = {
      stage,
      isRandomStage,
      creditsLeft: this.creditsLeft,
      players: [
        clonePlayerProfile(this.players[0]),
        clonePlayerProfile(this.players[1]),
      ],
      modData: JSON.parse(JSON.stringify(this.modData)),
    };

    this.startLoadedStage(stage, isRandomStage);
  }

  /** Advance to the next stage (called automatically after stage_score, or manually by a Mod after deferring via beforeStageAdvance) */
  advanceToNextStage(): void {
    this.stageAdvanceDeferred = false;
    this.stageIndex++;
    this.stageNumber++;
    this.beginStage();
  }

  /** Restart the current stage without regenerating random maps, restoring players & map to pre-stage state */
  restartCurrentStage(): void {
    if (!this.stageStartSnapshot) {
      this.beginStage();
      return;
    }
    const snap = this.stageStartSnapshot;
    this.creditsLeft = snap.creditsLeft;
    this.players = [
      clonePlayerProfile(snap.players[0]),
      clonePlayerProfile(snap.players[1]),
    ];
    this.modData = JSON.parse(JSON.stringify(snap.modData));
    this.startLoadedStage(snap.stage, snap.isRandomStage);
  }

  private startLoadedStage(stage: StageData, isRandomStage: boolean): void {
    this.clearEntities();
    this.stageScore = null;
    this.stageOut = null;
    this.stageEndDelayMs = 0;

    this.currentStage = stage;
    this.map.loadStage(stage, this.rng);

    // Reset flag (starts with 20,000ms invulnerability, exact 0x49835f)
    this.flag = this.createFreshFlag();
    this.scoringEnabled = true;

    // Exact 0x4caba2 vs 0x4cafc5..0x4cafe1: Stage.dat scales by difficulty; Random uses raw counts & appearMax clamped to [4, 20]
    let counts: number[];
    let appearMax: number;
    if (isRandomStage) {
      counts = stage.enemyCounts.slice();
      appearMax = Math.max(4, Math.min(20, stage.enemyAppearMax));
    } else {
      const diffCfg = DIFFICULTIES[this.difficulty];
      const scaled = scaleStageEnemies(stage, diffCfg, this.rng);
      counts = scaled.counts;
      appearMax = scaled.appearMax;
    }
    this.enemyPool = [];
    for (let id = 0; id < 24; id++) {
      for (let c = 0; c < counts[id]; c++) {
        this.enemyPool.push(id);
      }
    }
    this.enemiesRemainingToSpawn = this.enemyPool.length;
    this.enemyAppearMax = appearMax;
    this.enemySpawnTimerMs = 4000; // Exact 0x4c99fc (0xfa0 = 4000ms initial enemy delay)

    // Reset per-stage player stats & spawn active players
    for (const p of this.players) {
      p.stageKills.fill(0);
      p.hits = 0;
      p.maxHits = 0;
      p.hitTimerMs = 0;
      p.combos = 0;
      p.maxCombos = 0;
      p.comboTimerMs = 0;
      p.respawnTimerMs = 0;
      p.continuePromptMs = 0;
      if (p.joined && p.lives > 0) {
        this.spawnPlayerTank(p);
      }
    }

    if (this.hooks.has('afterStageLoad')) {
      this.hooks.emit('afterStageLoad', { engine: this, stage, isRandomStage });
    }

    this.setState('stage_intro');
  }

  private spawnPlayerTank(p: PlayerProfile): void {
    const sx = p.playerNum === 1 ? P1_SPAWN_X : P2_SPAWN_X;
    const sy = p.playerNum === 1 ? P1_SPAWN_Y : P2_SPAWN_Y;
    const tank = createPlayerTank(p.playerNum, sx, sy, {
      speedLvl: p.speedLvl,
      powerLvl: p.powerLvl,
      armor: p.armor,
      specialWeapon: p.specialWeapon,
      specialAmmo: p.specialAmmo,
      auxItem: p.auxItem,
    });
    this.tanks.push(tank);
    if (this.hooks.has('onTankSpawn')) {
      this.hooks.emit('onTankSpawn', { engine: this, tank, isPlayer: true, playerProfile: p });
    }
  }

  private syncProfileFromTank(tank: TankEntity): void {
    if (!tank.isPlayer) return;
    const p = this.players[tank.playerNum - 1];
    p.speedLvl = tank.speedLvl;
    p.powerLvl = tank.powerLvl;
    p.armor = tank.armor;
    p.specialWeapon = tank.specialWeapon;
    p.specialAmmo = tank.specialAmmo;
    p.auxItem = tank.auxItem;
  }

  /** Advance simulation by real frame delta (ms) using exact 20ms fixed timestep */
  update(realDtMs: number, p1Input: PlayerInputState, p2Input: PlayerInputState): void {
    if (this.paused || this.simulationHeld) return;

    const clamped = Math.min(100, Math.max(0, realDtMs));
    const speedMult = GAME_SPEED_TABLE[Math.max(0, Math.min(4, this.options.gameSpeed))];
    const scaledDt = Math.trunc((clamped * speedMult) / 75);

    this.accMs += scaledDt;
    while (this.accMs >= FIXED_TICK_MS) {
      this.accMs -= FIXED_TICK_MS;
      this.stepFixedTick(FIXED_TICK_MS, p1Input, p2Input);
    }
  }

  /** Single 20ms deterministic simulation tick (callable directly by tests) */
  stepFixedTick(dt: number, p1Input: PlayerInputState, p2Input: PlayerInputState): void {
    this.tickCount++;
    this.stateTimerMs += dt;

    if (this.state === 'title') {
      // No idle attract cycling: High Scores and the Splash demo are opened from the Start Menu only
      return;
    }

    if (this.state === 'hiscore') {
      // Stays until the player returns to Title
      return;
    }

    if (this.state === 'splash') {
      // Live animated Splash Stage demo (0x4cbbfd): spawn 1 enemy every 3000ms, transition to Title when pool empty or after 30s
      this.map.animateTiles();
      this.flag.animPhase += dt;
      this.enemySpawnTimerMs -= dt;
      if (this.enemySpawnTimerMs <= 0) {
        this.enemySpawnTimerMs = 3000;
        const activeEnemies = this.tanks.filter((t) => !t.isPlayer && !t.dead).length;
        if (this.enemyPool.length === 0 || this.stateTimerMs >= 30000) {
          this.returnToTitle();
          return;
        }
        if (activeEnemies < this.enemyAppearMax) {
          const pt = ENEMY_SPAWN_POINTS[this.rng.random(3)];
          const archId = this.enemyPool.splice(this.rng.random(this.enemyPool.length), 1)[0];
          this.tanks.push(createEnemyTank(archId, pt.x, pt.y, DIFFICULTIES[2], this.rng));
        }
      }
      const runController = (this.tickCount & 1) === 0;
      for (const tank of this.tanks) {
        if (tank.dead) continue;
        if (tank.spawnAnimMs > 0) {
          tank.spawnAnimMs = Math.max(0, tank.spawnAnimMs - dt);
          continue;
        }
        if (tank.invulnMs > 0) tank.invulnMs = Math.max(0, tank.invulnMs - dt);
        if (runController) {
          tank.fireCooldownMs = Math.max(-180, tank.fireCooldownMs - 60);
          this.controlEnemyTank(tank);
        }
        this.moveTank(tank, dt);
      }
      this.updateBullets(dt);
      this.updateExplosions(dt);
      this.updateFires(dt);
      this.updateFxAndText(dt);
      this.tanks = this.tanks.filter((t) => !t.dead);
      this.bullets = this.bullets.filter((b) => !b.dead);
      this.explosions = this.explosions.filter((e) => !e.dead);
      this.fires = this.fires.filter((f) => !f.dead);
      this.fxSprites = this.fxSprites.filter((fx) => !fx.dead);
      return;
    }

    if (this.state === 'stage_intro') {
      const anyFire = p1Input.fireNormal || p1Input.fireSpecial || p2Input.fireNormal || p2Input.fireSpecial;
      if (this.stateTimerMs >= 2600 || (this.stateTimerMs >= 400 && anyFire)) {
        this.setState('playing');
      }
      return;
    }

    if (this.state === 'stage_score') {
      this.updateStageScore(dt, p1Input, p2Input);
      return;
    }

    if (this.state === 'game_over') {
      const anyFire = p1Input.fireNormal || p1Input.fireSpecial || p2Input.fireNormal || p2Input.fireSpecial;
      if (this.stateTimerMs >= 4500 || (this.stateTimerMs >= 1000 && anyFire)) {
        this.recordHighScores();
        this.setState('hiscore');
      }
      return;
    }

    if (this.state !== 'playing' && this.state !== 'stage_out') return;

    const inStageOut = this.state === 'stage_out';
    if (inStageOut && this.stageOut) {
      this.stageOut.timerMs += dt;
      if (this.stageOut.timerMs >= this.stageOut.durationMs) {
        const won = this.stageOut.won;
        this.stageOut = null;
        this.enterStageScore(won);
        return;
      }
      // After 3000ms the 4-quadrant curtain is closing (3000..3500ms) & holding (3500..4000ms); freeze gameplay entities
      if (this.stageOut.timerMs >= 3000) {
        return;
      }
    }

    if (this.hooks.has('beforeTick')) {
      this.hooks.emit('beforeTick', { engine: this, dt, p1Input, p2Input });
    }

    // 1. Freeze timers
    if (this.holdEnemyMs > 0) this.holdEnemyMs = Math.max(0, this.holdEnemyMs - dt);
    if (this.holdPlayerMs > 0) this.holdPlayerMs = Math.max(0, this.holdPlayerMs - dt);

    // 2. Tile animations & staggered BFS pathfield rebuild (exact 0x499dd0 & 0x4c7c0b: skipped during StageOut; includes spawning tanks)
    this.map.animateTiles();
    if (!inStageOut) {
      this.pathRebuildTick--;
      if (this.pathRebuildTick === 180 || this.pathRebuildTick === 120 || this.pathRebuildTick === 60 || this.pathRebuildTick <= 0) {
        const slowTanks: { tx: number; ty: number }[] = [];
        for (const t of this.tanks) {
          if (!t.dead && t.speed <= 100) {
            slowTanks.push({ tx: Math.round(t.x / TILE_SIZE), ty: Math.round(t.y / TILE_SIZE) });
          }
        }
        if (this.pathRebuildTick === 180) this.map.rebuildDistanceField(1, slowTanks);
        else if (this.pathRebuildTick === 120) this.map.rebuildDistanceField(0, slowTanks);
        else if (this.pathRebuildTick === 60) this.map.rebuildDistanceField(2, slowTanks);
        else {
          this.map.rebuildDistanceField(0, slowTanks);
          this.pathRebuildTick = 240;
        }
      }
    }

    // 3. Flag invulnerability & per-cell Flag Guard timers (exact 0x49464e)
    this.flag.animPhase += dt;
    this.updateFlagTimers(dt);

    // 4. Player join / continue / respawn & combo timers
    const inputs = [p1Input, p2Input];
    for (let i = 0; i < 2; i++) {
      const p = this.players[i];
      const inp = inputs[i];

      // Mid-game drop-in join / continue: exact 0x4ce344..0x4ce4a9 unified path (isContinue=true, AddFlag(true), preserves savedMemory)
      const anyFire = inp.fireNormal || inp.fireSpecial;
      const wantJoin = inp.join || ((!p.joined || p.lives <= 0) && anyFire);
      const joinEdge = wantJoin && !this.prevJoin[i];
      this.prevJoin[i] = wantJoin;
      if (joinEdge) {
        if (!p.joined && this.creditsLeft > 0) {
          this.creditsLeft--;
          p.joined = true;
          p.lives = 4; // Exact 0x4ce427: SetRest(player, 4)
          this.applyFreshSpawnLoadout(p, true);
          this.applySavedMemory(p);
          this.reviveAndGuardFlag(); // Exact 0x4ce494: AddFlag(true)
          this.spawnPlayerTank(p);
          this.playSfx('SignIn');
        } else if (p.joined && p.lives <= 0 && this.creditsLeft > 0) {
          this.creditsLeft--;
          p.lives = 4; // Exact 0x4ce427: SetRest(player, 4)
          p.score = 0;
          p.nextExtraLifeIdx = 0;
          this.applyFreshSpawnLoadout(p, true);
          this.applySavedMemory(p); // Exact 0x498f10: Memory of Sea persists across Continue!
          this.reviveAndGuardFlag(); // Exact 0x4ce494: AddFlag(true) on continue
          this.spawnPlayerTank(p);
          this.playSfx('SignIn');
        }
      }

      // Combo & hit timers (50Hz in TGeneral.Move 0x498dac; stopped during StageOut per 0x4c7c0b)
      if (!inStageOut) {
        if (p.comboTimerMs > 0) {
          p.comboTimerMs -= dt;
          if (p.comboTimerMs <= 0) {
            p.combos = 0;
          }
        }
        if (p.hitTimerMs > 0) {
          p.hitTimerMs -= dt;
          if (p.hitTimerMs <= 0) {
            // Exact 0x498e12: awards trunc(hits * (hits + 1) * 5 / 2) for ANY hits >= 1!
            if (p.hits >= 1) {
              const bonus = Math.trunc((p.hits * (p.hits + 1) * 5) / 2);
              this.addScore(p, bonus);
              const ptank = this.tanks.find((t) => t.isPlayer && t.playerNum === p.playerNum && !t.dead);
              if (ptank && p.hits >= 2 && this.scoringEnabled) {
                this.spawnFloatingText(`${p.hits} Hits\n+${bonus}`, ptank.x, ptank.y - 12, 'Text2', {
                  kind: 'hits',
                  hits: p.hits,
                  bonus,
                });
              }
            }
            p.hits = 0;
          }
        }
      }

      // Respawn timer (exact 0x498f10: restores saved Memory of Sea loadout if present)
      if (p.joined && p.lives > 0 && p.respawnTimerMs > 0) {
        p.respawnTimerMs -= dt;
        if (p.respawnTimerMs <= 0) {
          this.applyFreshSpawnLoadout(p, false);
          this.applySavedMemory(p);
          this.spawnPlayerTank(p);
        }
      }
    }

    // 5. Enemy wave spawner (0x4cbae4) — disabled during stage_out transition
    if (!inStageOut) {
      this.updateEnemySpawner(dt);
    }

    // 6. Tank controllers (25Hz: every 2nd tick, exact 0x4c7bb7) & tank movement (50Hz)
    // Exact 0x491d7c / 0x494950 / 0x494c38: spawnAnimMs (-33/25Hz) & fireCooldownMs (-60/25Hz) STILL tick during Hold,
    // and DoMove (0x492244) is NOT skipped by Hold (only input/AI control is skipped!).
    const runController = (this.tickCount & 1) === 0;
    for (const tank of this.tanks) {
      if (tank.dead) continue;
      if (tank.spawnAnimMs > 0) {
        if (runController) {
          tank.spawnAnimMs = Math.max(0, tank.spawnAnimMs - 33);
        }
        continue;
      }
      if (tank.invulnMs > 0) tank.invulnMs = Math.max(0, tank.invulnMs - dt);
      if (tank.fireDmgCooldownMs > 0) tank.fireDmgCooldownMs = Math.max(0, tank.fireDmgCooldownMs - dt);
      if (tank.exploseDmgCooldownMs > 0) tank.exploseDmgCooldownMs = Math.max(0, tank.exploseDmgCooldownMs - dt);
      if (tank.hitFlashMs > 0) tank.hitFlashMs = Math.max(0, tank.hitFlashMs - dt);

      if (runController) {
        tank.fireCooldownMs = Math.max(-180, tank.fireCooldownMs - 60);
      }

      if (tank.isPlayer) {
        if (this.holdPlayerMs <= 0 && runController) {
          const inp = inputs[tank.playerNum - 1];
          this.controlPlayerTank(tank, inp);
        }
        this.moveTank(tank, dt);
        this.syncProfileFromTank(tank);
      } else {
        if (this.holdEnemyMs <= 0 && runController) {
          this.controlEnemyTank(tank);
        }
        this.moveTank(tank, dt);
      }
    }

    // 7. Update Bullets, Explosions, Fires, Mines, FlyingTanks, Cookies, FX, Text
    this.updateBullets(dt);
    this.updateExplosions(dt);
    this.updateFires(dt);
    this.updateMines(dt);
    this.updateFlyingTanks(dt);
    this.updateCookies(dt);
    this.updateFxAndText(dt);

    // 8. Prune dead entities
    this.tanks = this.tanks.filter((t) => !t.dead);
    this.bullets = this.bullets.filter((b) => !b.dead);
    this.explosions = this.explosions.filter((e) => !e.dead);
    this.fires = this.fires.filter((f) => !f.dead);
    this.mines = this.mines.filter((m) => !m.dead);
    this.flyingTanks = this.flyingTanks.filter((ft) => !ft.dead);
    this.cookies = this.cookies.filter((c) => !c.dead);
    this.fxSprites = this.fxSprites.filter((fx) => !fx.dead);
    this.floatingTexts = this.floatingTexts.filter((ft) => !ft.dead);

    if (this.hooks.has('afterTick')) {
      this.hooks.emit('afterTick', { engine: this, dt, p1Input, p2Input });
    }

    // 9. Check stage win / lose conditions (0x4cbb00..0x4cbbb7) — only while in 'playing'
    if (!inStageOut) {
      this.checkStageOutcome(dt);
    }
  }

  /** Exact Tank.exe player control from 0x494a24..0x494ab5 & 0x49180c (25Hz command & fire rate) */
  private controlPlayerTank(tank: TankEntity, inp: PlayerInputState): void {
    tank.onIce = checkTankOnIce(tank, this.map, this.hooks.has('checkTankAux') ? this.auxChecker : undefined);
    let desiredDir: Direction | null = null;
    if (inp.up) desiredDir = Direction.Up;
    else if (inp.down) desiredDir = Direction.Down;
    else if (inp.left) desiredDir = Direction.Left;
    else if (inp.right) desiredDir = Direction.Right;

    if (desiredDir !== null) {
      if (desiredDir !== tank.dir) {
        this.applyTurnCommand(tank, desiredDir);
      } else {
        tank.moving = true;
        this.accelerateTank25Hz(tank);
      }
    } else {
      tank.moving = false;
      this.decelerateTank25Hz(tank);
    }

    // Exact dual-button attack priority from 0x494a89..0x494ab5 (polled at 25Hz inside TPlayerTank.Control):
    // Button 2 (fireSpecial: I / Num5) -> Command 6 (fires specialWeapon if ammo>0, else Normal)
    // Button 1 (fireNormal:  U / Num4) -> Command 5 (ALWAYS fires Normal)
    if (tank.fireCooldownMs <= 0) {
      if (inp.fireSpecial) {
        const w = tank.specialAmmo > 0 ? tank.specialWeapon : WeaponType.Normal;
        this.tryFireWeapon(tank, w);
      } else if (inp.fireNormal) {
        this.tryFireWeapon(tank, WeaponType.Normal);
      }
    }
  }

  private getEffectiveMovementStats(tank: TankEntity): { maxSpeed: number; accel: number } {
    const maxSpeed = getTankMaxSpeed(tank.isPlayer, tank.speedLvl, tank.slowed);
    const accel = getTankAccel(tank.isPlayer, tank.speedLvl);
    if (!this.hooks.has('computeTankMovementStats')) {
      return { maxSpeed, accel };
    }
    const ctx = this.hooks.emit('computeTankMovementStats', {
      engine: this,
      tank,
      maxSpeed,
      accel,
    });
    return {
      maxSpeed: Math.max(0, Math.trunc(ctx.maxSpeed)),
      accel: Math.max(1, Math.trunc(ctx.accel)),
    };
  }

  private accelerateTank25Hz(tank: TankEntity): void {
    const stats = this.getEffectiveMovementStats(tank);
    const maxSpd = stats.maxSpeed;
    let accel = stats.accel;
    if (tank.onIce) accel = Math.max(1, Math.trunc(accel / 8));
    if (tank.speed < maxSpd) {
      tank.speed = Math.min(maxSpd, tank.speed + accel);
    } else if (tank.speed > maxSpd) {
      // Exact 0x4918d6..0x4918e9: clamp immediately to maxSpd in 1 tick
      tank.speed = maxSpd;
    }
  }

  private decelerateTank25Hz(tank: TankEntity): void {
    let accel = this.getEffectiveMovementStats(tank).accel;
    if (tank.onIce) accel = Math.max(1, Math.trunc(accel / 8));
    tank.speed = Math.max(0, tank.speed - accel * 2);
  }

  /** Exact turning deceleration & ice drift from 0x491848..0x4918e4 (25Hz) */
  private applyTurnCommand(tank: TankEntity, desiredDir: Direction): void {
    const accel = this.getEffectiveMovementStats(tank).accel;
    const decel = tank.onIce ? Math.max(1, Math.trunc((accel * 2) / 8)) : accel * 2;
    tank.speed -= decel;
    if (tank.speed <= 200) {
      const prevSpeed = tank.speed;
      this.turnTank(tank, desiredDir);
      tank.speed = Math.max(0, 200 - prevSpeed);
      tank.moving = true;
    } else {
      // Still sliding in current direction on ice before turning
      tank.moving = false;
    }
  }

  private turnTank(tank: TankEntity, newDir: Direction): void {
    const wasHoriz = tank.dir === Direction.Left || tank.dir === Direction.Right;
    const nowHoriz = newDir === Direction.Left || newDir === Direction.Right;
    if (wasHoriz !== nowHoriz) {
      // Exact perpendicular axis alignment snap to 16px grid (0x491878)
      if (nowHoriz) {
        tank.y = Math.round(tank.y / TILE_SIZE) * TILE_SIZE;
      } else {
        tank.x = Math.round(tank.x / TILE_SIZE) * TILE_SIZE;
      }
    }
    tank.dir = newDir;
  }

  /** Exact Flag bounds from TFlagSprite.GetBoundsRect (0x49471c..0x494796): 44x44 invulnerable, 26x26 vulnerable */
  private getFlagHitbox(): Rect {
    if (this.flag.invulnMs > 0) {
      return { x: this.flag.x - 6, y: this.flag.y - 6, w: 44, h: 44 };
    }
    return { x: this.flag.x + 3, y: this.flag.y + 3, w: 26, h: 26 };
  }

  /** Public helper for custom Boss/Elite AI to issue movement/turn/stop commands at 25Hz */
  commandTank(tank: TankEntity, desiredDir: Direction | 4): void {
    if (desiredDir === 4) {
      tank.moving = false;
      this.decelerateTank25Hz(tank);
    } else if (desiredDir !== tank.dir) {
      this.applyTurnCommand(tank, desiredDir);
    } else {
      tank.moving = true;
      this.accelerateTank25Hz(tank);
    }
  }

  /** 50Hz position integration only (acceleration/deceleration runs at 25Hz in TTankSprite.Command 0x49180c) */
  private moveTank(tank: TankEntity, dt: number): void {
    const auxFn = this.hooks.has('checkTankAux') ? this.auxChecker : undefined;
    tank.onIce = checkTankOnIce(tank, this.map, auxFn);
    if (tank.speed <= 0) return;

    // Exact 0x492459..0x49248e: unconditionally snap perpendicular axis to 16px grid on every move tick
    const isHoriz = tank.dir === Direction.Left || tank.dir === Direction.Right;
    if (isHoriz) {
      tank.y = Math.round(tank.y / TILE_SIZE) * TILE_SIZE;
    } else {
      tank.x = Math.round(tank.x / TILE_SIZE) * TILE_SIZE;
    }

    const dist = (tank.speed * dt) / 10000;
    const nx = tank.x + DIR_DX[tank.dir] * dist;
    const ny = tank.y + DIR_DY[tank.dir] * dist;
    const flagRect = this.getFlagHitbox();

    // Exact TEnemyTank.DoCollision (0x494ba8): enemy colliding with an invulnerable Flag (using GetBoundsRect) is instantly destroyed!
    if (!tank.isPlayer && this.flag.alive && this.flag.invulnMs > 0) {
      const curBox = getTankHitbox(tank);
      const nextBox: Rect = { x: curBox.x + (nx - tank.x), y: curBox.y + (ny - tank.y), w: curBox.w, h: curBox.h };
      if (rectsOverlap(curBox, flagRect) || rectsOverlap(nextBox, flagRect)) {
        this.killTankDirectly(tank);
        return;
      }
    }

    if (canTankOccupy(tank, nx, ny, this.map, this.tanks, this.flag.alive, flagRect, this.flag.x, this.flag.y, auxFn)) {
      tank.x = nx;
      tank.y = ny;
      tank.trackPhase += dist;
    } else {
      // Exact TTankSprite.DoMove (0x492586): blocked movement zeros speed; enemy AI immediately re-steers on next 25Hz tick
      tank.speed = 0;
    }
  }

  /** Exact Enemy AI from TEnemyTank.Control (0x494c38..0x495080, 25Hz) */
  private controlEnemyTank(tank: TankEntity): void {
    const auxFn = this.hooks.has('checkTankAux') ? this.auxChecker : undefined;
    tank.onIce = checkTankOnIce(tank, this.map, auxFn);

    if (this.hooks.has('beforeEnemyAiControl')) {
      const aiCtx = this.hooks.emit('beforeEnemyAiControl', {
        engine: this,
        tank,
        cancel: false,
      });
      if (aiCtx.cancel) return;
    }

    let diffCfg = DIFFICULTIES[this.difficulty];
    if (this.hooks.has('computeEnemyAiParams')) {
      const aiParams = this.hooks.emit('computeEnemyAiParams', {
        engine: this,
        tank,
        aiDecisionPeriod: diffCfg.aiDecisionPeriod,
        fireDelayBonus: diffCfg.fireDelayBonus,
      });
      diffCfg = { ...diffCfg, aiDecisionPeriod: Math.max(4, aiParams.aiDecisionPeriod), fireDelayBonus: aiParams.fireDelayBonus };
    }

    // 0x494d22..0x494d54: Red (odd spriteCol) uses aiDecisionPeriod; non-red uses trunc(period * 3 / 2)
    const period = tank.isRed
      ? diffCfg.aiDecisionPeriod
      : Math.trunc((diffCfg.aiDecisionPeriod * 3) / 2);

    // 0x494d54..0x494d7c: Round(x / 16), Round(y / 16), inc(aiTickCounter)
    const tx = Math.round(tank.x / TILE_SIZE);
    const ty = Math.round(tank.y / TILE_SIZE);
    tank.aiTickCounter++;

    // 0x494d7c..0x494fa5: Movement direction selection (Flag-seeking vs Random wander)
    let runWander = true;
    if (tank.aiSeekFlag && tank.hitFlashMs <= 0) {
      let readyToSteer: boolean;
      if (tank.speed === 0) {
        readyToSteer = true;
      } else {
        switch (tank.dir) {
          case Direction.Up:
            readyToSteer = ty * TILE_SIZE <= tank.y;
            break;
          case Direction.Right:
            readyToSteer = tx * TILE_SIZE >= tank.x;
            break;
          case Direction.Down:
            readyToSteer = ty * TILE_SIZE >= tank.y;
            break;
          case Direction.Left:
            readyToSteer = tx * TILE_SIZE <= tank.x;
            break;
        }
      }

      if (!readyToSteer) {
        // Still crossing previous tile: keep current aiMoveDir without wandering (je 0x494fa5)
        runWander = false;
      } else {
        const mode: 0 | 1 | 2 =
          this.hasTankAux(tank, AuxItem.AmphiTank) ? 1 : this.hasTankAux(tank, AuxItem.AntiSkid) ? 2 : 0;
        const curDist = this.map.get2x2Distance(mode, tx, ty);
        if (curDist < 400000) {
          // 0x494e59..0x494eb8: pick neighbor with strictly smaller 2x2 distance, or tie-break with Random(3) === 0
          let bestDir: Direction | 4 = 4; // Stop if already at local minimum
          let bestDist = curDist;
          for (let d = 0; d < 4; d++) {
            const nd = this.map.get2x2Distance(mode, tx + DIR_DX[d], ty + DIR_DY[d]);
            if (nd < bestDist) {
              bestDist = nd;
              bestDir = d as Direction;
            } else if (nd === bestDist && this.rng.random(3) === 0) {
              bestDir = d as Direction;
            }
          }
          tank.aiMoveDir = bestDir;
          runWander = false;
        }
        // Else curDist >= 400000 (unreachable): fall through to random wander (jge 0x494ebd)
      }
    }

    if (runWander) {
      // 0x494ebd..0x494f15: allowed direction bitmask (bits 0..3 = Up/Right/Down/Left, bit 4 = Stop)
      let mask = 0x1f;
      if (tx <= 1) mask &= ~0x08;       // disallow Left at left border
      else if (tx >= 39) mask &= ~0x02; // disallow Right at right border
      if (ty <= 1) mask &= ~0x01;       // disallow Up at top border
      else if (ty >= 29) mask &= ~0x04; // disallow Down at bottom border

      // 0x494f15..0x494fa5: hold heading while hit-flashing; otherwise repick if stopped, blocked by border, or periodic roll hits
      if (tank.hitFlashMs <= 0) {
        const dirAllowed = (mask & (1 << tank.dir)) !== 0;
        const shouldRepick =
          tank.speed === 0 ||
          !dirAllowed ||
          this.rng.random(period) === (tank.aiTickCounter % period);

        if (shouldRepick) {
          let chosen: Direction | 4 = 4;
          for (let tries = 0; tries < 64; tries++) {
            const b = this.rng.random(5) as Direction | 4;
            if ((mask & (1 << b)) === 0) continue;
            if (b !== 4) {
              const rev = (tank.aiMoveDir + 2) & 3;
              if (b !== rev || b === Direction.Down) {
                chosen = b;
                break;
              }
            } else if (tank.aiMoveDir !== 4) {
              chosen = 4;
              break;
            }
          }
          tank.aiMoveDir = chosen;
        }
      }
    }

    // 0x494fa5..0x494fb2: Command(aiMoveDir) — supports 0..3 (Move/Turn) and 4 (Stop/Decelerate)
    if (tank.aiMoveDir === 4) {
      tank.moving = false;
      this.decelerateTank25Hz(tank);
    } else if (tank.aiMoveDir !== tank.dir) {
      this.applyTurnCommand(tank, tank.aiMoveDir);
    } else {
      tank.moving = true;
      this.accelerateTank25Hz(tank);
    }

    // 0x494fb2..0x49507a: Exact Normal vs Special attack cadence & escalating burst state machine
    let firePeriod = period;
    if (tank.hitFlashMs > 0) {
      firePeriod = Math.max(1, Math.trunc(firePeriod / 2));
    }

    if (this.rng.random(firePeriod) === (tank.aiTickCounter % firePeriod)) {
      // 0x494fe0..0x494ff5: Command(5) (Normal cannon) & reset special-fire period to firePeriod * 3
      this.issueEnemyFireCommand(tank, 5);
      tank.aiSpecialFirePeriod = firePeriod * 3;
    } else {
      // 0x494ffa..0x49507a: Special attack roll using aiSpecialFirePeriod ([+0x130])
      const specPeriod = Math.max(1, tank.aiSpecialFirePeriod);
      if (this.rng.random(specPeriod) === (tank.aiTickCounter % specPeriod)) {
        // 0x495016..0x495041: Mine enemies fire Normal 4/5 of the time on special trigger, Mine only 1/5
        if (tank.specialWeapon === WeaponType.Mine && this.rng.random(5) !== 0) {
          this.issueEnemyFireCommand(tank, 5);
        } else {
          this.issueEnemyFireCommand(tank, 6);
        }

        // 0x495041..0x49507a: State transition of aiSpecialFirePeriod
        // < 2              -> burst finished; return to calm period (firePeriod * 3)
        // < firePeriod * 3 -> mid-burst (or initial 120 < 3*period); accelerate by decrementing 1
        // >= firePeriod * 3 -> calm -> enter burst starting at fireDelayBonus + 6 (4..9 across Diff 0..5)
        if (tank.aiSpecialFirePeriod < 2) {
          tank.aiSpecialFirePeriod = firePeriod * 3;
        } else if (tank.aiSpecialFirePeriod < firePeriod * 3) {
          tank.aiSpecialFirePeriod--;
        } else {
          tank.aiSpecialFirePeriod = diffCfg.fireDelayBonus + 6;
        }
      }
    }
  }

  /** Exact TTankSprite.Command (0x491946..0x49197a) for Command 5 (Normal) and Command 6 (Special) */
  private issueEnemyFireCommand(tank: TankEntity, cmd: 5 | 6): void {
    if (tank.activeSlots >= getTankMaxSlots(tank) || tank.fireCooldownMs > 0) {
      return;
    }
    if (cmd === 5 || tank.specialAmmo <= 0) {
      this.tryFireWeapon(tank, WeaponType.Normal);
    } else {
      this.tryFireWeapon(tank, tank.specialWeapon);
    }
  }

  tryFireWeapon(tank: TankEntity, requestedWeapon?: WeaponType): boolean {
    let w = requestedWeapon ?? WeaponType.Normal;
    if (w !== WeaponType.Normal && tank.specialAmmo <= 0) {
      w = WeaponType.Normal;
    }

    const spec = WEAPONS[w];

    // Exact Mine laying (weapon === 5) from 0x4931ec..0x4933b4:
    // Searches 12 Chebyshev-distance-2 offsets starting behind the tank; avoids walls/water/mines/nearby tanks; clamps speed <= 200
    if (w === WeaponType.Mine) {
      const baseTx = Math.round(tank.x / TILE_SIZE);
      const baseTy = Math.round(tank.y / TILE_SIZE);
      let placedTx = -1;
      let placedTy = -1;

      for (let i = 0; i < 12; i++) {
        const idx = ((tank.dir * 3 + MINE_SEARCH_ORDER[i]) % 12 + 12) % 12;
        const [ox, oy] = MINE_PLACE_OFFSETS[idx];
        const tx = baseTx - ox;
        const ty = baseTy - oy;
        if (tx <= 0 || tx >= MAP_COLS - 2 || ty <= 0 || ty >= MAP_ROWS - 2) continue;

        // Exact 0x493256..0x49329e: check 2x2 footprint for walls, and water unless AmphiTank (aux === 1)
        let terrainOk = true;
        for (let dy = 0; dy <= 1 && terrainOk; dy++) {
          for (let dx = 0; dx <= 1 && terrainOk; dx++) {
            if (isSolidWall(this.map.get1(tx + dx, ty + dy))) terrainOk = false;
            if (!this.hasTankAux(tank, AuxItem.AmphiTank) && isWater(this.map.get0(tx + dx, ty + dy))) terrainOk = false;
          }
        }
        if (!terrainOk) continue;

        if (this.mines.some((m) => !m.dead && m.tileX === tx && m.tileY === ty)) continue;

        // Check no active tank center inside 48x48 box around centered 2x2 block (0x4932a0..0x493320)
        const boxX = tx * TILE_SIZE - 8;
        const boxY = ty * TILE_SIZE - 8;
        let blockedByTank = false;
        for (const other of this.tanks) {
          if (other.dead || other.spawnAnimMs > 0) continue;
          const ocx = Math.trunc(other.x) + 16;
          const ocy = Math.trunc(other.y) + 16;
          if (ocx >= boxX && ocx < boxX + 48 && ocy >= boxY && ocy < boxY + 48) {
            blockedByTank = true;
            break;
          }
        }
        if (blockedByTank) continue;

        placedTx = tx;
        placedTy = ty;
        break;
      }

      if (placedTx < 0) return false;

      if (tank.speed > 200) tank.speed = 200; // Exact 0x493348
      this.mines.push({
        id: allocId(),
        tileX: placedTx,
        tileY: placedTy,
        x: placedTx * TILE_SIZE + 8, // Exact 0x493380..0x4933b3: centered in 2x2 tile block
        y: placedTy * TILE_SIZE + 8,
        team: tank.team,
        ownerId: tank.id,
        level: tank.powerLvl,
        life: spec.baseLife,
        armMs: 250, // Exact 0x49a3f4: Round(AnimPos)==3 at 0.01/ms (250ms)
        alpha: tank.isPlayer ? 1 : 0.85,
        animPhase: 0,
        dead: false,
      });
      tank.specialAmmo = Math.max(0, tank.specialAmmo - 1);
      tank.fireCooldownMs += spec.cooldownBase * (6 - tank.speedLvl); // Exact 0x49355f (+=, no clamp)
      this.playSfx(spec.sfxName);
      return true;
    }

    // Slot check (0x491946): activeSlots < maxSlots
    let maxSlots = getTankMaxSlots(tank);
    let slotCost = spec.slotCost;
    let cooldownDelta = spec.cooldownBase * (6 - tank.speedLvl);
    let life = spec.baseLife;
    if (w === WeaponType.Armor) {
      life += tank.powerLvl * 2;
    } else if (w === WeaponType.Explose && tank.powerLvl >= 2) {
      life += 1;
    }
    let bulletSpeed = spec.initSpeed;
    let bulletAccel = spec.accelPerSec;
    let bulletMaxSpeed = spec.maxSpeed;
    let bulletLifetimeMs = spec.lifetimeMs;
    let consumeAmmo = w !== WeaponType.Normal;

    if (this.hooks.has('computeFireStats')) {
      const fireCtx = this.hooks.emit('computeFireStats', {
        engine: this,
        tank,
        weapon: w,
        maxSlots,
        slotCost,
        cooldownDelta,
        bulletLife: life,
        bulletSpeed,
        bulletAccel,
        bulletMaxSpeed,
        bulletLifetimeMs,
        consumeAmmo,
        cancel: false,
      });
      if (fireCtx.cancel) return false;
      maxSlots = fireCtx.maxSlots;
      slotCost = fireCtx.slotCost;
      cooldownDelta = fireCtx.cooldownDelta;
      life = fireCtx.bulletLife;
      bulletSpeed = fireCtx.bulletSpeed;
      bulletAccel = fireCtx.bulletAccel;
      bulletMaxSpeed = fireCtx.bulletMaxSpeed;
      bulletLifetimeMs = fireCtx.bulletLifetimeMs;
      consumeAmmo = fireCtx.consumeAmmo;
    }

    if (tank.activeSlots >= maxSlots) {
      return false;
    }

    // Exact shotCounter, staggered muzzle offset & Rapid LV2/LV3 angular spread from 0x4933b9..0x493548
    tank.shotCounter = (tank.shotCounter + 1) & 7;
    let perpOffset = 0;
    let perpSpread = 0;
    if (w === WeaponType.Rapid) {
      if (tank.powerLvl === 1) {
        perpOffset = (tank.shotCounter & 1) * 8 - 4;
      } else if (tank.powerLvl === 2) {
        perpSpread = SHOT_OFFSET_LV2[tank.shotCounter];
        perpOffset = perpSpread * 8;
      } else if (tank.powerLvl >= 3) {
        // Every 3rd shot is FREE ammo at Rapid LV3 (0x493475..0x493481)
        if (tank.shotCounter % 3 === 0) tank.specialAmmo++;
        perpSpread = SHOT_OFFSET_LV3[tank.shotCounter];
        perpOffset = perpSpread * 4;
      }
    } else if (w === WeaponType.Normal) {
      if (tank.powerLvl === 2) {
        perpOffset = (tank.shotCounter & 1) * 8 - 4;
      } else if (tank.powerLvl >= 3) {
        perpOffset = SHOT_OFFSET_LV2[tank.shotCounter] * 8;
      }
    }

    // Exact muzzle position (0x4934e3..0x493545)
    const dx = DIR_DX[tank.dir];
    const dy = DIR_DY[tank.dir];
    const bx = tank.x + (dx + 1) * 8 + dy * perpOffset;
    const by = tank.y + (dy + 1) * 8 + dx * perpOffset;

    const bullet: BulletEntity = {
      id: allocId(),
      weapon: w,
      dir: tank.dir,
      team: tank.team,
      ownerId: tank.id,
      powerLvl: tank.powerLvl,
      life,
      speed: bulletSpeed,
      accel: bulletAccel,
      maxSpeed: bulletMaxSpeed,
      lifetimeMs: bulletLifetimeMs,
      exploseDmgCooldownMs: 0,
      slotCost,
      x: bx,
      y: by,
      perpSpread,
      animFrame: 0,
      dead: false,
    };
    this.bullets.push(bullet);

    tank.activeSlots += slotCost;
    if (consumeAmmo) {
      tank.specialAmmo = Math.max(0, tank.specialAmmo - 1);
    }

    // Exact 0x49355f: adds cooldownBase * (6 - speedLvl), decremented by 60 per 25Hz control tick
    tank.fireCooldownMs += cooldownDelta;

    // Exact 0x49358d: Normal cannon SFX plays ONLY for Player tanks; Special weapons play for all tanks!
    if (w !== WeaponType.Normal || tank.isPlayer) {
      this.playSfx(spec.sfxName);
    }

    if (this.hooks.has('afterBulletSpawn')) {
      this.hooks.emit('afterBulletSpawn', { engine: this, tank, bullet, weapon: w });
    }
    return true;
  }

  /** Public helper for Mods (multi-shot, Boss barrages, shield counter-fire) to spawn bullets */
  spawnBullet(params: {
    weapon: WeaponType;
    dir: Direction;
    team: number;
    ownerId: number;
    x: number;
    y: number;
    powerLvl?: number;
    life?: number;
    speed?: number;
    accel?: number;
    maxSpeed?: number;
    lifetimeMs?: number;
    perpSpread?: number;
    slotCost?: number;
    guard?: number;
    noIntercept?: boolean;
  }): BulletEntity {
    const spec = WEAPONS[params.weapon];
    const b: BulletEntity = {
      id: allocId(),
      weapon: params.weapon,
      dir: params.dir,
      team: params.team,
      ownerId: params.ownerId,
      powerLvl: params.powerLvl ?? 0,
      life: params.life ?? spec.baseLife,
      speed: params.speed ?? spec.initSpeed,
      accel: params.accel ?? spec.accelPerSec,
      maxSpeed: params.maxSpeed ?? spec.maxSpeed,
      lifetimeMs: params.lifetimeMs ?? spec.lifetimeMs,
      exploseDmgCooldownMs: 0,
      slotCost: params.slotCost ?? 0,
      x: params.x,
      y: params.y,
      perpSpread: params.perpSpread ?? 0,
      animFrame: 0,
      dead: false,
    };
    if (params.guard) b.guard = params.guard;
    if (params.noIntercept) b.noIntercept = true;
    this.bullets.push(b);
    return b;
  }

  private releaseBulletSlot(b: BulletEntity): void {
    const owner =
      this.tanks.find((t) => t.id === b.ownerId) ??
      this.flyingTanks.find((ft) => !ft.dead && ft.tank.id === b.ownerId)?.tank;
    if (owner) {
      owner.activeSlots = Math.max(0, owner.activeSlots - b.slotCost);
    }
  }

  /** Kills a bullet (releasing its owner's slot) and fires onBulletKill; also used by mods */
  killBullet(b: BulletEntity, spawnImpactFx: boolean): void {
    if (b.dead) return;
    b.dead = true;
    this.releaseBulletSlot(b);

    if (this.hooks.has('onBulletKill')) {
      this.hooks.emit('onBulletKill', { engine: this, bullet: b, spawnImpactFx });
    }

    const cx = b.x + 8;
    const cy = b.y + 8;

    if (b.weapon === WeaponType.Explose) {
      this.spawnExplosion(cx, cy, b.team, b.ownerId, b.powerLvl);
      this.playSfx(this.rng.random(2) === 0 ? 'ExploseShort1' : 'ExploseShort2');
      return;
    }

    if (b.weapon === WeaponType.Fire) {
      // Exact 0x493b44..0x493d4c: origin = Trunc(b.x/16), Trunc(b.y/16); 12-tile 4x4 diamond, inner 2x2 has 50ms warmup
      const tx = Math.trunc(b.x / TILE_SIZE);
      const ty = Math.trunc(b.y / TILE_SIZE);
      for (let dy = -1; dy <= 2; dy++) {
        for (let dx = -1; dx <= 2; dx++) {
          if ((dx === -1 || dx === 2) && (dy === -1 || dy === 2)) continue;
          const inner = (dx === 0 || dx === 1) && (dy === 0 || dy === 1);
          this.spawnFire(tx + dx, ty + dy, b.team, b.ownerId, b.powerLvl, undefined, inner ? 50 : 100);
        }
      }
    }

    if (spawnImpactFx) {
      const fxName = WEAPONS[b.weapon].deathAnimSprite as FxSpriteEntity['spriteName'] | null;
      if (fxName) {
        this.spawnFx(fxName, cx, cy);
      }
    }
  }

  private updateBullets(dt: number): void {
    const flagRect = this.getFlagHitbox();

    for (const b of this.bullets) {
      if (b.dead) continue;

      // 1. Move using current speed BEFORE accelerating (exact TArmsSprite.DoMove 0x493d6c..0x493e11)
      const movePx = (b.speed * dt) / 30000;
      const dx = DIR_DX[b.dir];
      const dy = DIR_DY[b.dir];
      const spreadPx = b.perpSpread !== 0 ? (movePx * b.perpSpread) / 35 : 0;
      b.x += dx * movePx + dy * spreadPx;
      b.y += dy * movePx + dx * spreadPx;
      b.animFrame = (b.animFrame + 1) & 7;

      // 2. Entity collisions FIRST (exact 0x493e14 Collision() BEFORE 0x493e19 HitMap!)
      // Exact 0x494004..0x49403b: bullet bounds are (x+1, y+1, 14, 14)
      const bRect: Rect = { x: b.x + 1, y: b.y + 1, w: 14, h: 14 };

      // 2a. Check Flag hit (exact 0x4951f0: deducts min(flagLife=1, b.life) so AP/Explose LV2+ pierces invuln Flag!)
      // Friendly projectiles (team > 0) skip Flag unless friendlyFlagDamage is enabled.
      if (this.flag.alive && rectsOverlap(bRect, flagRect) && (b.team <= 0 || this.options.friendlyFlagDamage)) {
        const dmg = Math.min(1, b.life);
        if (this.flag.invulnMs <= 0) {
          this.destroyFlag();
        }
        b.life -= dmg;
        if (b.life <= 0) {
          this.killBullet(b, true);
          continue;
        }
      }

      // 2b. Check Bullet vs Bullet (exact 0x493968..0x49398e: HitWall only if a bullet survives)
      for (const other of this.bullets) {
        if (other.id <= b.id || other.dead || other.team === b.team) continue;
        // Player bullets don't cancel each other unless friendlyFire
        if (b.team > 0 && other.team > 0 && !this.options.friendlyFire) continue;
        if (b.noIntercept || other.noIntercept) continue;
        const oRect: Rect = { x: other.x + 1, y: other.y + 1, w: 14, h: 14 };
        if (rectsOverlap(bRect, oRect)) {
          // Mod guard: a guarded shell spends one guard and survives; an unguarded opponent is destroyed
          if (b.guard || other.guard) {
            const bGuarded = (b.guard ?? 0) > 0;
            const oGuarded = (other.guard ?? 0) > 0;
            if (bGuarded) b.guard = (b.guard ?? 0) - 1;
            if (oGuarded) other.guard = (other.guard ?? 0) - 1;
            this.playSfx('HitWall');
            if (!bGuarded) this.killBullet(b, true);
            if (!oGuarded) this.killBullet(other, true);
            break;
          }
          const minLife = Math.min(b.life, other.life);
          b.life -= minLife;
          other.life -= minLife;
          if (b.life > 0 || other.life > 0) {
            this.playSfx('HitWall');
          }
          if (b.life <= 0) this.killBullet(b, true);
          if (other.life <= 0) this.killBullet(other, true);
          break;
        }
      }
      if (b.dead) continue;

      // 2c. Check Bullet vs Tanks (including Shield of Moon!)
      // Exact 0x4938de..0x4938fc: Shield of Moon tests against bullet's 16x16 rect (Trunc(b.x), Trunc(b.y))
      const shieldBulletRect: Rect = { x: Math.trunc(b.x), y: Math.trunc(b.y), w: 16, h: 16 };
      for (const tank of this.tanks) {
        if (tank.dead || tank.spawnAnimMs > 0 || tank.id === b.ownerId) continue;
        if (tank.team === b.team) continue;
        if (tank.team > 0 && b.team > 0 && !this.options.friendlyFire) continue;

        // Shield of Moon frontal check first (exact 0x4938cc..0x4939ea: inactive while invuln, ALWAYS plays HitTank2,
        // and falls through to enemy counter-turn / Red counter-burst!)
        const auxFn = this.hooks.has('checkTankAux') ? this.auxChecker : undefined;
        const shieldRect = getShieldRect(tank, auxFn);
        if (shieldRect && rectsOverlap(shieldBulletRect, shieldRect)) {
          if (this.hooks.has('onBulletBlocked')) {
            this.hooks.emit('onBulletBlocked', { engine: this, bullet: b, tank });
          }
          if (b.weapon === WeaponType.Armor && b.life >= 6) {
            tank.auxItem = AuxItem.None;
            tank.invulnMs = Math.max(tank.invulnMs, 1500);
          }
          this.playSfx('HitTank2');
          if (!tank.isPlayer && !tank.dead && tank.armor > 0) {
            if (this.hasTankAux(tank, AuxItem.ShieldOfMoon) || this.rng.random(2) === 0) {
              tank.aiMoveDir = ((b.dir + 2) & 3) as Direction;
              if (tank.isRed) {
                tank.aiSpecialFirePeriod = 6;
              }
            }
          }
          this.killBullet(b, true);
          break;
        }

        const tRect = getTankHitbox(tank);
        if (rectsOverlap(bRect, tRect)) {
          // Exact 0x4951f0: 1:1 damage & bullet life consumption = min(target.armor, bullet.life) for ALL weapons
          // (so Explose LV2/LV3 with life=2 pierces 1-armor tanks, and AP/Explose pierces invulnerable tanks!)
          const dmg = Math.max(1, Math.min(tank.armor, b.life));
          if (tank.invulnMs <= 0) {
            this.damageTank(tank, dmg, b.team, b.ownerId, false, b);
          }

          // Exact 0x493968..0x4939ea: ANY surviving enemy (including invulnerable) turns toward shooter
          // (100% ShieldOfMoon, 50% otherwise); if it turns AND is Red, sets aiSpecialFirePeriod = 6!
          if (!tank.isPlayer && !tank.dead && tank.armor > 0) {
            if (this.hasTankAux(tank, AuxItem.ShieldOfMoon) || this.rng.random(2) === 0) {
              tank.aiMoveDir = ((b.dir + 2) & 3) as Direction;
              if (tank.isRed) {
                tank.aiSpecialFirePeriod = 6;
              }
            }
          }

          b.life -= dmg;
          if (b.life <= 0) {
            this.killBullet(b, true);
            break;
          }
        }
      }
      if (b.dead) continue;

      // 3. Exact bullet-vs-wall 2x2 tile sampling AFTER entity collisions (0x493e19..0x493f81)
      const hitTiles: [number, number][] = [];
      if (b.dir === Direction.Up || b.dir === Direction.Down) {
        const hx = Math.round(b.x / 8) + 1;
        const tx = Math.trunc(hx / 2);
        const ty = Math.trunc(b.y / TILE_SIZE);
        hitTiles.push([tx, ty], [tx, ty + 1]);
        if ((hx & 1) === 0) {
          hitTiles.push([tx - 1, ty], [tx - 1, ty + 1]);
        }
      } else {
        const hy = Math.round(b.y / 8) + 1;
        const ty = Math.trunc(hy / 2);
        const tx = Math.trunc(b.x / TILE_SIZE);
        hitTiles.push([tx, ty], [tx + 1, ty]);
        if ((hy & 1) === 0) {
          hitTiles.push([tx, ty - 1], [tx + 1, ty - 1]);
        }
      }

      // Exact 0x493e69..0x493f81: evaluate hit tiles with pre-impact life and subtract Max(costs), NOT sum!
      let wallHit = false;
      let maxWallCost = 0;
      const preHitLife = b.life;
      for (const [tx, ty] of hitTiles) {
        const res = this.map.damageWallByBullet(tx, ty, b.dir, preHitLife, this.rng);
        if (res.hit) {
          wallHit = true;
          if (res.lifeCost > maxWallCost) maxWallCost = res.lifeCost;
        }
      }
      if (wallHit) {
        let cancelWallKill = false;
        if (this.hooks.has('onBulletHitWall')) {
          const hwCtx = this.hooks.emit('onBulletHitWall', {
            engine: this,
            bullet: b,
            hitTiles,
            maxWallCost,
            cancel: false,
          });
          maxWallCost = hwCtx.maxWallCost;
          cancelWallKill = hwCtx.cancel;
        }
        if (!cancelWallKill) {
          b.life -= maxWallCost;
          if (b.life <= 0) {
            this.killBullet(b, true);
            continue;
          }
        }
      }

      // 4. Speed acceleration & lifetime check AFTER movement and collisions (exact 0x493f84..0x493fe6)
      b.speed = Math.min(b.maxSpeed, Math.max(500, b.speed + Math.trunc((b.accel * dt) / 1000)));
      if (b.lifetimeMs > 0) {
        b.lifetimeMs -= dt;
      } else {
        this.killBullet(b, true);
        continue;
      }
      if (b.exploseDmgCooldownMs > 0) {
        b.exploseDmgCooldownMs = Math.max(0, b.exploseDmgCooldownMs - dt);
      }
    }
  }

  spawnExplosion(
    cx: number,
    cy: number,
    team: number,
    ownerId: number,
    level: number,
    originOverride?: { x: number; y: number }
  ): void {
    const exp = createExplosion(cx, cy, team, ownerId, level, this.map, originOverride);
    this.explosions.push(exp);
  }

  /** Compute exact explosion damage over a target rect (0x4972a4..0x497443) with wavefront active window & Shield quadrants */
  private computeExplosionDamage(exp: ExplosionEntity, rect: Rect, blockedQuadrants?: boolean[]): { dmg: number; blockedAny: boolean } {
    const minTx = Math.floor(rect.x / TILE_SIZE);
    const maxTx = Math.floor((rect.x + rect.w - 1) / TILE_SIZE);
    const minTy = Math.floor(rect.y / TILE_SIZE);
    const maxTy = Math.floor((rect.y + rect.h - 1) / TILE_SIZE);
    let maxI = 0;
    let blockedAny = false;

    for (let ty = minTy; ty <= maxTy; ty++) {
      const oy = ty - exp.originTileY;
      if (oy < 0 || oy >= 8) continue;
      for (let tx = minTx; tx <= maxTx; tx++) {
        const ox = tx - exp.originTileX;
        if (ox < 0 || ox >= 8) continue;
        const ti = exp.tileGrid[oy * 8 + ox];
        if (ti <= 0) continue;

        // Exact 0x497336..0x49735a: tile only damages while wavefront frame is in 1..6 (0 < f < animCount-1)
        const frame = getExplosionTileFrame(exp, ox, oy);
        if (frame <= 0 || frame >= 7) continue;

        if (blockedQuadrants) {
          // Exact 0x4972e9..0x4973d5: quadrant relative to explosion 8x8 center (ox >= 4, oy >= 4)
          const q = (ox >= 4 ? 2 : 0) | (oy >= 4 ? 1 : 0); // [qx][qy]: 0=(0,0), 1=(0,1), 2=(1,0), 3=(1,1)
          if (blockedQuadrants[q]) {
            if (Math.round((ti * exp.power) / 100000 + 0.25) > 0) {
              blockedAny = true;
            }
            continue;
          }
        }
        if (ti > maxI) maxI = ti;
      }
    }
    if (maxI <= 0) return { dmg: 0, blockedAny };
    const dmg = Math.round((maxI * exp.power) / 100000 + 0.25);
    return { dmg, blockedAny };
  }

  private updateExplosions(dt: number): void {
    const flagRect = this.getFlagHitbox();

    for (const exp of this.explosions) {
      if (exp.dead) continue;

      // Exact 0x497000..0x4971ff: wall chipping occurs once when remaining < 150ms (ageMs >= 150ms)
      if (!exp.wallsDamaged && exp.ageMs >= 150) {
        applyExplosionWallDamage(exp, this.map, this.rng);
      }

      // Damage Flag if alive and not invulnerable (friendly blasts skip Flag unless friendlyFlagDamage is enabled)
      if (this.flag.alive && this.flag.invulnMs <= 0 && (exp.team <= 0 || this.options.friendlyFlagDamage)) {
        const { dmg } = this.computeExplosionDamage(exp, flagRect);
        if (dmg > 0) {
          this.destroyFlag();
        }
      }

      // Damage enemy/neutral Bullets caught in active blast wavefront with 250ms cooldown (exact 0x49746f..0x497526)
      for (const b of this.bullets) {
        if (b.dead || b.exploseDmgCooldownMs > 0) continue;
        if (exp.team >= 0 && b.team === exp.team) continue;
        if (exp.team > 0 && b.team > 0 && !this.options.friendlyFire) continue;
        const bRect: Rect = { x: b.x + 1, y: b.y + 1, w: 14, h: 14 };
        const { dmg } = this.computeExplosionDamage(exp, bRect);
        if (dmg > 0) {
          b.exploseDmgCooldownMs = 250; // Exact 0xfa
          b.life -= dmg;
          if (b.life <= 0) {
            this.killBullet(b, true);
          }
        }
      }

      // Damage Tanks across active wavefront frames with 250ms per-tank explosion cooldown (0x497484..0x49753d)
      for (const tank of this.tanks) {
        if (tank.dead || tank.spawnAnimMs > 0 || tank.exploseDmgCooldownMs > 0) continue;
        if (exp.team >= 0 && tank.team === exp.team) continue;
        if (exp.team > 0 && tank.team > 0 && !this.options.friendlyFire) continue;

        // Exact 0x4974af..0x4974f0: Shield of Moon blocks blast quadrants facing tank.dir
        // Indexed by (ox >= 4 ? 2 : 0) | (oy >= 4 ? 1 : 0):
        //   0 = TL (ox<4, oy<4): Right/Down; 1 = BL (ox<4, oy>=4): Up/Right;
        //   2 = TR (ox>=4, oy<4): Down/Left; 3 = BR (ox>=4, oy>=4): Up/Left
        let blockedQuadrants: boolean[] | undefined;
        if (this.hasTankAux(tank, AuxItem.ShieldOfMoon)) {
          blockedQuadrants = [
            tank.dir === Direction.Right || tank.dir === Direction.Down,
            tank.dir === Direction.Up || tank.dir === Direction.Right,
            tank.dir === Direction.Down || tank.dir === Direction.Left,
            tank.dir === Direction.Up || tank.dir === Direction.Left,
          ];
        }

        const { dmg, blockedAny } = this.computeExplosionDamage(exp, getTankHitbox(tank), blockedQuadrants);
        if (dmg > 0) {
          tank.exploseDmgCooldownMs = 250; // Exact 0xfa (set even when invulnerable!)
          if (tank.invulnMs <= 0) {
            this.damageTank(tank, dmg, exp.team > 0 ? exp.team : 0, exp.ownerId);
          }
        } else if (blockedAny) {
          this.playSfx('HitTank2');
        }
      }

      // Chain-detonate armed enemy/neutral mines (exact 0x497462 SameTeam + 0x49a2ca Collisioned + 0x49753f..0x4975ad)
      const expLvl = Math.round(exp.power / 25) - 10;
      for (const mine of this.mines) {
        if (mine.dead || mine.armMs > 0) continue;
        if (exp.team >= 0 && mine.team === exp.team) continue;
        if (exp.team > 0 && mine.team > 0 && !this.options.friendlyFire) continue;
        if (expLvl < mine.level) continue;
        const mRect: Rect = { x: mine.x, y: mine.y, w: 16, h: 16 };
        const { dmg } = this.computeExplosionDamage(exp, mRect);
        if (dmg <= 0) continue;
        const eff = expLvl + (expLvl > 0 ? dmg - 3 : dmg - 2);
        if (eff >= mine.level) {
          mine.dead = true;
          if (mine.level >= 2) {
            this.playSfx(this.rng.random(2) === 0 ? 'ExploseMine1' : 'ExploseMine2');
          }
          this.spawnExplosion(mine.x + 8, mine.y + 8, mine.team, mine.ownerId, mine.level);
        }
      }

      exp.ageMs += dt;
      if (exp.ageMs >= exp.durationMs) {
        exp.dead = true;
      }
    }
  }

  private canFireOccupyTile(tx: number, ty: number, forDiffusion = false): boolean {
    if (tx <= 0 || tx >= MAP_COLS - 1 || ty <= 0 || ty >= MAP_ROWS - 1) return false;
    const t1 = this.map.get1(tx, ty);
    if (forDiffusion) {
      // Exact 0x4977c8..0x4977f2: heat diffusion skips water and allows quarter-bricks (36..39)
      if (isWater(this.map.get0(tx, ty))) return false;
      return t1 < 24 || (t1 >= 28 && t1 <= 39);
    }
    // Exact 0x493c68: initial Fire spawn allows empty, grass, burned grass, AND half-bricks (28..35)
    return t1 < 24 || (t1 >= 28 && t1 <= 35);
  }

  spawnFire(
    tx: number,
    ty: number,
    team: number,
    ownerId: number,
    level: number,
    customLifeMs?: number,
    activeDelayMs = 100,
    forDiffusion = false
  ): void {
    if (!this.canFireOccupyTile(tx, ty, forDiffusion)) return;
    const fireTeamCat = team < 0 ? -1 : team === 0 ? 0 : 1;
    const baseLife = customLifeMs ?? (
      team < 0
        ? 3750 + this.rng.random(500) // Exact 0x49762b: 0xea6 + random(500)
        : 1750 + level * 1500 + this.rng.random(500) // Exact 0x493bd0: 1750 + level*1500 + random(500)
    );

    const existing = this.fires.find((f) => {
      if (f.dead || f.tileX !== tx || f.tileY !== ty) return false;
      const cat = f.team < 0 ? -1 : f.team === 0 ? 0 : 1;
      return cat === fireTeamCat;
    });
    if (existing) {
      // Exact 0x493cb9..0x493d31: overwrite level; add = trunc(baseLife * (level + 3) / 9);
      // if add < existing.lifeMs -> existing.lifeMs += add, else existing.lifeMs = baseLife
      existing.level = level;
      const add = Math.trunc((baseLife * (level + 3)) / 9);
      if (add < existing.lifeMs) {
        existing.lifeMs += add;
      } else {
        existing.lifeMs = baseLife;
      }
      return;
    }

    this.fires.push({
      id: allocId(),
      tileX: tx,
      tileY: ty,
      team,
      ownerId,
      level,
      lifeMs: baseLife,
      spreadCooldownMs: 250 + this.rng.random(500), // Exact 0x49764b: 250 + Random(500)
      igniteTimerMs: 500 + this.rng.random(500), // Exact 0x497636: 500..1000ms
      igniteDone: false,
      activeDelayMs,
      animPhase: this.rng.random(8) * 100,
      dead: false,
    });
  }

  private updateFires(dt: number): void {
    // Snapshot length so newly diffused/wildfire flames don't tick twice in same frame
    const count = this.fires.length;
    for (let i = 0; i < count; i++) {
      const fire = this.fires[i];
      if (fire.dead) continue;
      fire.lifeMs -= dt;
      fire.animPhase += dt;
      if (fire.lifeMs <= 0) {
        fire.dead = true;
        continue;
      }

      if (fire.activeDelayMs > 0) {
        fire.activeDelayMs = Math.max(0, fire.activeDelayMs - dt);
      }

      // Exact 0x497935..0x497a85: after 500..1000ms, ignite 4 orthogonal grass tiles into Red fire & melt own-tile ice (team >= 0)
      if (!fire.igniteDone) {
        fire.igniteTimerMs -= dt;
        if (fire.igniteTimerMs <= 0) {
          fire.igniteDone = true;
          for (let d = 0; d < 4; d++) {
            const nx = fire.tileX + DIR_DX[d];
            const ny = fire.tileY + DIR_DY[d];
            const nt1 = this.map.get1(nx, ny);
            if (isGrass(nt1)) {
              this.map.set1(nx, ny, nt1 + 4, false); // grass 8..11 -> burned grass 12..15
              this.spawnFire(nx, ny, -1, fire.ownerId, 0, 3750 + this.rng.random(500));
            }
          }
          if (fire.team >= 0) {
            const t0 = this.map.get0(fire.tileX, fire.tileY);
            if (isIce(t0)) this.map.set0(fire.tileX, fire.tileY, -1);
          }
        }
      }

      // Exact heat diffusion spreading (0x49775e..0x497920): requires team >= 0, level >= 1, lifeMs >= 7000
      if (fire.team >= 0 && fire.level >= 1 && fire.lifeMs >= 7000) {
        fire.spreadCooldownMs -= dt;
        if (fire.spreadCooldownMs <= 0) {
          fire.spreadCooldownMs += Math.max(100, 600 - fire.level * 100);
          const fireTeamCat = fire.team === 0 ? 0 : 1;
          const origLife = fire.lifeMs; // Snapshot before 4-neighbor loop for symmetric diffusion!
          for (let d = 0; d < 4; d++) {
            const nx = fire.tileX + DIR_DX[d];
            const ny = fire.tileY + DIR_DY[d];
            if (!this.canFireOccupyTile(nx, ny, true)) continue;
            const neighbor = this.fires.find((f) => {
              if (f.dead || f.tileX !== nx || f.tileY !== ny) return false;
              const cat = f.team < 0 ? -1 : f.team === 0 ? 0 : 1;
              return cat === fireTeamCat;
            });
            const neighborLife = neighbor ? neighbor.lifeMs : 0;
            const delta = Math.trunc((origLife - neighborLife) / 4);
            if (delta > 0) {
              fire.lifeMs -= delta;
              if (neighbor) {
                neighbor.lifeMs += delta;
                // Exact 0x4978de..0x4978f7: diffused fire overwrites neighbor's level & team
                neighbor.level = fire.level;
                neighbor.team = fire.team;
                neighbor.ownerId = fire.ownerId;
              } else {
                this.spawnFire(nx, ny, fire.team, fire.ownerId, fire.level, delta, 100, true);
              }
            }
          }
        }
      }

      if (fire.activeDelayMs > 0) continue;

      // Exact 0x491cf0..0x491d4e: 16x16 fire tile bounds vs tank GetBoundsRect (26x26 normal, 44x44 invuln)
      const fRect: Rect = {
        x: fire.tileX * TILE_SIZE,
        y: fire.tileY * TILE_SIZE,
        w: TILE_SIZE,
        h: TILE_SIZE,
      };

      // Hurt tanks per 3-color rule: Red(<0) hurts all, Orange(0) hurts players, Yellow(>0) hurts enemies (and other player if friendlyFire)
      for (const tank of this.tanks) {
        if (tank.dead || tank.spawnAnimMs > 0 || tank.fireDmgCooldownMs > 0) continue;
        const hurts =
          fire.team < 0 ||
          (fire.team === 0 && tank.isPlayer) ||
          (fire.team > 0 && (!tank.isPlayer || (this.options.friendlyFire && tank.team !== fire.team)));
        if (!hurts) continue;

        if (rectsOverlap(fRect, getTankHitbox(tank))) {
          // Exact 0x491d34..0x491d48: cooldown is set even if tank is invulnerable!
          tank.fireDmgCooldownMs = fire.team < 0 ? 1500 : 750;
          if (tank.invulnMs <= 0) {
            this.damageTank(tank, 1, fire.team > 0 ? fire.team : 0, fire.ownerId);
          }
        }
      }
    }
  }

  private updateMines(dt: number): void {
    for (const mine of this.mines) {
      if (mine.dead) continue;
      if (mine.armMs > 0) mine.armMs = Math.max(0, mine.armMs - dt);
      mine.animPhase += dt;

      // Enemy mines stealth-fade based on distance to Flag & Players (exact TMineSprite 0x49a557..0x49a589)
      if (mine.team === 0) {
        let minDist = this.flag.alive
          ? Math.round(Math.hypot(mine.x + 8 - (this.flag.x + 16), mine.y + 8 - (this.flag.y + 16)) / 8) - 6
          : 16;
        for (const t of this.tanks) {
          if (!t.isPlayer || t.dead) continue;
          let d = Math.round(Math.hypot(mine.x + 8 - (t.x + 16), mine.y + 8 - (t.y + 16)) / 8);
          if (this.hasTankAux(t, AuxItem.AntiSkid)) d -= 4;
          if (d < minDist) minDist = d;
        }
        for (const ft of this.flyingTanks) {
          if (!ft.tank.isPlayer || ft.dead || ft.wasDead) continue;
          const d = Math.round(Math.hypot(mine.x + 8 - (ft.x + 16), mine.y + 8 - (ft.y + 16)) / 8) - 8;
          if (d < minDist) minDist = d;
        }
        const rawAlpha = Math.min(192, (16 - minDist) * 16) & ~15;
        mine.alpha = rawAlpha < 64 ? 0 : rawAlpha / 255;
      } else {
        mine.alpha = 1;
      }

      if (mine.armMs > 0) continue;

      const mRect: Rect = { x: mine.x + 2, y: mine.y + 2, w: 12, h: 12 };

      for (const tank of this.tanks) {
        if (tank.dead || tank.spawnAnimMs > 0) continue;
        if (tank.team === mine.team) continue;
        if (tank.team > 0 && mine.team > 0 && !this.options.friendlyFire) continue;

        // Exact 0x491b10: AntiSkid is completely immune to LV0, LV1, LV2 mines (only LV3 triggers!)
        if (this.hasTankAux(tank, AuxItem.AntiSkid) && mine.level < 3) continue;

        if (rectsOverlap(mRect, getTankBodyRect(tank))) {
          mine.dead = true;
          this.triggerMine(mine, tank);
          break;
        }
      }
    }
  }

  /** Exact mine trigger logic from TTankSprite.TouchMine (0x491aed..0x491cf0) & TMineSprite.Explose (0x49a360) */
  private triggerMine(mine: MineEntity, tank: TankEntity): void {
    // Exact 0x49a36c: ExploseMine1/2 SFX only plays for mine.level >= 2
    if (mine.level >= 2) {
      this.playSfx(this.rng.random(2) === 0 ? 'ExploseMine1' : 'ExploseMine2');
    }
    // Exact 0x49a360: ALWAYS spawns TExploseSprite of mine.level on trigger!
    this.spawnExplosion(mine.x + 8, mine.y + 8, mine.team, mine.ownerId, mine.level);

    // Permanent slowed status on mine.level >= 1 (unless invuln, AntiSkid, or MemoryOfSea on LV < 3) — exact 0x491b4b..0x491b83
    const hasAntiSkid = this.hasTankAux(tank, AuxItem.AntiSkid);
    const hasMemory = this.hasTankAux(tank, AuxItem.MemoryOfSea);
    if (
      tank.invulnMs <= 0 &&
      mine.level >= 1 &&
      !hasAntiSkid &&
      !(hasMemory && mine.level < 3)
    ) {
      tank.slowed = true;
    }
    if (this.hooks.has('onMineTrigger')) {
      this.hooks.emit('onMineTrigger', { engine: this, mine, tank });
    }

    // LV2 / LV3 Launch TFlyingTank (skipped if tank has Memory of Sea) — exact 0x491b83..0x491ce7
    if (mine.level >= 2 && !hasMemory) {
      // Exact 0x491b9f & 0x4926dc: onGround=0 BEFORE Hit() suppresses stat downgrades, hit-drops & player +750ms invuln!
      if (tank.invulnMs <= 0) {
        if (hasAntiSkid) {
          // AntiSkid absorbs LV3 direct damage and is stripped
          if (tank.auxItem === AuxItem.AntiSkid) tank.auxItem = AuxItem.None;
          if (tank.isPlayer) this.syncProfileFromTank(tank);
        } else if (tank.auxItem !== AuxItem.None) {
          // Other aux is stripped and reduces direct damage by 1 (mineLevel - 2)
          tank.auxItem = AuxItem.None;
          const dmg = mine.level - 2;
          if (dmg > 0) this.damageTank(tank, dmg, mine.team, mine.ownerId, true);
          else if (tank.isPlayer) this.syncProfileFromTank(tank);
        } else {
          // No aux: direct pre-launch damage = mineLevel - 1
          const dmg = mine.level - 1;
          if (dmg > 0) this.damageTank(tank, dmg, mine.team, mine.ownerId, true);
        }
      }

      // Exact 0x491bf9 & 0x49a649: even if pre-launch damage killed the tank, launch it as a burning TFlyingTank!
      const wasDead = tank.dead;
      const dx = (tank.x + 16) - (mine.x + 8);
      const dy = (tank.y + 16) - (mine.y + 8);
      const sign = this.rng.random(2) === 0 ? -1 : 1; // 0x491cbe: Random(2)==0 negates spin & accel
      const spin256 = sign * mine.level * 200;
      const spinAccel256 = sign * -55;
      tank.dead = true; // hidden from ground tanks while airborne
      this.flyingTanks.push({
        id: allocId(),
        tank,
        x: tank.x,
        y: tank.y,
        z: 0, // Exact 0x49a645: starts at z = 0 with vz = mineLevel + 2
        vx: dx * 5,
        vy: dy * 5,
        vz: (mine.level + 2) * 32,
        angle256: 0,
        spin256PerSec: spin256,
        spinAccel256PerSec2: spinAccel256,
        angleDeg: 0,
        spinDegPerSec: (spin256 / 256) * 360,
        mineLevel: mine.level,
        attackerTeam: mine.team,
        attackerId: mine.ownerId,
        wasDead,
        dead: false,
      });
    }
  }

  /** Exact TFlyingTank landing from 0x49a740..0x49a9fe: 256-step spin, conditional bounds clamp, neutral landing blast */
  private updateFlyingTanks(dt: number): void {
    const dtSec = dt / 1000;
    for (const ft of this.flyingTanks) {
      if (ft.dead) continue;
      // Exact 0x49a804..0x49a8cd order: integrate z & vz first, then x & y using updated z
      ft.z += ft.vz * dtSec;
      ft.vz -= 5 * 32 * dtSec;
      ft.x += ft.vx * dtSec;
      ft.y += (ft.vy - ft.z / 32) * dtSec;
      ft.angle256 += Math.round(ft.spin256PerSec * dtSec);
      ft.spin256PerSec += ft.spinAccel256PerSec2 * dtSec;
      ft.angleDeg = (ft.angle256 / 256) * 360;

      // Exact 0x49a8ce & 0x4935e0: clamp to playfield ONLY if tank is alive/invuln with armor > mineLevel - 1
      const clampToBounds = !ft.wasDead && (ft.tank.invulnMs > 0 || ft.tank.armor > ft.mineLevel - 1);
      if (clampToBounds) {
        const cx = Math.max(32, Math.min(640, ft.x + 16));
        const cy = Math.max(32, Math.min(480, ft.y + 16));
        ft.x = cx - 16;
        ft.y = cy - 16;
      }

      // Exact 0x49a950..0x49a96f: keep passenger tank coordinates synced with airborne center - 16 every frame
      ft.tank.x = ft.x;
      ft.tank.y = ft.y;

      if (ft.z <= 0) {
        ft.dead = true;
        const cx = ft.x + 16;
        const cy = ft.y + 16;

        if (!ft.wasDead) {
          // Exact 0x49a752..0x49a770: rotate tank direction by ((angle256 & 0xff) >> 6) and restore to play
          const rotSteps = ((Math.round(ft.angle256) & 0xff) >> 6) & 3;
          ft.tank.dir = ((ft.tank.dir + rotSteps) & 3) as Direction;
          ft.tank.dead = false;
          ft.tank.x = ft.x;
          ft.tank.y = ft.y;
          ft.tank.speed = 0;
          this.tanks.push(ft.tank);
        }

        // Exact 0x49a797..0x49a7da: neutral (team = -1) explosion of tank.powerLvl centered on tank's 2x2 footprint (Trunc(ft.x/16 - 3))
        this.spawnExplosion(cx, cy, -1, ft.attackerId, ft.tank.powerLvl, {
          x: Math.trunc(ft.x / TILE_SIZE - 3),
          y: Math.trunc(ft.y / TILE_SIZE - 3),
        });
      }
    }
  }

  /** Iterate all living tanks including airborne TFlyingTank passengers (mirrors TGeneral.TankList in 0x49a6d2) */
  private forEachActiveTank(cb: (tank: TankEntity, flying: FlyingTankEntity | null) => void): void {
    for (const t of this.tanks) {
      if (!t.dead) cb(t, null);
    }
    for (const ft of this.flyingTanks) {
      if (!ft.dead && !ft.wasDead) cb(ft.tank, ft);
    }
  }

  /** Direct non-scoring kill (Bomb 0x495bc8, Invuln Flag contact 0x494ba8, Flag Destroyed 0x494338) */
  private killTankDirectly(tank: TankEntity, flying: FlyingTankEntity | null = null): void {
    if (flying) {
      if (flying.wasDead) return;
      flying.wasDead = true;
      tank.x = flying.x;
      tank.y = flying.y;
    } else if (tank.dead) {
      return;
    }
    tank.dead = true;
    this.spawnFx('_B_48', tank.x + 16, tank.y + 16);
    this.playSfx(this.rng.random(2) === 0 ? 'ExploseShort1' : 'ExploseShort2');

    if (tank.isPlayer) {
      const p = this.players[tank.playerNum - 1];
      this.handlePlayerTankDeath(tank, p);
    } else if (tank.isRed) {
      this.spawnEnemyDropCookie(tank);
    }
    if (this.hooks.has('onTankKilled')) {
      this.hooks.emit('onTankKilled', {
        engine: this,
        tank,
        attackerTeam: 0,
        attackerId: 0,
        directKill: true,
      });
    }
  }

  /** Shared player death handler: Memory of Sea save + upgraded drop (0x494ac5, 0x49986c, 0x491e53..0x491f77) */
  private handlePlayerTankDeath(tank: TankEntity, p: PlayerProfile): void {
    if (this.hooks.has('onPlayerDeath')) {
      const pdCtx = this.hooks.emit('onPlayerDeath', {
        engine: this,
        tank,
        profile: p,
        cancel: false,
      });
      if (pdCtx.cancel) return;
    }
    const upgraded = tank.speedLvl + tank.powerLvl >= 3;
    if (this.hasTankAux(tank, AuxItem.MemoryOfSea)) {
      p.savedMemory = {
        specialWeapon: tank.specialWeapon,
        specialAmmo: tank.specialAmmo,
        speedLvl: tank.speedLvl,
        powerLvl: tank.powerLvl,
      };
      // Upgraded hull (speedLvl + powerLvl >= 3, odd spriteCol) drops a 5s Memory of Sea cookie (0x491e53)
      if (upgraded) {
        this.spawnCookieAt(tank.x, tank.y, CookieType.MemoryOfSea, 5000);
      }
    } else if (upgraded) {
      // Exact 0x491e8b: upgraded player dying WITHOUT Memory of Sea drops a random 30s cookie (random(140) table)!
      this.spawnEnemyDropCookie(tank);
    }
    p.lives = Math.max(0, p.lives - 1);
    // Exact 0x494ab8..0x494b33 & 0x498dac: do NOT wipe active hits/combos on death!
    if (p.lives > 0) {
      p.respawnTimerMs = 1500; // Exact 75 ticks at 50Hz (0x4ce3f1)
    } else {
      p.continuePromptMs = 15000;
    }
  }

  damageTank(
    tank: TankEntity,
    dmg: number,
    attackerTeam: number,
    attackerId: number,
    skipGroundSideEffects = false,
    sourceBullet?: BulletEntity
  ): void {
    if (tank.dead) return;
    if (this.hooks.has('beforeTankDamage')) {
      const dmgCtx = this.hooks.emit('beforeTankDamage', {
        engine: this,
        tank,
        damage: dmg,
        attackerTeam,
        attackerId,
        skipGroundSideEffects,
        sourceBullet,
        cancel: false,
      });
      if (dmgCtx.cancel) return;
      dmg = dmgCtx.damage;
      skipGroundSideEffects = dmgCtx.skipGroundSideEffects;
    }
    tank.armor -= dmg;
    tank.hitFlashMs = 120;

    // Exact player hit counter (0x492640, 0x498dac): adds dmg, hitTimer = 60 ticks (1200ms)
    if (attackerTeam === 1 || attackerTeam === 2) {
      const attacker = this.players[attackerTeam - 1];
      attacker.hits += dmg;
      if (attacker.hits > attacker.maxHits) attacker.maxHits = attacker.hits;
      attacker.hitTimerMs = 1200;
    }

    if (tank.armor > 0) {
      // Exact TTankSprite.Hit (0x4926bc..0x4927ef): 250ms hit flash + HitTank SFX + 5s dropped cookies!
      tank.hitFlashMs = 250;
      this.playSfx('HitTank');

      // Exact 0x4926dc: if onGround == 0 (e.g. mine pre-launch hit), skip downgrades, hit-drops & player +750ms invuln!
      if (skipGroundSideEffects) {
        if (tank.isPlayer) this.syncProfileFromTank(tank);
        if (this.hooks.has('afterTankDamage')) {
          this.hooks.emit('afterTankDamage', {
            engine: this,
            tank,
            damage: dmg,
            attackerTeam,
            attackerId,
            killed: false,
          });
        }
        return;
      }

      if (tank.isPlayer) {
        if (tank.auxItem >= AuxItem.AmphiTank && tank.auxItem <= AuxItem.ShieldOfMoon) {
          const droppedCookie = (tank.auxItem + 4) as CookieType;
          tank.auxItem = AuxItem.None;
          this.spawnCookieAt(tank.x, tank.y, droppedCookie, 5000); // Exact 0x492fdc: 5s lifetime!
        } else if (tank.auxItem === AuxItem.None) {
          if (tank.speedLvl > tank.powerLvl) tank.speedLvl = Math.max(0, tank.speedLvl - 1);
          else tank.powerLvl = Math.max(0, tank.powerLvl - 1);
        }
        tank.invulnMs += 750;
        this.syncProfileFromTank(tank);
      } else {
        // Exact 0x492763..0x4927ef: read current archetype baseline dynamically (handles enemies promoted to Red!)
        const arch = ENEMY_ARCHETYPES[tank.archetypeId];
        const diffCfg = DIFFICULTIES[this.difficulty];
        const refArmor = arch ? arch.armor : tank.maxArmor;
        const refPowerLvl = arch ? arch.powerLvl + diffCfg.enemyPowerBonus : tank.basePowerLvl;
        const refSpeedLvl = arch ? arch.speedLvl + diffCfg.enemySpeedBonus : tank.baseSpeedLvl;
        if (tank.armor * 2 <= refArmor && tank.auxItem !== AuxItem.None) {
          const droppedCookie = (tank.auxItem + 4) as CookieType;
          tank.auxItem = AuxItem.None;
          this.spawnCookieAt(tank.x, tank.y, droppedCookie, 5000);
        } else if (tank.powerLvl > refPowerLvl) {
          tank.powerLvl--;
          this.spawnCookieAt(tank.x, tank.y, CookieType.PowerUp, 5000);
        } else if (tank.speedLvl > refSpeedLvl) {
          tank.speedLvl--;
          this.spawnCookieAt(tank.x, tank.y, CookieType.SpeedUp, 5000);
        }
      }
      if (this.hooks.has('afterTankDamage')) {
        this.hooks.emit('afterTankDamage', {
          engine: this,
          tank,
          damage: dmg,
          attackerTeam,
          attackerId,
          killed: false,
        });
      }
      return;
    }

    // Tank destroyed! (exact 0x491e4e: plays ExploseShort1 or ExploseShort2)
    tank.dead = true;
    this.spawnFx('_B_48', tank.x + 16, tank.y + 16);
    this.playSfx(this.rng.random(2) === 0 ? 'ExploseShort1' : 'ExploseShort2');

    if (tank.isPlayer) {
      const p = this.players[tank.playerNum - 1];
      this.handlePlayerTankDeath(tank, p);
    } else if (tank.isRed) {
      // Enemy destroyed: odd/red enemies drop exact weighted cookie (0x491e98..0x491f72)
      this.spawnEnemyDropCookie(tank);
    }

    // Exact 0x492801..0x492997: award combo & kill score whenever attackerTeam > 0
    if (attackerTeam === 1 || attackerTeam === 2) {
      const p = this.players[attackerTeam - 1];
      if (!tank.isPlayer && tank.archetypeId >= 0 && tank.archetypeId < 24) {
        p.stageKills[tank.archetypeId]++;
      }
      p.combos++;
      if (p.combos > p.maxCombos) p.maxCombos = p.combos;
      p.comboTimerMs = 3600; // Exact 180 ticks at 50Hz (0x498dac)

      // Exact kill score formula from 0x492640 (NO Math.max(50, ...) floor!):
      // (damage + floor(spriteCol / 2) - 1) * 5 * (combos + 3)
      const basePts = (dmg + Math.floor(tank.spriteCol / 2) - 1) * 5;
      const pts = Math.max(0, basePts * (p.combos + 3));
      this.addScore(p, pts);

      // Exact 0x4928c7..0x492992 & 0x492a34: floating text displays base 100% score (basePts * 4) x combo %
      const baseDisplayPts = Math.max(0, basePts * 4);
      if (!this.scoringEnabled) {
        // No score popups when a mod replaces the score economy
      } else if (p.combos >= 2) {
        const pct = (p.combos + 3) * 25;
        this.spawnFloatingText(`${p.combos} Combos\n+${baseDisplayPts} x${pct}%`, tank.x, tank.y - 10, 'Text2', {
          kind: 'combo',
          combos: p.combos,
          pts: baseDisplayPts,
          pct,
        });
      } else {
        this.spawnFloatingText(`+${baseDisplayPts}`, tank.x + 4, tank.y, 'Text2');
      }
    }

    if (this.hooks.has('afterTankDamage')) {
      this.hooks.emit('afterTankDamage', {
        engine: this,
        tank,
        damage: dmg,
        attackerTeam,
        attackerId,
        killed: true,
      });
    }
    if (this.hooks.has('onTankKilled')) {
      this.hooks.emit('onTankKilled', {
        engine: this,
        tank,
        attackerTeam,
        attackerId,
        directKill: false,
      });
    }
  }

  private addScore(p: PlayerProfile, pts: number): void {
    if (!this.scoringEnabled) return;
    p.score += pts;
    while (
      p.nextExtraLifeIdx < EXTRA_LIFE_THRESHOLDS.length &&
      p.score >= EXTRA_LIFE_THRESHOLDS[p.nextExtraLifeIdx]
    ) {
      p.nextExtraLifeIdx++;
      p.lives++;
      this.playSfx('UpRest');
      const tank = this.tanks.find((t) => t.isPlayer && t.playerNum === p.playerNum && !t.dead);
      if (tank) {
        this.spawnFloatingText('1 UP!', tank.x, tank.y - 18, 'Text', { kind: 'extra_life' });
      }
    }
  }

  /** Exact cookie drop roll from 0x491e98..0x491f72 (random(140)) */
  private spawnEnemyDropCookie(enemy: TankEntity): void {
    const r = this.rng.random(140);
    let type: CookieType;
    if (r < 6) type = CookieType.SpeedUp;
    else if (r < 22) type = CookieType.ArmorUp;
    else if (r < 28) type = CookieType.PowerUp;
    else if (r < 31) type = CookieType.LevelUp;
    else if (r < 51) type = CookieType.Score200;
    else if (r < 64) type = CookieType.Score500;
    else if (r < 72) type = CookieType.Score1000;
    else if (r < 77) type = CookieType.Score2000;
    else if (r < 85) type = CookieType.Helmet;
    else if (r < 95) type = CookieType.FlagGuard;
    else if (r < 101) type = CookieType.HoldEnemy;
    else if (r < 105) type = CookieType.Bomb;
    else if (r < 107) type = CookieType.ExtraLife;
    else type = (enemy.specialWeapon + 19) as CookieType; // 19=Caisson if Normal, else enemy's exact weapon (20..24)!

    let cookieType: CookieType | null = type;
    let lifeMs = 30000;
    if (this.hooks.has('beforeEnemyDrop')) {
      const dropCtx = this.hooks.emit('beforeEnemyDrop', {
        engine: this,
        enemy,
        cookieType,
        lifeMs,
        cancel: false,
      });
      if (dropCtx.cancel || dropCtx.cookieType === null) return;
      cookieType = dropCtx.cookieType;
      lifeMs = dropCtx.lifeMs;
    }

    this.spawnCookieAt(enemy.x, enemy.y, cookieType, lifeMs);
  }

  /** Exact TCookieSprite spawn (0x495590 & 0x492fdc): swift 250ms flight, 1500ms uncollectible grace */
  spawnCookieAt(x: number, y: number, cookieType: CookieType, lifeMs = 30000): void {
    if (this.hooks.has('beforeCookieSpawn')) {
      const spawnCtx = this.hooks.emit('beforeCookieSpawn', { engine: this, x, y, cookieType, lifeMs, cancel: false });
      if (spawnCtx.cancel) return;
      cookieType = spawnCtx.cookieType;
      lifeMs = spawnCtx.lifeMs;
    }
    // 0x492fea..0x49300f: targetX = (random(38)*2 + 3)*8, targetY = (random(28)*2 + 3)*8
    const targetX = (this.rng.random(38) * 2 + 3) * 8;
    const targetY = (this.rng.random(28) * 2 + 3) * 8;
    this.cookies.push({
      id: allocId(),
      cookieType,
      startX: x,
      startY: y,
      x,
      y,
      targetX,
      targetY,
      ageMs: 0,
      flightMs: 250,
      graceMs: 1500,
      collectible: false,
      lifeMs,
      alpha: 0.5,
      dead: false,
    });
  }

  private updateCookies(dt: number): void {
    for (const c of this.cookies) {
      if (c.dead) continue;
      c.ageMs += dt;

      // Phase 1 (0..250ms): Swift linear flight from (startX, startY) to (targetX, targetY) — exact 0x495620!
      if (c.ageMs < c.flightMs) {
        const t = c.ageMs / c.flightMs;
        c.x = c.startX + (c.targetX - c.startX) * t;
        c.y = c.startY + (c.targetY - c.startY) * t;
        c.alpha = 0.5 + 0.5 * t;
        c.collectible = false;
        continue;
      }

      // Arrived at target
      c.x = c.targetX;
      c.y = c.targetY;

      // Phase 2 (250..1500ms): Blinking in place, Collisioned=false until 1500ms callback 0x495588!
      if (c.ageMs < c.graceMs) {
        const sub = c.ageMs - c.flightMs;
        c.alpha = Math.floor(sub / 250) % 2 === 0 ? 0.5 : 1;
        c.collectible = false;
        continue;
      }

      // Phase 3 (>=1500ms): Collectible!
      // Exact 0x495690..0x4956e2: normal idle for lifeMs (>0), followed by 5000ms rapid dim-blink (-5000..0), dies <= -5000
      c.collectible = true;
      c.lifeMs -= dt;
      if (c.lifeMs <= -5000) {
        c.dead = true;
        continue;
      }
      // Subtle idle pulse (192..255) while lifeMs > 0; rapid dim blink (64..128) in final 5s (-5000..0)
      if (c.lifeMs <= 0) {
        c.alpha = Math.floor((c.lifeMs + 5000) / 250) % 2 === 0 ? 0.5 : 0.25;
      } else {
        c.alpha = Math.floor(c.lifeMs / 500) % 2 === 0 ? 1 : 0.78;
      }

      // Exact 0x491d50 & 0x49593c: 32x32 cookie bounds vs tank GetBoundsRect (26x26 normal, 44x44 invuln)
      const cRect: Rect = { x: c.x, y: c.y, w: 32, h: 32 };
      for (const tank of this.tanks) {
        if (tank.dead || tank.spawnAnimMs > 0) continue;
        if (!this.canTankPickupCookie(tank, c.cookieType)) continue;

        if (rectsOverlap(cRect, getTankHitbox(tank))) {
          c.dead = true;
          this.applyCookieEffect(tank, c.cookieType);
          break;
        }
      }
    }
  }

  /** Exact cookie pickup eligibility from 0x49593c */
  canTankPickupCookie(tank: TankEntity, cookie: CookieType): boolean {
    if (tank.isPlayer) return true;
    // No enemy can ever pick up Score cookies (9..12)
    if (cookie >= CookieType.Score200 && cookie <= CookieType.Score2000) return false;
    // ANY enemy can pick up a weapon/caisson matching its specialWeapon (cookie - 19 === specialWeapon)
    if (cookie >= CookieType.Caisson && (cookie - 19) === tank.specialWeapon) return true;
    // Red enemies pick up 0..8
    if (tank.isRed && cookie >= CookieType.SpeedUp && cookie <= CookieType.MemoryOfSea) return true;
    // Memory of Sea enemies pick up 0..8 and 13..19
    if (
      tank.auxItem === AuxItem.MemoryOfSea &&
      ((cookie >= CookieType.SpeedUp && cookie <= CookieType.MemoryOfSea) ||
        (cookie >= CookieType.Helmet && cookie <= CookieType.Caisson))
    ) {
      return true;
    }
    return false;
  }

  /** Exact all-25 Cookie effects for both Player AND Enemy from 0x4959c0..0x4960d4 */
  applyCookieEffect(tank: TankEntity, cookie: CookieType): void {
    if (this.hooks.has('beforeCookiePickup')) {
      const pickCtx = this.hooks.emit('beforeCookiePickup', {
        engine: this,
        tank,
        cookie,
        cancel: false,
      });
      if (pickCtx.cancel) return;
    }
    this.playSfx('GetCookie');
    const label = COOKIE_NAMES[cookie] ?? '';
    this.spawnFloatingText(label, tank.x, tank.y - 12, 'Text2', { kind: 'cookie', cookie });

    // Helper for Caisson (19) & Weapon Cookies (20..24) matching exact 0x495d11..0x495d5b
    const applyWeaponOrCaisson = (t: TankEntity, c: CookieType) => {
      if (c !== CookieType.Caisson) {
        const newWeapon = (c - 19) as WeaponType; // 20->1(Rapid)..24->5(Mine)
        if (newWeapon !== t.specialWeapon) {
          t.specialAmmo = 0;
          t.specialWeapon = newWeapon;
        }
      }
      // Exact 0x495d3f..0x495d56: adds AMMO_BASE[specialWeapon] capped at 5x without mutating Normal -> Rapid
      const base = WEAPONS[t.specialWeapon].ammoBase;
      t.specialAmmo = Math.min(base * 5, t.specialAmmo + base);
    };

    if (tank.isPlayer) {
      const p = this.players[tank.playerNum - 1];
      // Exact 0x4960a8: +100 base score for player cookie pickup
      this.addScore(p, 100);

      switch (cookie) {
        case CookieType.SpeedUp:
          tank.slowed = false; // Exact 0x495a1d: cookies 0..3 clear Mine slowed status
          tank.speedLvl = Math.min(3, tank.speedLvl + 1);
          break;
        case CookieType.ArmorUp:
          tank.slowed = false;
          tank.armor = Math.min(8, tank.armor + 1);
          break;
        case CookieType.PowerUp:
          tank.slowed = false;
          tank.powerLvl = Math.min(3, tank.powerLvl + 1);
          break;
        case CookieType.LevelUp:
          tank.slowed = false;
          tank.speedLvl = Math.min(3, tank.speedLvl + 1);
          tank.powerLvl = Math.min(3, tank.powerLvl + 1);
          tank.armor = Math.min(8, tank.armor + 1);
          break;
        case CookieType.MaxSpeedPower:
          // Exact 0x495e44..0x495ef7: buffs ALL alive players (including airborne), then maxes collector!
          this.forEachActiveTank((ally) => {
            if (ally.isPlayer && ally.spawnAnimMs <= 0) {
              ally.slowed = false;
              ally.speedLvl = Math.min(3, ally.speedLvl + 1);
              ally.powerLvl = Math.min(3, ally.powerLvl + 1);
              if (ally.auxItem === AuxItem.None) ally.auxItem = AuxItem.MemoryOfSea;
              this.syncProfileFromTank(ally);
            }
          });
          tank.slowed = false;
          tank.speedLvl = 3;
          tank.powerLvl = 3;
          break;
        case CookieType.AmphiTank:
          tank.auxItem = AuxItem.AmphiTank;
          tank.slowed = false;
          break;
        case CookieType.AntiSkid:
          tank.auxItem = AuxItem.AntiSkid;
          tank.slowed = false;
          break;
        case CookieType.ShieldOfMoon:
          tank.auxItem = AuxItem.ShieldOfMoon;
          tank.slowed = false;
          break;
        case CookieType.MemoryOfSea:
          tank.auxItem = AuxItem.MemoryOfSea;
          tank.slowed = false;
          break;
        case CookieType.Score200:
          this.addScore(p, 100); // +100 base + 100 = exact 200
          break;
        case CookieType.Score500:
          this.addScore(p, 400); // +100 base + 400 = exact 500
          break;
        case CookieType.Score1000:
          this.addScore(p, 900); // +100 base + 900 = exact 1000
          break;
        case CookieType.Score2000:
          this.addScore(p, 1900); // +100 base + 1900 = exact 2000
          break;
        case CookieType.Helmet:
          // Exact 0x495b18..0x495b45: <= 12500 -> 25000, else +12500 (followed by shared +1000ms at 0x4960ba)
          tank.invulnMs = tank.invulnMs <= 12500 ? 25000 : tank.invulnMs + 12500;
          break;
        case CookieType.FlagGuard:
          this.guardFlag(false);
          break;
        case CookieType.HoldEnemy:
          // Exact 0x495b9b: <= 10000 ? 20000 : +10000
          this.holdEnemyMs = this.holdEnemyMs <= 10000 ? 20000 : this.holdEnemyMs + 10000;
          break;
        case CookieType.Bomb:
          // Exact 0x495c2b: SetLife(0) directly — includes airborne enemies, bypasses invuln, awards NO kill score / combos / stageKills!
          this.forEachActiveTank((e, ft) => {
            if (!e.isPlayer && e.spawnAnimMs <= 0) {
              this.killTankDirectly(e, ft);
            }
          });
          break;
        case CookieType.ExtraLife:
          p.lives++;
          this.playSfx('UpRest');
          break;
        case CookieType.MaxCaissonArmor: {
          // Exact 0x495fdb..0x496096: buffs ALL alive players (including airborne), then maxes collector!
          this.forEachActiveTank((ally) => {
            if (ally.isPlayer && ally.spawnAnimMs <= 0) {
              ally.slowed = false;
              ally.armor = Math.min(8, ally.armor + 2);
              const abase = WEAPONS[ally.specialWeapon].ammoBase;
              ally.specialAmmo = Math.min(abase * 5, ally.specialAmmo + abase);
              this.syncProfileFromTank(ally);
            }
          });
          tank.slowed = false;
          tank.armor = 8;
          tank.specialAmmo = WEAPONS[tank.specialWeapon].ammoBase * 5;
          break;
        }
        case CookieType.Caisson:
        case CookieType.WeaponRapid:
        case CookieType.WeaponFire:
        case CookieType.WeaponArmor:
        case CookieType.WeaponExplose:
        case CookieType.WeaponMine:
          applyWeaponOrCaisson(tank, cookie);
          break;
      }
      // Exact 0x4960ba..0x4960c8: shared +1000ms invulnerability after applying cookie effect
      tank.invulnMs += 1000;
      this.syncProfileFromTank(tank);
    } else {
      // Exact ENEMY pickup effects from 0x4959c0..0x4960d4!
      switch (cookie) {
        case CookieType.SpeedUp:
          tank.slowed = false; // Exact 0x495a1d
          tank.speedLvl = Math.min(4, tank.speedLvl + 1);
          break;
        case CookieType.ArmorUp:
          tank.slowed = false;
          tank.armor = Math.min(8, tank.armor + 1); // Exact 0x4951bc: SetLife caps ALL tanks at 8
          break;
        case CookieType.PowerUp:
          tank.slowed = false;
          tank.powerLvl = Math.min(3, tank.powerLvl + 1);
          break;
        case CookieType.LevelUp:
          tank.slowed = false;
          tank.speedLvl = Math.min(4, tank.speedLvl + 1);
          tank.powerLvl = Math.min(3, tank.powerLvl + 1);
          tank.armor = Math.min(8, tank.armor + 1);
          break;
        case CookieType.MaxSpeedPower: {
          // Exact 0x495d60..0x495e3f: buffs ALL alive non-spawning enemies (including airborne), turns even spriteCol red!
          const diffCfg = DIFFICULTIES[this.difficulty];
          this.forEachActiveTank((e) => {
            if (!e.isPlayer && e.spawnAnimMs <= 0) {
              if ((e.spriteCol & 1) === 0) {
                e.spriteCol++;
                e.archetypeId = e.spriteCol - 4;
                e.isRed = true;
                const arch = ENEMY_ARCHETYPES[e.archetypeId];
                if (arch) {
                  e.maxArmor = arch.armor;
                  e.basePowerLvl = arch.powerLvl + diffCfg.enemyPowerBonus;
                  e.baseSpeedLvl = arch.speedLvl + diffCfg.enemySpeedBonus;
                }
              }
              e.slowed = false;
              e.speedLvl = Math.min(4, e.speedLvl + 1);
              e.powerLvl = Math.min(3, e.powerLvl + 1);
              if (e.auxItem === AuxItem.None) e.auxItem = AuxItem.MemoryOfSea;
            }
          });
          break;
        }
        case CookieType.AmphiTank:
          tank.auxItem = AuxItem.AmphiTank;
          tank.slowed = false;
          break;
        case CookieType.AntiSkid:
          tank.auxItem = AuxItem.AntiSkid;
          tank.slowed = false;
          break;
        case CookieType.ShieldOfMoon:
          tank.auxItem = AuxItem.ShieldOfMoon;
          tank.slowed = false;
          break;
        case CookieType.MemoryOfSea:
          tank.auxItem = AuxItem.MemoryOfSea;
          tank.slowed = false;
          break;
        case CookieType.Score200:
        case CookieType.Score500:
        case CookieType.Score1000:
        case CookieType.Score2000:
          // Unreachable via normal pickup (enemies never pick up score cookies)
          break;
        case CookieType.Helmet:
          this.forEachActiveTank((e) => {
            if (!e.isPlayer) e.auxItem = AuxItem.ShieldOfMoon;
          });
          break;
        case CookieType.FlagGuard:
          // Exact 0x494710: fast-forwards Flag timers by 30s (UnGuard) instead of erasing normal brick walls!
          this.unGuardFlag();
          break;
        case CookieType.HoldEnemy:
          this.holdPlayerMs = 10000;
          break;
        case CookieType.Bomb:
          // Exact 0x495bc5: SetLife(0) bypasses player invulnerability and includes airborne players!
          this.forEachActiveTank((pt, ft) => {
            if (pt.isPlayer && pt.spawnAnimMs <= 0) {
              this.killTankDirectly(pt, ft);
            }
          });
          break;
        case CookieType.ExtraLife: {
          // Exact 0x495c94: adds +1 to every archetype currently > 0 in stage pool (plus +1 of collector's own if 0)
          const present = new Set<number>(this.enemyPool);
          const ownArch = tank.archetypeId >= 0 ? tank.archetypeId : 0;
          present.add(ownArch);
          for (const archId of present) {
            this.enemyPool.push(archId);
          }
          this.enemiesRemainingToSpawn = this.enemyPool.length;
          break;
        }
        case CookieType.MaxCaissonArmor: {
          // Exact 0x495efc..0x495fd6: buffs ALL alive non-spawning enemies (including airborne), turns even spriteCol red!
          const diffCfg = DIFFICULTIES[this.difficulty];
          this.forEachActiveTank((e) => {
            if (!e.isPlayer && e.spawnAnimMs <= 0) {
              if ((e.spriteCol & 1) === 0) {
                e.spriteCol++;
                e.archetypeId = e.spriteCol - 4;
                e.isRed = true;
                const arch = ENEMY_ARCHETYPES[e.archetypeId];
                if (arch) {
                  e.maxArmor = arch.armor;
                  e.basePowerLvl = arch.powerLvl + diffCfg.enemyPowerBonus;
                  e.baseSpeedLvl = arch.speedLvl + diffCfg.enemySpeedBonus;
                }
              }
              e.slowed = false;
              e.armor = Math.min(8, e.armor + 2);
              const base = WEAPONS[e.specialWeapon].ammoBase;
              e.specialAmmo = Math.min(base * 5, e.specialAmmo + base);
            }
          });
          break;
        }
        case CookieType.Caisson:
        case CookieType.WeaponRapid:
        case CookieType.WeaponFire:
        case CookieType.WeaponArmor:
        case CookieType.WeaponExplose:
        case CookieType.WeaponMine:
          applyWeaponOrCaisson(tank, cookie);
          break;
      }
      // Exact 0x4960ba..0x4960c8: enemies ALSO gain +1000ms invulnerability on every cookie pickup!
      tank.invulnMs += 1000;
    }

    if (this.hooks.has('afterCookiePickup')) {
      this.hooks.emit('afterCookiePickup', { engine: this, tank, cookie });
    }
  }

  /** Exact Flag Guard 1-tier ring upgrade & saved-tile timer from 0x494404..0x494649 */
  guardFlag(isContinueFortify: boolean): void {
    if (this.flag.removed) return;
    this.flag.invulnMs += 10000;
    const baseTx = FLAG_TILE_X - 1; // 19
    const baseTy = FLAG_TILE_Y - 1; // 28

    for (let ry = 0; ry < 4; ry++) {
      for (let rx = 0; rx < 4; rx++) {
        const tx = baseTx + rx;
        const ty = baseTy + ry;
        if (tx <= 0 || tx >= MAP_COLS - 1 || ty <= 0 || ty >= MAP_ROWS - 1) continue;

        // Exact 0x4945f8..0x494643: clear inner 2x2 Flag footprint
        if (rx >= 1 && rx <= 2 && ry >= 1 && ry <= 2) {
          this.map.set1(tx, ty, -1, false);
          continue;
        }

        const idx = ry * 4 + rx;
        const cur = this.map.get1(tx, ty);
        // Exact 0x49482b..0x494885: if not under guard, save original tile, upgrading empty/grass/brick (<40) to full brick (24..27)!
        if (this.flag.ringTimers[idx] <= 0) {
          this.flag.savedRing[idx] = cur < 40 ? 24 + this.rng.random(4) : cur;
        }

        // Current tier: 0 = Empty/Brick, 1 = Concrete (40..55), 2 = Iron (56..59), 3 = Crystal (60..63)
        let tier = 0;
        if (cur >= 40 && cur <= 55) tier = 1;
        else if (cur >= 56 && cur <= 59) tier = 2;
        else if (cur >= 60 && cur <= 63) tier = 3;

        if (isContinueFortify && tier <= 1) {
          const conc = 40 + this.rng.random(4);
          this.map.set1(tx, ty, conc, false);
          this.flag.savedRing[idx] = 40 + this.rng.random(4);
          tier = 1;
        }

        if (tier >= 3 && this.flag.ringTimers[idx] > 15000) {
          this.flag.ringTimers[idx] += 15000;
        } else {
          this.flag.ringTimers[idx] = 30000;
        }

        // Upgrade by 1 tier: 0->Concrete, 1->Iron, >=2->Crystal
        const nextTile =
          tier === 0
            ? 40 + this.rng.random(4)
            : tier === 1
              ? 56 + this.rng.random(4)
              : 60 + this.rng.random(4);
        this.map.set1(tx, ty, nextTile, false);
      }
    }
    this.flag.guardTimerMs = Math.max(this.flag.guardTimerMs, 30000);
  }

  /** Exact TFlagSprite.UnGuard (0x494710 -> TSprite.Move(30000)): fast-forwards Flag timers by 30s */
  private unGuardFlag(): void {
    this.updateFlagTimers(30000);
  }

  /** Exact AddFlag(true) on continue (0x4ce494) */
  private reviveAndGuardFlag(): void {
    if (this.flag.removed) return;
    if (!this.flag.alive) {
      this.flag = this.createFreshFlag();
    }
    this.guardFlag(true);
  }

  private updateFlagTimers(dt: number): void {
    if (this.flag.invulnMs > 0) {
      this.flag.invulnMs = Math.max(0, this.flag.invulnMs - dt);
    }
    const baseTx = FLAG_TILE_X - 1;
    const baseTy = FLAG_TILE_Y - 1;
    let maxRingTimer = 0;

    for (let ry = 0; ry < 4; ry++) {
      for (let rx = 0; rx < 4; rx++) {
        if (rx >= 1 && rx <= 2 && ry >= 1 && ry <= 2) continue;
        const idx = ry * 4 + rx;
        if (this.flag.ringTimers[idx] > 0) {
          this.flag.ringTimers[idx] -= dt;
          if (this.flag.ringTimers[idx] <= 0) {
            this.flag.ringTimers[idx] = 0;
            const tx = baseTx + rx;
            const ty = baseTy + ry;
            if (tx > 0 && tx < MAP_COLS - 1 && ty > 0 && ty < MAP_ROWS - 1) {
              this.map.set1(tx, ty, this.flag.savedRing[idx], false);
            }
          } else if (this.flag.ringTimers[idx] > maxRingTimer) {
            maxRingTimer = this.flag.ringTimers[idx];
          }
        }
      }
    }
    this.flag.guardTimerMs = maxRingTimer;
  }

  /**
   * Removes the Flag for the current stage (flagless mod arenas). A removed Flag is not drawn, blocks
   * nothing, cannot be hit or guarded, and its absence is not a lose condition. Reset on the next stage load.
   */
  removeFlag(): void {
    this.flag.alive = false;
    this.flag.removed = true;
    this.flag.invulnMs = 0;
  }

  /** Exact Flag destruction from 0x494338..0x4943c0: plays ExploseShort1/2, calls SetLife(0) on all players (dropping cookies) & sets lives = 0 */
  private destroyFlag(): void {
    if (!this.flag.alive) return;
    if (this.hooks.has('beforeFlagDestroy')) {
      const fdCtx = this.hooks.emit('beforeFlagDestroy', {
        engine: this,
        flag: this.flag,
        cancel: false,
      });
      if (fdCtx.cancel) return;
    }
    this.flag.alive = false;
    this.spawnFx('_B_48', this.flag.x + 16, this.flag.y + 16);
    this.playSfx(this.rng.random(2) === 0 ? 'ExploseShort1' : 'ExploseShort2');

    this.forEachActiveTank((tank, ft) => {
      if (tank.isPlayer) {
        this.killTankDirectly(tank, ft);
      }
    });
    for (const p of this.players) {
      if (p.joined) {
        p.lives = 0;
        p.respawnTimerMs = 0;
      }
    }
  }

  private updateEnemySpawner(dt: number): void {
    this.enemySpawnTimerMs -= dt;
    if (this.enemySpawnTimerMs > 0) return;

    if (this.enemyPool.length === 0) return;

    // Exact wave spawning from 0x4cbaf8..0x4cbbf5: ALWAYS roll waveSize=1..4 and add waveSize*1250ms, even when at cap!
    const waveSize = 1 + this.rng.random(4);
    this.enemySpawnTimerMs += waveSize * 1250;

    const activeEnemies = this.tanks.filter((t) => !t.isPlayer && !t.dead).length +
      this.flyingTanks.filter((ft) => !ft.tank.isPlayer && !ft.dead && !ft.wasDead).length;

    if (activeEnemies >= this.enemyAppearMax) {
      return;
    }

    let spawned = 0;
    const diffCfg = DIFFICULTIES[this.difficulty];

    // Exact 0x4981ea..0x498254: spawn on any open 2x2 tile along top row y=1 (x in 1..39), without tank overlap check
    const isTopClear = (tx: number): boolean => {
      for (let dy = 0; dy <= 1; dy++) {
        for (let dx = 0; dx <= 1; dx++) {
          if (this.map.get0(tx + dx, 1 + dy) >= 4) return false; // water
          if (this.map.get1(tx + dx, 1 + dy) >= 24) return false; // wall
        }
      }
      return true;
    };
    const findTopSpawn = (): { x: number; y: number } | null => {
      for (let tries = 0; tries < 200; tries++) {
        const tx = 1 + this.rng.random(39); // 1..39
        if (isTopClear(tx)) return { x: tx * TILE_SIZE, y: TILE_SIZE };
      }
      // Deterministic fallback scan across all 39 top-row slots (including cleared corners x=1 and x=39)
      for (let tx = 1; tx <= 39; tx++) {
        if (isTopClear(tx)) return { x: tx * TILE_SIZE, y: TILE_SIZE };
      }
      return null;
    };

    for (let i = 0; i < waveSize; i++) {
      if (this.enemyPool.length === 0) break;
      if (activeEnemies + spawned >= this.enemyAppearMax) break;

      const chosenPt = findTopSpawn();
      if (!chosenPt) break;

      // Exact 0x498190: pick uniformly among remaining distinct archetypes (random(24) retry)
      let archId = -1;
      let pickIdx = -1;
      for (let tries = 0; tries < 200; tries++) {
        const cand = this.rng.random(24);
        const idx = this.enemyPool.indexOf(cand);
        if (idx >= 0) {
          archId = cand;
          pickIdx = idx;
          break;
        }
      }
      if (pickIdx < 0) {
        pickIdx = 0;
        archId = this.enemyPool[0];
      }
      this.enemyPool.splice(pickIdx, 1);
      this.enemiesRemainingToSpawn = this.enemyPool.length;

      const enemy = createEnemyTank(archId, chosenPt.x, chosenPt.y, diffCfg, this.rng);
      this.tanks.push(enemy);
      if (this.hooks.has('onTankSpawn')) {
        this.hooks.emit('onTankSpawn', { engine: this, tank: enemy, isPlayer: false });
      }
      spawned++;
    }
  }

  spawnFx(spriteName: FxSpriteEntity['spriteName'], cx: number, cy: number): void {
    const size = spriteName === '_B_16' ? 16 : spriteName === '_B_48' ? 48 : 32;
    const durationMs = spriteName === '_B_16' ? 200 : spriteName === '_B_48' ? 320 : 240;
    this.fxSprites.push({
      id: allocId(),
      spriteName,
      x: cx - size / 2,
      y: cy - size / 2,
      ageMs: 0,
      durationMs,
      frames: 8,
      dead: false,
    });
  }

  spawnFloatingText(
    text: string,
    x: number,
    y: number,
    font: FloatingTextEntity['font'],
    payload?: FloatingTextPayload
  ): void {
    this.floatingTexts.push({
      id: allocId(),
      text,
      payload,
      x,
      y,
      vy: -24,
      font,
      ageMs: 0,
      durationMs: 1400,
      dead: false,
    });
  }

  private updateFxAndText(dt: number): void {
    const dtSec = dt / 1000;
    for (const fx of this.fxSprites) {
      fx.ageMs += dt;
      if (fx.ageMs >= fx.durationMs) fx.dead = true;
    }
    for (const ft of this.floatingTexts) {
      ft.ageMs += dt;
      ft.y += ft.vy * dtSec;
      if (ft.ageMs >= ft.durationMs) ft.dead = true;
    }
  }

  /** Exact Stage 6 StageOut transition (0x4ca03c..0x4ca36c): starts StageWin/StageLose music immediately,
   *  keeps playfield live for 3000ms (cookie pickup grace), then closes 4-quadrant curtain over 500ms + 500ms hold -> StageScore */
  enterStageOut(won: boolean): void {
    this.playSfx(won ? 'StageWin' : 'StageLose');
    this.stageOut = {
      won,
      timerMs: 0,
      durationMs: 4000,
      slideMode: this.rng.random(3) as 0 | 1 | 2,
    };
    this.setState('stage_out');
  }

  private checkStageOutcome(dt: number): void {
    if (this.hooks.has('checkStageOutcome')) {
      const outCtx = this.hooks.emit('checkStageOutcome', {
        engine: this,
        dt,
        outcome: 'none',
        handled: false,
      });
      if (outCtx.handled) {
        if (outCtx.outcome === 'win') {
          this.enterStageOut(true);
        } else if (outCtx.outcome === 'lose') {
          this.enterStageOut(false);
        }
        return;
      }
    }
    const anyPlayerAlive = this.players.some((p) => p.joined && p.lives > 0);
    const activeEnemies =
      this.tanks.filter((t) => !t.isPlayer && !t.dead).length +
      this.flyingTanks.filter((ft) => !ft.tank.isPlayer && !ft.dead).length;

    // Lose condition (0x4cbb05..0x4cbb68): Flag destroyed sets all player lives=0; wait 7000ms if credits>0, else 0ms!
    if ((!this.flag.alive && !this.flag.removed) || !anyPlayerAlive) {
      this.stageEndDelayMs += dt;
      const waitLimit = this.creditsLeft > 0 ? 7000 : 0;
      if (this.stageEndDelayMs >= waitLimit) {
        this.enterStageOut(false);
      }
      return;
    }

    // Win condition (0x4cbb8a..0x4cbbb7): No enemies left in pool or on field
    // Waits 3000ms per uncollected cookie on field, then enters stage_out (which gives another 3000ms live play + music + curtain animation!)
    if (this.enemyPool.length === 0 && activeEnemies === 0) {
      this.stageEndDelayMs += dt;
      const cookieGraceRemaining = this.cookies.length - Math.trunc(this.stageEndDelayMs / 3000);
      if (cookieGraceRemaining <= 0) {
        this.enterStageOut(true);
      }
      return;
    }

    this.stageEndDelayMs = 0;
  }

  /** Exact StageScore tally from 0x4c90b4..0x4c9800 & bonus callback 0x4cb660 (music already started in StageOut!) */
  private enterStageScore(won: boolean): void {
    // Exact TGeneral.StageEnd (0x4997d4..0x49986a): save loadout ONLY for players whose tank is currently alive
    // (ground or airborne); dead/respawning players reset to fresh defaults (plus MemoryOfSea if saved) for next stage!
    for (const p of this.players) {
      if (!p.joined || p.lives <= 0) continue;
      let aliveTank: TankEntity | null = null;
      this.forEachActiveTank((t) => {
        if (t.isPlayer && t.playerNum === p.playerNum) aliveTank = t;
      });
      if (aliveTank) {
        this.syncProfileFromTank(aliveTank);
      } else {
        this.applyFreshSpawnLoadout(p, false);
        this.applySavedMemory(p);
      }
    }

    const diffCfg = DIFFICULTIES[this.difficulty];
    const summaries: StageScoreSummary['players'] = [];

    for (const p of this.players) {
      const groupKills = new Array<number>(8).fill(0);
      for (let i = 0; i < 24; i++) {
        groupKills[STAGE_SCORE_GROUP[i]] += p.stageKills[i];
      }
      const rowScores: number[] = [];
      let totalKillPts = 0;
      for (let r = 0; r < 4; r++) {
        const rs = (groupKills[r * 2] + groupKills[r * 2 + 1]) * (r + 1);
        rowScores.push(rs);
        totalKillPts += rs;
      }
      summaries.push({
        playerNum: p.playerNum,
        joined: p.joined,
        name: p.name,
        groupKills,
        rowScores,
        totalKillPts,
        maxHits: p.maxHits,
        maxCombos: p.maxCombos,
        stageBonus: 0,
      });
    }

    if (won && this.scoringEnabled) {
      const p1 = summaries[0];
      const p2 = summaries[1];
      if (p1.joined && p2.joined) {
        if (p1.totalKillPts > p2.totalKillPts) {
          p1.stageBonus = diffCfg.enemyAmmoPct * 30;
        } else if (p2.totalKillPts > p1.totalKillPts) {
          p2.stageBonus = diffCfg.enemyAmmoPct * 30;
        } else if (p1.totalKillPts > 0) {
          p1.stageBonus = diffCfg.enemyAmmoPct * 10;
          p2.stageBonus = diffCfg.enemyAmmoPct * 10;
        }
      } else if (p1.joined && p1.totalKillPts > 0) {
        // Exact 0x4c977e..0x4c97df & 0x4cb6c2: 1P mode awards enemyAmmoPct * 10 (1000 on Normal)
        p1.stageBonus = diffCfg.enemyAmmoPct * 10;
      } else if (p2.joined && p2.totalKillPts > 0) {
        p2.stageBonus = diffCfg.enemyAmmoPct * 10;
      }
    }

    this.stageAdvanceDeferred = false;
    this.stageScore = {
      won,
      timerMs: 0,
      durationMs: won ? 6000 : 4000,
      players: summaries,
      bonusAwarded: false,
    };
    this.setState('stage_score');
  }

  private updateStageScore(dt: number, p1Input: PlayerInputState, p2Input: PlayerInputState): void {
    const ss = this.stageScore;
    if (!ss) return;

    ss.timerMs += dt;
    if (!ss.bonusAwarded && ss.timerMs >= 1600) {
      ss.bonusAwarded = true;
      for (let i = 0; i < 2; i++) {
        const bonus = ss.players[i].stageBonus;
        if (bonus > 0) {
          this.addScore(this.players[i], bonus);
          this.playSfx('Reware');
        }
      }
    }

    const anyFire = p1Input.fireNormal || p1Input.fireSpecial || p2Input.fireNormal || p2Input.fireSpecial;
    const skip = ss.timerMs >= 1800 && anyFire;
    if (ss.timerMs >= ss.durationMs || skip) {
      if (ss.won) {
        if (this.stageAdvanceDeferred) return;
        if (this.hooks.has('beforeStageAdvance')) {
          const advCtx = this.hooks.emit('beforeStageAdvance', {
            engine: this,
            won: true,
            nextStageIndex: this.stageIndex + 1,
            nextStageNumber: this.stageNumber + 1,
            cancel: false,
          });
          if (advCtx.cancel) {
            this.stageAdvanceDeferred = true;
            return;
          }
        }
        this.advanceToNextStage();
      } else {
        this.setState('game_over');
      }
    }
  }

  recordHighScores(): void {
    for (const p of this.players) {
      if (!p.joined || p.score <= 0) continue;
      this.highScores.push({
        name: p.name,
        score: p.score,
        stage: this.stageNumber,
        difficulty: this.difficulty,
      });
    }
    this.highScores.sort((a, b) => b.score - a.score);
    this.highScores = this.highScores.slice(0, 10);
  }

  /** Returns a deep-cloned copy of a mod's pre-stage state snapshot, if one was captured before the current stage. */
  getStageStartModData<T>(modId: string): T | null {
    const raw = this.stageStartSnapshot?.modData?.[modId];
    return raw !== undefined ? (JSON.parse(JSON.stringify(raw)) as T) : null;
  }

  /** Requests the host shell to persist an auto-save snapshot (e.g. between Roguelike DAG nodes) */
  requestAutoSave(): void {
    this.callbacks.onAutoSaveRequest?.();
  }

  exportSaveSlot(battleName?: string): SaveSlotData {
    // Sync active tanks (including airborne players) into profiles first
    this.forEachActiveTank((t) => {
      if (t.isPlayer) this.syncProfileFromTank(t);
    });
    const hasModData = Object.keys(this.modData).length > 0;
    const slot: SaveSlotData = {
      savedAt: new Date().toLocaleString(),
      battleId: this.battleId,
      battleName,
      stageIndex: this.stageIndex,
      stageNumber: this.stageNumber,
      unlockedStages: Array.from(this.unlockedStages).sort((a, b) => a - b),
      difficulty: this.difficulty,
      creditsLeft: this.creditsLeft,
      twoPlayerMode: this.twoPlayerMode,
      randomStages: this.battleMode === 'random' || this.battleMode === 'roguelike' || this.options.randomStages,
      players: [
        JSON.parse(JSON.stringify(this.players[0])),
        JSON.parse(JSON.stringify(this.players[1])),
      ],
      ...(hasModData ? { modData: JSON.parse(JSON.stringify(this.modData)) } : {}),
    };
    if (this.hooks.has('onExportSave')) {
      this.hooks.emit('onExportSave', { engine: this, slot });
    }
    return slot;
  }

  loadSaveSlot(slot: SaveSlotData): void {
    this.battleId = slot.battleId ?? OFFICIAL_BATTLE_ID;
    this.stageIndex = slot.stageIndex;
    this.stageNumber = slot.stageNumber;
    this.unlockedStages = new Set<number>(
      Array.isArray(slot.unlockedStages) && slot.unlockedStages.length > 0
        ? slot.unlockedStages
        : [slot.stageIndex]
    );
    this.difficulty = slot.difficulty;
    this.creditsLeft = slot.creditsLeft;
    this.twoPlayerMode = slot.twoPlayerMode;
    this.options.randomStages = Boolean(slot.randomStages || this.battleMode === 'random' || this.battleMode === 'roguelike');
    this.hasActiveRun = true;
    this.players = [
      JSON.parse(JSON.stringify(slot.players[0])),
      JSON.parse(JSON.stringify(slot.players[1])),
    ];
    this.modData = slot.modData ? JSON.parse(JSON.stringify(slot.modData)) : {};
    this.simulationHeld = false;
    this.paused = false;
    let cancelBeginStage = false;
    if (this.hooks.has('onLoadSave')) {
      const loadCtx = this.hooks.emit('onLoadSave', { engine: this, slot, cancelBeginStage: false });
      cancelBeginStage = Boolean(loadCtx.cancelBeginStage);
    }
    if (!cancelBeginStage) {
      this.beginStage();
    }
  }
}
