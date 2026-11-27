/**
 * Iron Protocol (Roguelike Mod) Headless Balance Simulation Harness
 * Run with: npx vite-node scripts/balanceSim.ts
 *
 * Uses the real deterministic 50Hz GameEngine + ironProtocolMod with a tactical Player AI bot
 * to evaluate:
 *  (1) Overpowered / easy-to-assemble steamroll builds
 *  (2) Boss difficulty & fairness across all 8 Act Bosses
 *  (3) Chassis & Main Gun balance across levels
 *  (4) Individual Relic A/B impact (identifying dead, weak, or negative-EV relics)
 */

import {
  AuxItem,
  CookieType,
  DIR_DX,
  DIR_DY,
  Direction,
  FIXED_TICK_MS,
  FLAG_TILE_X,
  FLAG_TILE_Y,
  MAP_COLS,
  MAP_ROWS,
  TILE_SIZE,
  WeaponType,
} from '../src/data/constants';
import { BattleManager, ROGUELIKE_BATTLE_ID } from '../src/data/battleManager';
import { resetEntityIdCounter, TankEntity } from '../src/engine/entities';
import { GameEngine, PlayerInputState } from '../src/engine/gameEngine';
import { emptyInput } from '../src/input/inputManager';
import { ModHost } from '../src/mods/modHost';
import { ironProtocolMod, ironProtocolTestOptions, ROGUELIKE_MOD_ID } from '../src/mods/builtin/roguelike';
import { BOSS_LIST } from '../src/mods/builtin/roguelike/content/bosses';
import { CHASSIS_LIST } from '../src/mods/builtin/roguelike/content/chassis';
import { MAIN_GUNS } from '../src/mods/builtin/roguelike/content/weapons';
import { RELICS } from '../src/mods/builtin/roguelike/content/relics';
import { generateSectorMap } from '../src/mods/builtin/roguelike/core/runDirector';
import {
  createFreshRunState,
  createPlayerBuildFromChassis,
  getRunState,
  grantRelicToBuild,
  hasRelic,
  syncBuildCapacities,
} from '../src/mods/builtin/roguelike/state';
import type { ChassisId, MainGunId, NodeType, RunState } from '../src/mods/builtin/roguelike/types';

ironProtocolTestOptions.quickStart = true;

// ---------------------------------------------------------------------------
// Build Spec & Simulation Config
// ---------------------------------------------------------------------------

interface BuildSpec {
  label: string;
  chassisId?: ChassisId;
  mainGun?: MainGunId;
  mainLevel?: number;
  subWeapon?: WeaponType;
  subLevel?: number;
  relics?: string[];
  hullOverride?: number;
}

interface BattleSpec {
  act: number;
  floor: number;
  nodeType: NodeType;
  bossId?: string;
  protocol?: number;
  difficulty?: number;
  maxSeconds?: number;
}

interface BattleResult {
  won: boolean;
  timeout: boolean;
  seconds: number;
  hullStart: number;
  hullEnd: number;
  hullLost: number;
  baseLost: number;
  kills: number;
  damageDealt: number;
  goldEarned: number;
}

// ---------------------------------------------------------------------------
// Tactical Player AI Bot
// ---------------------------------------------------------------------------

interface BotMemory {
  bfsTick: number;
  bfsTargetKey: number;
  bfsField: Int32Array | null;
  preferredRangePx: number;
  latchDir: Direction | null;
  latchTicks: number;
}

function createBotMemory(mainGun: MainGunId): BotMemory {
  const preferredRangePx =
    mainGun === 'scatter' ? 4.5 * TILE_SIZE
    : mainGun === 'railgun' ? 16 * TILE_SIZE
    : mainGun === 'gatling' ? 8 * TILE_SIZE
    : 11 * TILE_SIZE;
  return {
    bfsTick: -999,
    bfsTargetKey: -1,
    bfsField: null,
    preferredRangePx,
    latchDir: null,
    latchTicks: 0,
  };
}

function setMoveDir(inp: PlayerInputState, dir: Direction | null): void {
  if (dir === Direction.Up) inp.up = true;
  else if (dir === Direction.Right) inp.right = true;
  else if (dir === Direction.Down) inp.down = true;
  else if (dir === Direction.Left) inp.left = true;
}

function isTilePassable2x2(engine: GameEngine, tx: number, ty: number, hasAmphi: boolean): number {
  if (tx < 1 || ty < 1 || tx > MAP_COLS - 3 || ty > MAP_ROWS - 3) return -1;
  let brick = false;
  for (let oy = 0; oy <= 1; oy++) {
    for (let ox = 0; ox <= 1; ox++) {
      const t1 = engine.map.get1(tx + ox, ty + oy);
      const t0 = engine.map.get0(tx + ox, ty + oy);
      if (t1 >= 56) return -1; // iron / crystal / border
      if (t1 >= 40) return -1; // concrete
      if (!hasAmphi && t0 >= 4 && t0 <= 7) return -1; // water
      if (t1 >= 24) brick = true;
    }
  }
  return brick ? 5 : 1;
}

function computeBfsToFiringLane(
  engine: GameEngine,
  goalTx: number,
  goalTy: number,
  hasAmphi: boolean,
  minTiles: number,
  maxTiles: number,
  avoidDir: Direction | null
): Int32Array {
  const UNREACH = 1 << 28;
  const field = new Int32Array(MAP_COLS * MAP_ROWS).fill(UNREACH);
  const buckets: number[][] = [[]];

  // Seed all passable tiles that have clear cardinal line-of-sight to (goalTx, goalTy)
  for (let d = 0; d < 4; d++) {
    // If target has frontal ShieldOfMoon facing `avoidDir`, don't seed the lane directly in front of its shield
    if (avoidDir !== null && d === avoidDir) continue;
    for (let step = 1; step <= maxTiles; step++) {
      const tx = goalTx + DIR_DX[d] * step;
      const ty = goalTy + DIR_DY[d] * step;
      if (tx < 1 || ty < 1 || tx > MAP_COLS - 3 || ty > MAP_ROWS - 3) break;
      // Stop ray at concrete/iron/crystal (cannot shoot through)
      const t1a = engine.map.get1(tx, ty);
      const t1b = engine.map.get1(tx + 1, ty + 1);
      if (t1a >= 40 || t1b >= 40) break;
      if (step < minTiles) continue;
      const cost = isTilePassable2x2(engine, tx, ty, hasAmphi);
      if (cost === 1) {
        const key = ty * MAP_COLS + tx;
        if (field[key] > 0) {
          field[key] = 0;
          buckets[0].push(key);
        }
      }
    }
  }

  // Fallback: seed goal itself if no open firing lane found
  if (buckets[0].length === 0) {
    const gtx = Math.max(1, Math.min(MAP_COLS - 3, goalTx));
    const gty = Math.max(1, Math.min(MAP_ROWS - 3, goalTy));
    const startKey = gty * MAP_COLS + gtx;
    field[startKey] = 0;
    buckets[0].push(startKey);
  }

  for (let d = 0; d < buckets.length; d++) {
    const b = buckets[d];
    if (!b) continue;
    for (let i = 0; i < b.length; i++) {
      const idx = b[i];
      if (field[idx] !== d) continue;
      const cx = idx % MAP_COLS;
      const cy = (idx - cx) / MAP_COLS;
      for (let dir = 0; dir < 4; dir++) {
        const nx = cx + DIR_DX[dir];
        const ny = cy + DIR_DY[dir];
        const cost = isTilePassable2x2(engine, nx, ny, hasAmphi);
        if (cost < 0) continue;
        const nIdx = ny * MAP_COLS + nx;
        const nd = d + cost;
        if (nd < field[nIdx]) {
          field[nIdx] = nd;
          (buckets[nd] ??= []).push(nIdx);
        }
      }
    }
  }
  return field;
}

function canStepDir(engine: GameEngine, tank: TankEntity, dir: Direction, hasAmphi: boolean, hasAntiSkid: boolean, fireProof: boolean, ignoreFire = false): boolean {
  const tx = Math.round(tank.x / TILE_SIZE) + DIR_DX[dir];
  const ty = Math.round(tank.y / TILE_SIZE) + DIR_DY[dir];
  if (isTilePassable2x2(engine, tx, ty, hasAmphi) < 0) return false;
  if (!hasAntiSkid) {
    const cx = tx * TILE_SIZE + 16;
    const cy = ty * TILE_SIZE + 16;
    for (const m of engine.mines) {
      if (!m.dead && m.team === 0 && Math.hypot(m.x + 8 - cx, m.y + 8 - cy) < 24) return false;
    }
  }
  if (!fireProof && !ignoreFire) {
    for (const f of engine.fires) {
      if (!f.dead && Math.abs(f.tileX - tx) <= 1 && Math.abs(f.tileY - ty) <= 1) return false;
    }
  }
  return true;
}

function hasBrickAhead(engine: GameEngine, tank: TankEntity, dir: Direction): boolean {
  const tx = Math.round(tank.x / TILE_SIZE) + DIR_DX[dir];
  const ty = Math.round(tank.y / TILE_SIZE) + DIR_DY[dir];
  for (let oy = 0; oy <= 1; oy++) {
    for (let ox = 0; ox <= 1; ox++) {
      const t1 = engine.map.get1(tx + ox, ty + oy);
      if (t1 >= 24 && t1 < 40) return true;
    }
  }
  return false;
}

function hasHardWallBetween(engine: GameEngine, x1: number, y1: number, x2: number, y2: number): boolean {
  const dist = Math.hypot(x2 - x1, y2 - y1);
  const steps = Math.max(1, Math.floor(dist / TILE_SIZE));
  for (let i = 1; i < steps - 1; i++) {
    const px = x1 + ((x2 - x1) * i) / steps;
    const py = y1 + ((y2 - y1) * i) / steps;
    const tx = Math.floor(px / TILE_SIZE);
    const ty = Math.floor(py / TILE_SIZE);
    const t1 = engine.map.get1(tx, ty);
    if (t1 >= 40) return true; // concrete/iron/crystal blocks normal shells
  }
  return false;
}

function computeBotInput(engine: GameEngine, run: RunState, mem: BotMemory): PlayerInputState {
  const inp = emptyInput();
  const pt = engine.tanks.find((t) => t.isPlayer && t.playerNum === 1 && !t.dead);
  if (!pt || pt.spawnAnimMs > 0 || engine.state !== 'playing') return inp;

  const b = run.players['1'];
  const px = pt.x + 16;
  const py = pt.y + 16;
  const hasAmphi = b.auxCores.includes(AuxItem.AmphiTank);
  const hasAntiSkid = b.auxCores.includes(AuxItem.AntiSkid);
  const fireProof = b.chassisId === 'pyromancer' || hasRelic(b, 'asbestos_plating');

  const pickBestOpenDir = (prefs: Direction[]): Direction | null => {
    for (const d of prefs) {
      if (canStepDir(engine, pt, d, hasAmphi, hasAntiSkid, fireProof)) return d;
    }
    for (let d = 0; d < 4; d++) {
      if (canStepDir(engine, pt, d as Direction, hasAmphi, hasAntiSkid, fireProof)) return d as Direction;
    }
    return null;
  };

  // Opportunistic firing: if ANY enemy or pylon is straight ahead of our barrel with no hard wall, shoot!
  const checkLineOfFire = (): boolean => {
    const fdx = DIR_DX[pt.dir];
    const fdy = DIR_DY[pt.dir];
    for (const e of engine.tanks) {
      if (e.isPlayer || e.dead || e.spawnAnimMs > 0) continue;
      const ex = e.x + 16;
      const ey = e.y + 16;
      const along = (ex - px) * fdx + (ey - py) * fdy;
      const perp = fdx !== 0 ? Math.abs(ey - py) : Math.abs(ex - px);
      if (along > 0 && along <= 380 && perp <= 18 && !hasHardWallBetween(engine, px, py, ex, ey)) {
        return true;
      }
    }
    return false;
  };

  // 0. Honor active escape/dodge latch so the tank commits to moving 2+ tiles instead of 1px jitter
  if (mem.latchTicks > 0 && mem.latchDir !== null) {
    mem.latchTicks--;
    if (canStepDir(engine, pt, mem.latchDir, hasAmphi, hasAntiSkid, fireProof, true)) {
      setMoveDir(inp, mem.latchDir);
      if (checkLineOfFire()) inp.fireNormal = true;
      return inp;
    }
    mem.latchTicks = 0;
  }

  // 1. Dodge telegraphed blasts (airstrikes, volatile deaths)
  for (const bl of run.blasts) {
    if (bl.team === 1) continue;
    const dx = px - bl.x;
    const dy = py - bl.y;
    const d = Math.hypot(dx, dy);
    if (d < bl.radiusPx + 24) {
      const horiz: Direction = dx >= 0 ? Direction.Right : Direction.Left;
      const vert: Direction = dy >= 0 ? Direction.Down : Direction.Up;
      const move = pickBestOpenDir(Math.abs(dx) >= Math.abs(dy) ? [horiz, vert] : [vert, horiz]);
      mem.latchDir = move;
      mem.latchTicks = 12;
      setMoveDir(inp, move);
      return inp;
    }
  }

  // 2. Dodge boss sniper lasers
  for (const ls of run.lasers) {
    const horiz = ls.dir === Direction.Left || ls.dir === Direction.Right;
    if (horiz && Math.abs(py - ls.y) < 30) {
      setMoveDir(inp, pickBestOpenDir(py >= ls.y ? [Direction.Down, Direction.Up] : [Direction.Up, Direction.Down]));
      return inp;
    }
    if (!horiz && Math.abs(px - ls.x) < 30) {
      setMoveDir(inp, pickBestOpenDir(px >= ls.x ? [Direction.Right, Direction.Left] : [Direction.Left, Direction.Right]));
      return inp;
    }
  }

  // 3. Dodge incoming enemy bullets (react within 96px; skip head-on Normal shells we can intercept)
  let dodgeDir: Direction | null = null;
  let closestThreat = 96;
  for (const bul of engine.bullets) {
    if (bul.dead || bul.team !== 0) continue;
    const bx = bul.x + 8;
    const by = bul.y + 8;
    const dx = px - bx;
    const dy = py - by;
    const along = dx * DIR_DX[bul.dir] + dy * DIR_DY[bul.dir];
    if (along <= 0 || along > closestThreat) continue;
    const perp = bul.dir === Direction.Left || bul.dir === Direction.Right ? dy : dx;
    if (Math.abs(perp) < 22) {
      // If it's a regular Normal shell and we're facing it head-on, we can shoot it down instead of abandoning aim
      if (bul.weapon === WeaponType.Normal && ((bul.dir + 2) & 3) === pt.dir && along > 56) continue;
      closestThreat = along;
      if (bul.dir === Direction.Left || bul.dir === Direction.Right) {
        dodgeDir = pickBestOpenDir(perp >= 0 ? [Direction.Down, Direction.Up] : [Direction.Up, Direction.Down]);
      } else {
        dodgeDir = pickBestOpenDir(perp >= 0 ? [Direction.Right, Direction.Left] : [Direction.Left, Direction.Right]);
      }
    }
  }
  if (dodgeDir !== null) {
    mem.latchDir = dodgeDir;
    mem.latchTicks = 5;
    setMoveDir(inp, dodgeDir);
    if (checkLineOfFire()) inp.fireNormal = true;
    return inp;
  }

  // 3b. Step out of active fire if not fireproof (commit 14 ticks toward map center / away from fire)
  if (!fireProof) {
    const ptx = Math.floor(px / TILE_SIZE);
    const pty = Math.floor(py / TILE_SIZE);
    const nearFire = engine.fires.find((f) => !f.dead && Math.abs(f.tileX - ptx) <= 1 && Math.abs(f.tileY - pty) <= 1);
    if (nearFire) {
      let bestEscape: Direction | null = null;
      let bestScore = -1e9;
      for (let d = 0; d < 4; d++) {
        if (!canStepDir(engine, pt, d as Direction, hasAmphi, hasAntiSkid, fireProof, true)) continue;
        const ntx = Math.round(pt.x / TILE_SIZE) + DIR_DX[d] * 2;
        const nty = Math.round(pt.y / TILE_SIZE) + DIR_DY[d] * 2;
        // Prefer tiles away from fire AND toward center of map
        const distFire = Math.hypot(ntx - nearFire.tileX, nty - nearFire.tileY);
        const distCenter = Math.hypot(ntx - 20, nty - 15);
        const score = distFire * 3 - distCenter * 0.2;
        if (score > bestScore) {
          bestScore = score;
          bestEscape = d as Direction;
        }
      }
      if (bestEscape !== null) {
        mem.latchDir = bestEscape;
        mem.latchTicks = 14;
        setMoveDir(inp, bestEscape);
        if (checkLineOfFire()) inp.fireNormal = true;
        return inp;
      }
    }
  }

  // 4. Select primary target: Boss Pylon/Hatch > Flag threat > Nearest Boss/Enemy
  let targetX = -1;
  let targetY = -1;
  let targetIsBig = false;
  let targetTank: TankEntity | null = null;

  let bestPylonDist = Infinity;
  for (const bm of run.bosses) {
    if (!bm.generators) continue;
    for (const g of bm.generators) {
      if (!g.alive) continue;
      const gx = g.tx * TILE_SIZE + 8;
      const gy = g.ty * TILE_SIZE + 8;
      const d = Math.hypot(gx - px, gy - py);
      if (d < bestPylonDist) {
        bestPylonDist = d;
        targetX = gx;
        targetY = gy;
        targetIsBig = true;
      }
    }
  }

  if (targetX < 0) {
    const flagPx = FLAG_TILE_X * TILE_SIZE + 16;
    const flagPy = FLAG_TILE_Y * TILE_SIZE + 16;
    let bestScore = Infinity;
    for (const e of engine.tanks) {
      if (e.isPlayer || e.dead || e.spawnAnimMs > 0) continue;
      const ex = e.x + 16;
      const ey = e.y + 16;
      let score = Math.hypot(ex - px, ey - py);
      if (!run.battleNoFlag) {
        const dFlag = Math.hypot(ex - flagPx, ey - flagPy);
        if (dFlag < 170) score -= 260;
      }
      if (score < bestScore) {
        bestScore = score;
        targetTank = e;
        targetX = ex;
        targetY = ey;
      }
    }
    if (targetTank) {
      targetIsBig =
        run.bosses.some((bm) => bm.tankId === targetTank!.id) ||
        run.elites.some((em) => em.tankId === targetTank!.id);
    }
  }

  // Grab nearby useful pickups (Heart if hurt, Helmet, Bomb, HoldEnemy)
  if (engine.cookies.length > 0 && !targetIsBig) {
    for (const c of engine.cookies) {
      if (c.dead) continue;
      const want =
        (c.type === CookieType.ArmorUp && b.hull < b.maxHull) ||
        c.type === CookieType.Helmet ||
        c.type === CookieType.Bomb ||
        c.type === CookieType.HoldEnemy;
      if (!want) continue;
      const d = Math.hypot(c.x + 16 - px, c.y + 16 - py);
      if (d < 88) {
        const dx = c.x + 16 - px;
        const dy = c.y + 16 - py;
        const d1 = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? Direction.Right : Direction.Left) : (dy >= 0 ? Direction.Down : Direction.Up);
        setMoveDir(inp, pickBestOpenDir([d1]));
        return inp;
      }
    }
  }

  if (targetX < 0) return inp;

  const dx = targetX - px;
  const dy = targetY - py;
  const dist = Math.hypot(dx, dy);
  const horizDir: Direction = dx >= 0 ? Direction.Right : Direction.Left;
  const vertDir: Direction = dy >= 0 ? Direction.Down : Direction.Up;
  const alignedRow = Math.abs(dy) <= 20;
  const alignedCol = Math.abs(dx) <= 20;

  // Flanking logic for frontal ShieldOfMoon bosses (Siege Crusher, Twin Beta)
  const targetHasFrontShield = targetTank !== null && targetTank.auxItem === AuxItem.ShieldOfMoon;
  const shootingIntoShield =
    targetHasFrontShield &&
    ((alignedRow && ((dx > 0 && targetTank!.dir === Direction.Left) || (dx < 0 && targetTank!.dir === Direction.Right))) ||
     (alignedCol && ((dy > 0 && targetTank!.dir === Direction.Up) || (dy < 0 && targetTank!.dir === Direction.Down))));

  const maxEffectiveRange = b.mainGun === 'scatter' ? 140 : 370;
  const clearShot = (alignedRow || alignedCol) && !shootingIntoShield && dist <= maxEffectiveRange && !hasHardWallBetween(engine, px, py, targetX, targetY);

  let moveDir: Direction | null = null;

  // Keep safe kiting distance only when an enemy is nearly touching us (< 56px, or < 40px for Scatter)
  if (targetTank && dist < (b.mainGun === 'scatter' ? 40 : 56)) {
    const awayH: Direction = dx >= 0 ? Direction.Left : Direction.Right;
    const awayV: Direction = dy >= 0 ? Direction.Up : Direction.Down;
    const toCenterH: Direction = px < 320 ? Direction.Right : Direction.Left;
    const toCenterV: Direction = py < 240 ? Direction.Down : Direction.Up;
    const prefs = Math.abs(dx) >= Math.abs(dy)
      ? [awayH, toCenterV, awayV, toCenterH]
      : [awayV, toCenterH, awayH, toCenterV];
    const kite = pickBestOpenDir(prefs);
    if (kite !== null) {
      setMoveDir(inp, kite);
      if (checkLineOfFire()) inp.fireNormal = true;
      return inp;
    }
  }

  if (clearShot) {
    const aimDir = alignedRow ? horizDir : vertDir;
    if (pt.dir !== aimDir) {
      // Tap aim direction to face target
      moveDir = aimDir;
    } else if (dist > mem.preferredRangePx + 48 && canStepDir(engine, pt, aimDir, hasAmphi, hasAntiSkid, fireProof)) {
      moveDir = aimDir;
    }
    inp.fireNormal = true;
    if (pt.dir === aimDir && b.subWeapon !== WeaponType.Mine && pt.specialAmmo > 0 && (targetIsBig || dist < 160)) {
      inp.fireSpecial = true;
    }
  } else {
    // Navigate via weighted 2x2 BFS to the nearest clear firing lane!
    const gtx = Math.round((targetX - 16) / TILE_SIZE);
    const gty = Math.round((targetY - 16) / TILE_SIZE);
    const key = gty * MAP_COLS + gtx;
    if (!mem.bfsField || engine.tickCount - mem.bfsTick >= 12 || mem.bfsTargetKey !== key) {
      const minT = b.mainGun === 'scatter' ? 3 : 6;
      const maxT = b.mainGun === 'scatter' ? 8 : 20;
      const avoidDir = targetHasFrontShield && targetTank ? targetTank.dir : null;
      mem.bfsField = computeBfsToFiringLane(engine, gtx, gty, hasAmphi, minT, maxT, avoidDir);
      mem.bfsTick = engine.tickCount;
      mem.bfsTargetKey = key;
    }
    const ptx = Math.round(pt.x / TILE_SIZE);
    const pty = Math.round(pt.y / TILE_SIZE);
    let bestVal = 1 << 28;
    let bestDir: Direction | null = null;
    for (let d = 0; d < 4; d++) {
      const nx = ptx + DIR_DX[d];
      const ny = pty + DIR_DY[d];
      if (nx < 1 || ny < 1 || nx > MAP_COLS - 3 || ny > MAP_ROWS - 3) continue;
      const val = mem.bfsField[ny * MAP_COLS + nx];
      if (val < bestVal) {
        bestVal = val;
        bestDir = d as Direction;
      }
    }
    moveDir = bestDir ?? (Math.abs(dx) < Math.abs(dy) ? horizDir : vertDir);
    if (moveDir !== null && hasBrickAhead(engine, pt, moveDir)) {
      inp.fireNormal = true;
    }
  }

  // Drop mine occasionally when enemies are near and subWeapon is Mine
  if (b.subWeapon === WeaponType.Mine && pt.specialAmmo > 0 && dist < 110 && engine.tickCount % 40 === 0) {
    inp.fireSpecial = true;
  }

  // Keep moving if cursed_restless_engine
  if (moveDir === null && hasRelic(b, 'cursed_restless_engine') && (b.restlessMs ?? 0) > 1500) {
    moveDir = pickBestOpenDir([Direction.Left, Direction.Right, Direction.Up, Direction.Down]);
  }

  if (!inp.fireNormal && checkLineOfFire()) {
    inp.fireNormal = true;
  }

  setMoveDir(inp, moveDir);
  return inp;
}

// ---------------------------------------------------------------------------
// Single Battle Runner
// ---------------------------------------------------------------------------

function runBattle(seed: number, buildSpec: BuildSpec, battle: BattleSpec): BattleResult {
  resetEntityIdCounter();
  const engine = new GameEngine([], {}, seed);
  engine.difficulty = battle.difficulty ?? 2; // Normal
  engine.setBattle(new BattleManager().getBattle(ROGUELIKE_BATTLE_ID)!);
  const host = new ModHost(engine);
  host.register(ironProtocolMod, { defaultEnabled: true });

  // Prepare custom run state
  const protocol = battle.protocol ?? 0;
  const chassisId: ChassisId = buildSpec.chassisId ?? 'vanguard';
  const run = createFreshRunState(chassisId, protocol);
  run.act = battle.act;
  run.sectorMap = generateSectorMap(battle.act, protocol, engine.rng);

  const p1 = createPlayerBuildFromChassis(1, chassisId, protocol);
  if (buildSpec.mainGun) p1.mainGun = buildSpec.mainGun;
  if (buildSpec.mainLevel) p1.mainLevel = buildSpec.mainLevel;
  if (buildSpec.subWeapon !== undefined) p1.subWeapon = buildSpec.subWeapon;
  if (buildSpec.subLevel) p1.subLevel = buildSpec.subLevel;
  if (buildSpec.relics) {
    for (const r of buildSpec.relics) {
      grantRelicToBuild(p1, r, true, run);
    }
  }
  syncBuildCapacities(p1);
  p1.hull = buildSpec.hullOverride ?? p1.maxHull;
  p1.shield = p1.maxShield;
  run.players['1'] = p1;

  // Find or synthesize the target node
  let node = run.sectorMap.nodes.find((n) => n.type === battle.nodeType && n.floor === battle.floor)
    ?? run.sectorMap.nodes.find((n) => n.type === battle.nodeType);
  if (!node) {
    node = {
      id: `sim_a${battle.act}_f${battle.floor}`,
      act: battle.act,
      floor: battle.floor,
      col: 2,
      type: battle.nodeType,
      nextIds: [],
      visited: false,
      ...(battle.bossId ? { bossId: battle.bossId } : {}),
    };
    run.sectorMap.nodes.push(node);
  }
  if (battle.bossId) node.bossId = battle.bossId;
  run.currentNodeId = node.id;
  run.battleNodeType = node.type;
  run.battleBossId = battle.bossId ?? node.bossId ?? null;
  run.phase = 'in_battle';

  // Boot game without overwriting our prepared run
  engine.twoPlayerMode = false;
  engine.players[0].joined = true;
  engine.players[0].lives = 1;
  engine.players[1].joined = false;
  engine.players[1].lives = 0;
  engine.setModData(ROGUELIKE_MOD_ID, run);
  engine.beginStage(true);

  // Advance past stage_intro (140 ticks)
  for (let i = 0; i < 140; i++) {
    engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    if (engine.state === 'playing') break;
  }

  const liveRun = getRunState(engine);
  const hullStart = liveRun.players['1'].hull;
  const flagStart = liveRun.flagHp;
  const mem = createBotMemory(liveRun.players['1'].mainGun);

  const maxTicks = (battle.maxSeconds ?? 120) * 50;
  let ticks = 0;
  let won = false;
  let done = false;

  while (ticks < maxTicks) {
    const inp = computeBotInput(engine, liveRun, mem);
    if (process.env.DEBUG_ONE && ticks % 50 === 0) {
      const p = engine.tanks.find((t) => t.isPlayer && !t.dead);
      const boss = engine.tanks.find((t) => !t.isPlayer && !t.dead && liveRun.bosses.some((b) => b.tankId === t.id));
      console.log(
        `t=${(ticks / 50).toFixed(1)}s P(${p?.x.toFixed(0)},${p?.y.toFixed(0)} d=${p?.dir} hp=${p?.armor} cd=${p?.fireCooldownMs}) ` +
        `B(${boss?.x.toFixed(0)},${boss?.y.toFixed(0)} hp=${boss?.armor}) ` +
        `inp=(${inp.up ? 'U' : ''}${inp.right ? 'R' : ''}${inp.down ? 'D' : ''}${inp.left ? 'L' : ''} ${inp.fireNormal ? 'F' : ''}${inp.fireSpecial ? 'S' : ''}) ` +
        `bul=${engine.bullets.filter((b) => b.team === 1).length} dmg=${liveRun.stats.damageDealt}`
      );
    }
    engine.stepFixedTick(FIXED_TICK_MS, inp, emptyInput());
    ticks++;
    if (engine.state === 'stage_out') {
      won = engine.stageOut?.won ?? false;
      done = true;
      break;
    }
    if (engine.state === 'stage_score') {
      won = true;
      done = true;
      break;
    }
    if (engine.state === 'game_over') {
      won = false;
      done = true;
      break;
    }
  }

  const pt = engine.tanks.find((t) => t.isPlayer && t.playerNum === 1 && !t.dead);
  const hullEnd = pt ? pt.armor : 0;

  return {
    won,
    timeout: !done,
    seconds: ticks / 50,
    hullStart,
    hullEnd,
    hullLost: Math.max(0, hullStart - hullEnd),
    baseLost: Math.max(0, flagStart - liveRun.flagHp),
    kills: liveRun.stats.kills,
    damageDealt: liveRun.stats.damageDealt,
    goldEarned: liveRun.stats.goldEarned,
  };
}

interface BatchSummary {
  n: number;
  winPct: number;
  timeoutPct: number;
  avgSec: number;
  avgWinSec: number;
  avgHullLost: number;
  avgBaseLost: number;
  avgDmg: number;
  avgGold: number;
}

function runBatch(build: BuildSpec, battle: BattleSpec, seeds: number[]): BatchSummary {
  let wins = 0;
  let timeouts = 0;
  let sumSec = 0;
  let sumWinSec = 0;
  let sumHull = 0;
  let sumBase = 0;
  let sumDmg = 0;
  let sumGold = 0;
  for (const s of seeds) {
    const r = runBattle(s, build, battle);
    if (r.won) {
      wins++;
      sumWinSec += r.seconds;
    }
    if (r.timeout) timeouts++;
    sumSec += r.seconds;
    sumHull += r.hullLost;
    sumBase += r.baseLost;
    sumDmg += r.damageDealt;
    sumGold += r.goldEarned;
  }
  const n = seeds.length;
  return {
    n,
    winPct: (wins / n) * 100,
    timeoutPct: (timeouts / n) * 100,
    avgSec: sumSec / n,
    avgWinSec: wins > 0 ? sumWinSec / wins : 0,
    avgHullLost: sumHull / n,
    avgBaseLost: sumBase / n,
    avgDmg: sumDmg / n,
    avgGold: sumGold / n,
  };
}

function fmt(s: BatchSummary): string {
  return `Win=${s.winPct.toFixed(0).padStart(3)}% | Time=${(s.avgWinSec || s.avgSec).toFixed(1).padStart(5)}s | HullLost=${s.avgHullLost.toFixed(2)} | BaseLost=${s.avgBaseLost.toFixed(2)} | Dmg=${s.avgDmg.toFixed(0).padStart(3)} | Gold=${s.avgGold.toFixed(0).padStart(3)}`;
}

const SEEDS_10 = [101, 202, 303, 404, 505, 606, 707, 808];
const SEEDS_6 = [101, 202, 303, 404, 505];

if (process.env.DEBUG_ONE) {
  const res = runBattle(101, {
    label: 'Debug',
    chassisId: 'vanguard',
    mainGun: 'standard',
    mainLevel: 2,
    subWeapon: WeaponType.Rapid,
    subLevel: 1,
    relics: ['reactive_armor', 'quick_breech', 'turbo_tracks'],
  }, { act: 1, floor: 11, nodeType: 'boss', bossId: 'inferno_juggernaut', maxSeconds: 40 });
  console.log('DEBUG RESULT:', res);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// SUITE A: Boss Balance Matrix (All 8 Bosses)
// ---------------------------------------------------------------------------
console.log('======================================================================');
console.log('SUITE A: ALL 8 ACT BOSSES (Typical Act Build vs Strong Build, P0)');
console.log('======================================================================');

const ACT_TYPICAL: Record<number, BuildSpec> = {
  1: {
    label: 'Act1-Typical (Std Lv2, 3 relics)',
    chassisId: 'vanguard',
    mainGun: 'standard',
    mainLevel: 2,
    subWeapon: WeaponType.Rapid,
    subLevel: 1,
    relics: ['reactive_armor', 'quick_breech', 'turbo_tracks'],
  },
  2: {
    label: 'Act2-Typical (Std Lv2, 1 Boss + 5 relics)',
    chassisId: 'vanguard',
    mainGun: 'standard',
    mainLevel: 2,
    subWeapon: WeaponType.Explose,
    subLevel: 2,
    relics: ['reactive_armor', 'quick_breech', 'turbo_tracks', 'capacitor_cell', 'pressure_chamber', 'kinetic_penetrator'],
  },
  3: {
    label: 'Act3-Typical (Std Lv3, 2 Boss + 7 relics)',
    chassisId: 'vanguard',
    mainGun: 'standard',
    mainLevel: 3,
    subWeapon: WeaponType.Armor,
    subLevel: 2,
    relics: [
      'reactive_armor', 'reactive_armor', 'quick_breech', 'turbo_tracks',
      'capacitor_cell', 'shield_regenerator', 'hunter_protocol',
      'kinetic_penetrator', 'salvo_core',
    ],
  },
};

const ACT_WEAK: Record<number, BuildSpec> = {
  1: {
    label: 'Act1-Weak (Std Lv1, 1 relic)',
    chassisId: 'vanguard',
    mainGun: 'standard',
    mainLevel: 1,
    subWeapon: WeaponType.Rapid,
    subLevel: 1,
    relics: ['turbo_tracks'],
  },
  2: {
    label: 'Act2-Weak (Std Lv2, 3 common)',
    chassisId: 'vanguard',
    mainGun: 'standard',
    mainLevel: 2,
    subWeapon: WeaponType.Rapid,
    subLevel: 1,
    relics: ['reactive_armor', 'turbo_tracks', 'high_velocity'],
  },
  3: {
    label: 'Act3-Weak (Std Lv2, 1 Boss + 4 relics)',
    chassisId: 'vanguard',
    mainGun: 'standard',
    mainLevel: 2,
    subWeapon: WeaponType.Rapid,
    subLevel: 2,
    relics: ['reactive_armor', 'turbo_tracks', 'quick_breech', 'capacitor_cell', 'auto_turret'],
  },
};

for (const boss of BOSS_LIST) {
  const act = boss.spec.acts[0];
  const battle: BattleSpec = { act, floor: 11, nodeType: 'boss', bossId: boss.spec.id, maxSeconds: 120 };
  const typ = runBatch(ACT_TYPICAL[act], battle, SEEDS_10);
  const weak = runBatch(ACT_WEAK[act], battle, SEEDS_6);
  console.log(`Act ${act} | ${boss.spec.id.padEnd(20)} (baseHP=${String(boss.spec.baseHp).padStart(3)})`);
  console.log(`   Typical: ${fmt(typ)}`);
  console.log(`   Weak   : ${fmt(weak)}`);
}

// ---------------------------------------------------------------------------
// SUITE B: Suspected OP / Steamroll Builds (Act 2 & Act 3 Boss + Elite)
// ---------------------------------------------------------------------------
console.log('\n======================================================================');
console.log('SUITE B: SUSPECTED OP / STEAMROLL BUILDS');
console.log('======================================================================');

const OP_BUILDS: BuildSpec[] = [
  {
    label: 'OP1: Gatling Lv3 + Breech x2 + SiegeBreech (Tempest)',
    chassisId: 'tempest',
    mainGun: 'gatling',
    mainLevel: 3,
    subWeapon: WeaponType.Rapid,
    subLevel: 2,
    relics: ['quick_breech', 'quick_breech', 'boss_heavy_breech', 'reactive_armor'],
  },
  {
    label: 'OP2: Scatter Lv3 + SiegeBreech + KineticPen',
    chassisId: 'scavenger',
    mainGun: 'scatter',
    mainLevel: 3,
    subWeapon: WeaponType.Explose,
    subLevel: 2,
    relics: ['boss_heavy_breech', 'kinetic_penetrator', 'choke_bore', 'quick_breech'],
  },
  {
    label: 'OP3: Std Lv3 + Breech x2 + ChronoCore + DoubleTap',
    chassisId: 'vanguard',
    mainGun: 'standard',
    mainLevel: 3,
    subWeapon: WeaponType.Rapid,
    subLevel: 2,
    relics: ['quick_breech', 'quick_breech', 'boss_hyper_overclock', 'double_tap', 'reactive_armor'],
  },
  {
    label: 'OP4: Shield Turtle (Cap x2 + Dynamo x2 + EMP + Moon)',
    chassisId: 'bastion',
    mainGun: 'standard',
    mainLevel: 2,
    subWeapon: WeaponType.Armor,
    subLevel: 2,
    relics: ['capacitor_cell', 'capacitor_cell', 'shield_regenerator', 'shield_regenerator', 'shield_discharge', 'turbo_tracks'],
  },
  {
    label: 'OP5: Gatling Lv3 + Breech x2 + Siege + Salvo + Kinetic',
    chassisId: 'tempest',
    mainGun: 'gatling',
    mainLevel: 3,
    subWeapon: WeaponType.Rapid,
    subLevel: 2,
    relics: ['quick_breech', 'quick_breech', 'boss_heavy_breech', 'salvo_core', 'kinetic_penetrator'],
  },
  {
    label: 'OP6: Railgun Lv3 + Autoloader + Spotter + Bipod (Falcon)',
    chassisId: 'falcon',
    mainGun: 'railgun',
    mainLevel: 3,
    subWeapon: WeaponType.Armor,
    subLevel: 2,
    relics: ['autoloader', 'spotter_scope', 'static_sniper', 'quick_breech', 'reactive_armor'],
  },
];

for (const build of OP_BUILDS) {
  const act2Boss = runBatch(build, { act: 2, floor: 11, nodeType: 'boss', bossId: 'twin_rail_striders', maxSeconds: 120 }, SEEDS_6);
  const act3Boss = runBatch(build, { act: 3, floor: 11, nodeType: 'boss', bossId: 'omega_core', maxSeconds: 120 }, SEEDS_6);
  const act3Elite = runBatch(build, { act: 3, floor: 6, nodeType: 'elite', maxSeconds: 100 }, SEEDS_6);
  console.log(build.label);
  console.log(`   Act2 TwinBoss : ${fmt(act2Boss)}`);
  console.log(`   Act3 OmegaCore: ${fmt(act3Boss)}`);
  console.log(`   Act3 Elite    : ${fmt(act3Elite)}`);
}

// ---------------------------------------------------------------------------
// SUITE C: All 9 Chassis (Act 1 Skirmish + Act 1 Elite) & All 7 Main Guns (Lv1/Lv3)
// ---------------------------------------------------------------------------
console.log('\n======================================================================');
console.log('SUITE C1: ALL 9 CHASSIS (Starting Kit, Act 1 Elite F4 + Skirmish F3)');
console.log('======================================================================');

for (const c of CHASSIS_LIST) {
  const spec: BuildSpec = { label: c.id, chassisId: c.id };
  const skirm = runBatch(spec, { act: 1, floor: 3, nodeType: 'skirmish', maxSeconds: 90 }, SEEDS_6);
  const elite = runBatch(spec, { act: 1, floor: 4, nodeType: 'elite', maxSeconds: 100 }, SEEDS_6);
  console.log(`${c.id.padEnd(12)} | Skirm: Win=${skirm.winPct.toFixed(0).padStart(3)}% T=${(skirm.avgWinSec || skirm.avgSec).toFixed(1).padStart(4)}s HL=${skirm.avgHullLost.toFixed(2)} | Elite: Win=${elite.winPct.toFixed(0).padStart(3)}% T=${(elite.avgWinSec || elite.avgSec).toFixed(1).padStart(4)}s HL=${elite.avgHullLost.toFixed(2)}`);
}

console.log('\n======================================================================');
console.log('SUITE C2: ALL 7 MAIN GUNS (Lv1 vs Lv3 on Vanguard, Act 2 Elite + Act 1 Boss)');
console.log('======================================================================');

for (const g of MAIN_GUNS) {
  const lv1 = runBatch(
    { label: `${g.id} Lv1`, chassisId: 'vanguard', mainGun: g.id, mainLevel: 1, relics: ['reactive_armor'] },
    { act: 1, floor: 11, nodeType: 'boss', bossId: 'inferno_juggernaut', maxSeconds: 120 },
    SEEDS_6
  );
  const lv3 = runBatch(
    { label: `${g.id} Lv3`, chassisId: 'vanguard', mainGun: g.id, mainLevel: 3, relics: ['reactive_armor', 'capacitor_cell'] },
    { act: 2, floor: 6, nodeType: 'elite', maxSeconds: 100 },
    SEEDS_6
  );
  console.log(`${g.id.padEnd(10)} | Lv1 vs Inferno: Win=${lv1.winPct.toFixed(0).padStart(3)}% T=${(lv1.avgWinSec || lv1.avgSec).toFixed(1).padStart(5)}s HL=${lv1.avgHullLost.toFixed(2)} | Lv3 vs A2Elite: Win=${lv3.winPct.toFixed(0).padStart(3)}% T=${(lv3.avgWinSec || lv3.avgSec).toFixed(1).padStart(5)}s HL=${lv3.avgHullLost.toFixed(2)}`);
}

// ---------------------------------------------------------------------------
// SUITE D: Relic A/B Impact Audit (Testing Suspect Low-Impact & Boss Relics)
// ---------------------------------------------------------------------------
console.log('\n======================================================================');
console.log('SUITE D: RELIC A/B IMPACT AUDIT (Baseline = Vanguard Std Lv2 + Rapid Lv1)');
console.log('======================================================================');

const BASELINE_BUILD: BuildSpec = {
  label: 'Baseline',
  chassisId: 'vanguard',
  mainGun: 'standard',
  mainLevel: 2,
  subWeapon: WeaponType.Rapid,
  subLevel: 1,
  relics: ['reactive_armor'],
};

const RELIC_TEST_BATTLE: BattleSpec = { act: 2, floor: 4, nodeType: 'elite', maxSeconds: 100 };
const RELIC_BOSS_BATTLE: BattleSpec = { act: 1, floor: 11, nodeType: 'boss', bossId: 'inferno_juggernaut', maxSeconds: 110 };

const baseElite = runBatch(BASELINE_BUILD, RELIC_TEST_BATTLE, SEEDS_6);
const baseBoss = runBatch(BASELINE_BUILD, RELIC_BOSS_BATTLE, SEEDS_6);
console.log(`BASELINE     | A2Elite: Win=${baseElite.winPct.toFixed(0).padStart(3)}% T=${baseElite.avgSec.toFixed(1).padStart(5)}s HL=${baseElite.avgHullLost.toFixed(2)} G=${baseElite.avgGold.toFixed(0).padStart(3)} | A1Boss: Win=${baseBoss.winPct.toFixed(0).padStart(3)}% T=${baseBoss.avgSec.toFixed(1).padStart(5)}s HL=${baseBoss.avgHullLost.toFixed(2)}`);

const SUSPECT_AND_KEY_RELICS = [
  // Suspected weak / low-impact commons & rares
  'high_velocity',
  'extended_barrel',
  'gyro_stabilizer',
  'ember_tracks',
  'extended_mag',
  'mine_satchel',
  'minefield_dividend',
  'capacitive_breech',
  'recoil_barrier',
  'shield_discharge',
  'momentum_barrier',
  'shockwave_amplifier',
  'cryo_capacitor',
  'aegis_extender',
  'pyro_detonator',
  'rubber_shells',
  'sabot_rounds',
  // Strong benchmark commons & rares for comparison
  'quick_breech',
  'turbo_tracks',
  'pressure_chamber',
  'hunter_protocol',
  'autoloader',
  'double_tap',
  'capacitor_cell',
  'aux_moon_shield',
  // Boss & signature relics
  'kinetic_penetrator',
  'boss_heavy_breech',
  'boss_hyper_overclock',
  'salvo_core',
  'auto_turret',
  'boss_orbital_strike',
  'boss_overdrive_engine',
  'boss_berserker_chip',
  'boss_minelord',
  'boss_golden_idol',
  'sig_mirror_lens',
  'sig_crusher_plow',
  'sig_glacier_heart',
  'sig_hive_swarm',
  'sig_omega_reactor',
  'sig_queen_crown',
  'sig_inferno_core',
];

for (const rid of SUSPECT_AND_KEY_RELICS) {
  const spec: BuildSpec = {
    ...BASELINE_BUILD,
    relics: [...(BASELINE_BUILD.relics ?? []), rid],
  };
  const rE = runBatch(spec, RELIC_TEST_BATTLE, SEEDS_6);
  const rB = runBatch(spec, RELIC_BOSS_BATTLE, SEEDS_6);
  const dWinE = rE.winPct - baseElite.winPct;
  const dTimeE = rE.avgSec - baseElite.avgSec;
  const dHLE = rE.avgHullLost - baseElite.avgHullLost;
  const dTimeB = rB.avgSec - baseBoss.avgSec;
  const dHLB = rB.avgHullLost - baseBoss.avgHullLost;
  const rDef = RELICS.find((x) => x.id === rid);
  const rar = (rDef?.rarity ?? '?').slice(0, 4).padEnd(4);
  console.log(
    `${rar} ${rid.padEnd(22)} | E: dWin=${(dWinE >= 0 ? '+' : '') + dWinE.toFixed(0).padStart(3)}% dT=${(dTimeE >= 0 ? '+' : '') + dTimeE.toFixed(1).padStart(5)}s dHL=${(dHLE >= 0 ? '+' : '') + dHLE.toFixed(2)} | B: Win=${rB.winPct.toFixed(0).padStart(3)}% dT=${(dTimeB >= 0 ? '+' : '') + dTimeB.toFixed(1).padStart(5)}s dHL=${(dHLB >= 0 ? '+' : '') + dHLB.toFixed(2)}`
  );
}

// ---------------------------------------------------------------------------
// SUITE E: Protocol Scaling (P0 vs P5 vs P10)
// ---------------------------------------------------------------------------
console.log('\n======================================================================');
console.log('SUITE E: PROTOCOL SCALING (P0 vs P5 vs P10 on Typical Builds)');
console.log('======================================================================');

for (const protocol of [0, 5, 10]) {
  const a1 = runBatch(ACT_TYPICAL[1], { act: 1, floor: 11, nodeType: 'boss', bossId: 'inferno_juggernaut', protocol, maxSeconds: 120 }, SEEDS_6);
  const a2 = runBatch(ACT_TYPICAL[2], { act: 2, floor: 11, nodeType: 'boss', bossId: 'twin_rail_striders', protocol, maxSeconds: 120 }, SEEDS_6);
  const a3 = runBatch(ACT_TYPICAL[3], { act: 3, floor: 11, nodeType: 'boss', bossId: 'omega_core', protocol, maxSeconds: 120 }, SEEDS_6);
  console.log(`Protocol ${String(protocol).padStart(2)} | A1 Inferno: Win=${a1.winPct.toFixed(0).padStart(3)}% T=${a1.avgSec.toFixed(1).padStart(5)}s | A2 Twins: Win=${a2.winPct.toFixed(0).padStart(3)}% T=${a2.avgSec.toFixed(1).padStart(5)}s | A3 Omega: Win=${a3.winPct.toFixed(0).padStart(3)}% T=${a3.avgSec.toFixed(1).padStart(5)}s`);
}
