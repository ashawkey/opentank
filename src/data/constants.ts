// Exact reverse-engineered constants and lookup tables from 决战坦克 v1.2.2 (Tank.exe)

export const SCREEN_WIDTH = 640;
export const SCREEN_HEIGHT = 480;
export const TILE_SIZE = 16;

// Playable map is 40x30 tiles (640x480), padded with a 1-tile indestructible border (0x40)
// So internal map grid is 42x32, playable indices are x: 1..40, y: 1..30,
// and world coordinates have origin (-16, -16) relative to screen (0, 0).
export const MAP_COLS = 42;
export const MAP_ROWS = 32;
export const PLAY_COLS = 40;
export const PLAY_ROWS = 30;
export const TILE_BORDER = 0x40;

export const FIXED_TICK_MS = 20; // 50 Hz fixed simulation timestep

// Direction enum matching Tank.exe: 0=Up, 1=Right, 2=Down, 3=Left
export const enum Direction {
  Up = 0,
  Right = 1,
  Down = 2,
  Left = 3,
}

export const DIR_DX = [0, 1, 0, -1] as const;
export const DIR_DY = [-1, 0, 1, 0] as const;

// Weapons: 0=Normal, 1=Rapid, 2=Fire, 3=AP (Armor), 4=Explose, 5=Mine
export const enum WeaponType {
  Normal = 0,
  Rapid = 1,
  Fire = 2,
  Armor = 3,
  Explose = 4,
  Mine = 5,
}

export const WEAPON_NAMES = [
  'Normal',
  'Rapid',
  'Fire',
  'AP Gun',
  'Explose',
  'Mine',
] as const;

// Auxiliary Items: 0=None, 1=AmphiTank, 2=AntiSkid, 3=ShieldOfMoon, 4=MemoryOfSea
export const enum AuxItem {
  None = 0,
  AmphiTank = 1,
  AntiSkid = 2,
  ShieldOfMoon = 3,
  MemoryOfSea = 4,
}

export const AUX_NAMES = [
  'None',
  'AmphiTank',
  'AntiSkid',
  'Shield of Moon',
  'Memory of Sea',
] as const;

// GameSpeed table at 0x4d3c58 (divided by 75 in main loop)
export const GAME_SPEED_TABLE = [83, 100, 117, 133, 150] as const;

// 6 Difficulties from 0x4d2860 (8 x Int32 each)
export interface DifficultyConfig {
  id: number;
  name: string;
  seekFlagPct: number;       // +0x00: % chance enemy seeks flag
  enemyAmmoPct: number;      // +0x04: % enemy ammo & StageScore reward scaling
  enemyCountPct: number;     // +0x08: % multiplier for stage enemy counts
  maxAppearPct: number;      // +0x0C: % multiplier for max concurrent enemies
  aiDecisionPeriod: number;  // +0x10: base AI period in 25Hz ticks (red = this, non-red = trunc(this*3/2))
  enemyPowerBonus: number;   // +0x14: added to enemy power level
  enemySpeedBonus: number;   // +0x18: added to enemy speed level
  fireDelayBonus: number;    // +0x1C: special-attack burst countdown start offset (start = 6 + this, i.e. 4..9 in 0x49506c)
}

export const DIFFICULTIES: readonly DifficultyConfig[] = [
  { id: 0, name: 'Very Easy', seekFlagPct: 20, enemyAmmoPct: 33,  enemyCountPct: 50,  maxAppearPct: 67,  aiDecisionPeriod: 80, enemyPowerBonus: -1, enemySpeedBonus: -1, fireDelayBonus: -2 },
  { id: 1, name: 'Easy',      seekFlagPct: 35, enemyAmmoPct: 66,  enemyCountPct: 75,  maxAppearPct: 83,  aiDecisionPeriod: 65, enemyPowerBonus: 0,  enemySpeedBonus: -1, fireDelayBonus: -1 },
  { id: 2, name: 'Normal',    seekFlagPct: 50, enemyAmmoPct: 100, enemyCountPct: 100, maxAppearPct: 100, aiDecisionPeriod: 50, enemyPowerBonus: 0,  enemySpeedBonus: 0,  fireDelayBonus: 0  },
  { id: 3, name: 'Hard',      seekFlagPct: 65, enemyAmmoPct: 150, enemyCountPct: 125, maxAppearPct: 117, aiDecisionPeriod: 40, enemyPowerBonus: 0,  enemySpeedBonus: 1,  fireDelayBonus: 1  },
  { id: 4, name: 'Evil',      seekFlagPct: 75, enemyAmmoPct: 200, enemyCountPct: 150, maxAppearPct: 133, aiDecisionPeriod: 32, enemyPowerBonus: 1,  enemySpeedBonus: 1,  fireDelayBonus: 2  },
  { id: 5, name: 'Hell',      seekFlagPct: 85, enemyAmmoPct: 250, enemyCountPct: 175, maxAppearPct: 150, aiDecisionPeriod: 25, enemyPowerBonus: 1,  enemySpeedBonus: 1,  fireDelayBonus: 3  },
];

// Extra life score thresholds from 0x4d2920 (multiplied by 10,000)
export const EXTRA_LIFE_THRESHOLDS = [
  10000, 30000, 60000, 100000, 200000, 500000,
  1000000, 1500000, 2000000, 2500000, 3000000, 3500000, 4000000, 4500000, 5000000,
  6000000, 7000000, 8000000, 9000000, 10000000,
] as const;

// 24 Enemy Archetypes from 0x4d2a30..0x4d2c10
export interface EnemyArchetype {
  id: number;          // 0..23
  spriteCol: number;   // id + 4 (in Tank.png, 0..3 are players)
  isRed: boolean;      // odd id -> drops cookie on death & has 2x ammo
  armor: number;       // 0x4d2a30
  speedLvl: number;    // 0x4d2a90
  powerLvl: number;    // 0x4d2af0
  auxItem: AuxItem;    // 0x4d2b50
  scoreGroup: number;  // 0x4d2bb0 (0..7 for StageScore 4x2 grid)
  weapon: WeaponType;  // 0x4d2c10[id >> 2]
}

const ENEMY_ARMOR     = [1,1,1,1, 1,1,2,2, 2,2,3,3, 5,5,6,6, 3,3,4,4, 2,2,2,2];
const ENEMY_SPEED_LVL = [-1,-1,0,0, 1,1,2,2, -1,-1,0,0, -4,-3,-4,-3, -1,-1,-2,-2, -1,-1,0,0];
const ENEMY_POWER_LVL = [0,1,1,2, 0,1,2,3, 0,1,2,3, 0,1,1,2, 0,1,2,3, 0,1,1,2];
const ENEMY_AUX       = [0,1,0,3, 0,2,0,4, 0,0,0,3, 0,0,0,1, 0,1,0,2, 0,2,0,4];
export const STAGE_SCORE_GROUP = [0,0,1,1, 2,2,2,2, 5,5,5,5, 6,6,7,7, 4,4,4,4, 3,3,3,3] as const;

export const ENEMY_ARCHETYPES: readonly EnemyArchetype[] = Array.from({ length: 24 }, (_, id) => ({
  id,
  spriteCol: id + 4,
  isRed: (id & 1) === 1,
  armor: ENEMY_ARMOR[id],
  speedLvl: ENEMY_SPEED_LVL[id],
  powerLvl: ENEMY_POWER_LVL[id],
  auxItem: ENEMY_AUX[id] as AuxItem,
  scoreGroup: STAGE_SCORE_GROUP[id],
  weapon: (id >> 2) as WeaponType,
}));

// 6 Weapons data from 0x4d2c18..0x4d2cd8
export interface WeaponSpec {
  id: WeaponType;
  name: string;
  ammoBase: number;        // 0x4d2c18 (max = 5 * ammoBase)
  baseLife: number;        // 0x4d2c30
  initSpeed: number;       // 0x4d2c48 (px/ms = speed / 30000)
  accelPerSec: number;     // 0x4d2c60
  maxSpeed: number;        // 0x4d2c78
  lifetimeMs: number;      // 0x4d2c90
  slotCost: number;        // 0x4d2ca8 (tank max slots = 24 + powerLevel * 8)
  cooldownBase: number;    // 0x4d2cc0 (cooldown = cooldownBase * (6 - speedLevel))
  deathAnimSprite: string | null; // 0x4d2cd8: 6=_B_16, 7=_B_32A, 8=_B_32B, -1=none
  spriteName: string;
  sfxName: string;
}

export const WEAPONS: readonly WeaponSpec[] = [
  { id: WeaponType.Normal,  name: 'Normal',  ammoBase: 1000, baseLife: 1, initSpeed: 7000,  accelPerSec: -500,  maxSpeed: 7000,  lifetimeMs: 1800, slotCost: 8,  cooldownBase: 125, deathAnimSprite: '_B_16',  spriteName: 'B_Normal',  sfxName: 'S_Normal' },
  { id: WeaponType.Rapid,   name: 'Rapid',   ammoBase: 50,   baseLife: 1, initSpeed: 10000, accelPerSec: -750,  maxSpeed: 10000, lifetimeMs: 2750, slotCost: 4,  cooldownBase: 75,  deathAnimSprite: '_B_16',  spriteName: 'B_Repid',   sfxName: 'S_Rapid' },
  { id: WeaponType.Fire,    name: 'Fire',    ammoBase: 30,   baseLife: 1, initSpeed: 7000,  accelPerSec: -1500, maxSpeed: 7000,  lifetimeMs: 1200, slotCost: 8,  cooldownBase: 180, deathAnimSprite: '_B_32A', spriteName: 'B_Fire',    sfxName: 'S_Fire' },
  { id: WeaponType.Armor,   name: 'AP Gun',  ammoBase: 10,   baseLife: 8, initSpeed: 2500,  accelPerSec: 7500,  maxSpeed: 7500,  lifetimeMs: 2750, slotCost: 16, cooldownBase: 400, deathAnimSprite: '_B_32B', spriteName: 'B_Armor',   sfxName: 'S_Armor' },
  { id: WeaponType.Explose, name: 'Explose', ammoBase: 20,   baseLife: 1, initSpeed: 4000,  accelPerSec: 8000,  maxSpeed: 8000,  lifetimeMs: 2750, slotCost: 12, cooldownBase: 300, deathAnimSprite: '_B_32B', spriteName: 'B_Explose', sfxName: 'S_Explose' },
  { id: WeaponType.Mine,    name: 'Mine',    ammoBase: 15,   baseLife: 3, initSpeed: 0,     accelPerSec: 0,     maxSpeed: 0,     lifetimeMs: 0,    slotCost: 0,  cooldownBase: 350, deathAnimSprite: null,     spriteName: 'B_Mine',    sfxName: 'S_Mine' },
];

// Tank speed tables (0x4d2cf0 player 0..3; 0x4d2d00 enemy -4..+4 centered at index 4)
export const PLAYER_SPEED_TABLE = [1000, 1260, 1588, 2000] as const;
export const ENEMY_SPEED_TABLE = [150, 216, 300, 432, 600, 864, 1200, 1728, 2400] as const;

export function getTankMaxSpeed(isPlayer: boolean, speedLvl: number, slowed: boolean): number {
  let raw: number;
  if (isPlayer) {
    const idx = Math.max(0, Math.min(3, speedLvl));
    raw = PLAYER_SPEED_TABLE[idx];
  } else {
    const idx = Math.max(0, Math.min(8, speedLvl + 4));
    raw = ENEMY_SPEED_TABLE[idx];
  }
  let maxSpd = Math.trunc((raw * 650) / 1000);
  if (slowed) maxSpd = Math.trunc(maxSpd / 4);
  return maxSpd;
}

export function getTankAccel(isPlayer: boolean, speedLvl: number): number {
  const raw = isPlayer
    ? PLAYER_SPEED_TABLE[Math.max(0, Math.min(3, speedLvl))]
    : ENEMY_SPEED_TABLE[Math.max(0, Math.min(8, speedLvl + 4))];
  return Math.trunc((raw * 60) / 1000);
}

// Half-brick destruction lookup table at 0x4d2d94: [bulletDir 0..3][halfKind 0..3]
// halfKind = (tile - 28) >> 1: 0=Top(28..29), 1=Bottom(30..31), 2=Left(32..33), 3=Right(34..35)
// Result: -1 (destroyed) or quarter-brick tile 36(TL), 37(BL), 38(TR), 39(BR)
export const HALF_BRICK_DESTROY: readonly (readonly number[])[] = [
  [-1, 37, -1, 36], // Dir 0 (Up)
  [37, -1, 38, -1], // Dir 1 (Right)
  [-1, 38, -1, 39], // Dir 2 (Down)
  [36, -1, 39, -1], // Dir 3 (Left)
];

// Explosion visual quadrant shape lookup at 0x4d2e48 (16 entries from 4 sub-cell intensity bits)
export const EXPLOSE_SHAPE_TABLE = [
  -1, 8, 6, 7, 2, 5, 4, 4, 0, 4, 3, 4, 1, 4, 4, 4,
] as const;

// Hidden treasure cookie IDs at 0x4d4064: bit 0 -> Cookie 4, bit 1 -> Cookie 18
export const HIDDEN_TREASURE_COOKIES = [4, 18] as const;

// Staggered bullet perpendicular offset tables from 0x4d2d24 and 0x4d2d44 (indexed by shotCounter & 7)
export const SHOT_OFFSET_LV2 = [0, 1, 0, -1, 0, 1, 0, -1] as const;
export const SHOT_OFFSET_LV3 = [0, 1, 2, 1, 0, -1, -2, -1] as const;

// 12 Chebyshev-distance-2 mine placement offsets from 0x4d29d0 & search order from 0x4d2d64
export const MINE_PLACE_OFFSETS: readonly (readonly [number, number])[] = [
  [0, -2], [1, -2], [2, -1], [2, 0], [2, 1], [1, 2],
  [0, 2], [-1, 2], [-2, 1], [-2, 0], [-2, -1], [-1, -2],
];
export const MINE_SEARCH_ORDER = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6] as const;

// All 25 Cookies (0..24) matching exact Cookie.png indices & 0x4d2de4 string table
export const enum CookieType {
  SpeedUp = 0,          // 'Speed Up'
  ArmorUp = 1,          // 'Armor Up'
  PowerUp = 2,          // 'Power Up'
  LevelUp = 3,          // 'LEVEL UP' (Star: +1 Speed, +1 Power, +1 Armor)
  MaxSpeedPower = 4,    // 'MAX Speed & Power' (Hidden treasure 0)
  AmphiTank = 5,        // '[ AmphiTank ]'
  AntiSkid = 6,         // '[ AntiSkid ]'
  ShieldOfMoon = 7,     // '[ Shield of Moon ]'
  MemoryOfSea = 8,      // '[ Memory of Sea ]'
  Score200 = 9,         // '+ 200'
  Score500 = 10,        // '+ 500'
  Score1000 = 11,       // '+1000'
  Score2000 = 12,       // '+2000'
  Helmet = 13,          // 'Who PA Who' (Invulnerability / Enemy Shield)
  FlagGuard = 14,       // 'Flag On Guard'
  HoldEnemy = 15,       // 'Hold Enemy'
  Bomb = 16,            // 'Bomb !!'
  ExtraLife = 17,       // '+1 UP !!!'
  MaxCaissonArmor = 18, // 'MAX Caisson & Armor' (Hidden treasure 1)
  Caisson = 19,         // 'Caisson' (+1x ammo for current special weapon)
  WeaponRapid = 20,     // '[ Rapid Gun ]'
  WeaponFire = 21,      // '[ Fire Gun ]'
  WeaponArmor = 22,     // '[ AP Gun ]'
  WeaponExplose = 23,   // '[ Explosion Gun ]'
  WeaponMine = 24,      // '[ Mine ]'
}

export const COOKIE_NAMES: readonly string[] = [
  'Speed Up',
  'Armor Up',
  'Power Up',
  'LEVEL UP',
  'MAX Speed & Power',
  '[ AmphiTank ]',
  '[ AntiSkid ]',
  '[ Shield of Moon ]',
  '[ Memory of Sea ]',
  '+ 200',
  '+ 500',
  '+1000',
  '+2000',
  'Who PA Who',
  'Flag On Guard',
  'Hold Enemy',
  'Bomb !!',
  '+1 UP !!!',
  'MAX Caisson & Armor',
  'Caisson',
  '[ Rapid Gun ]',
  '[ Fire Gun ]',
  '[ AP Gun ]',
  '[ Explosion Gun ]',
  '[ Mine ]',
];

// Exact HUD coordinates verified from Tank.exe (0x4980ee..0x498168 & 0x49931d..0x4994b8)
export const HUD_LAYOUT = {
  enemyX: 288,
  enemyY: 10,
  creditX: 288,
  creditY: 454,
  p1BaseX: 12,
  p2BaseX: 506,
  scoreY: 10,
  livesY: 38,
  comboY: 66,
  armorY: 418,
  weaponOffsetX: 72,
  weaponY: 418,
  speedY: 446,
  powerOffsetX: 48,
  powerY: 446,
  auxOffsetX: 96,
  auxY: 446,
} as const;

// Flag coordinates in 1-indexed padded 42x32 grid: x=20..21, y=29..30 (32x32 px at world 320, 464 -> screen 304, 448)
export const FLAG_TILE_X = 20;
export const FLAG_TILE_Y = 29;

// Player spawn positions (in padded 42x32 tile coords -> pixel = tile * 16)
// Cleared regions in 0x4c9ae5: P1 at x=17, y=29 (17..18, 29..30), P2 at x=23, y=29 (23..24, 29..30)
export const P1_SPAWN_X = 17 * 16;
export const P1_SPAWN_Y = 29 * 16;
export const P2_SPAWN_X = 23 * 16;
export const P2_SPAWN_Y = 29 * 16;

// Enemy spawn points (3 top points: left x=1,y=1; right x=39,y=1; center x=20,y=1)
export const ENEMY_SPAWN_POINTS = [
  { x: 1 * 16, y: 1 * 16 },
  { x: 39 * 16, y: 1 * 16 },
  { x: 20 * 16, y: 1 * 16 },
] as const;
