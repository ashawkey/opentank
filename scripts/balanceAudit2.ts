/**
 * Iron Protocol — Deep Quantitative Balance Audit (Pass 2)
 * Run with: npx vite-node scripts/balanceAudit2.ts
 *
 * Uses two complementary metrics per encounter:
 *  1. Real Combat Win Rate (unassisted survival) for Skirmish / Blitz / Elite / Boss.
 *  2. Controlled TTK & Hits-Taken Benchmark (tracks exact hits received while fighting to completion),
 *     which eliminates 0%-floor truncation and exposes exact relative difficulty (e.g. Boss A vs Boss B)
 *     and exact DPS/TTK multipliers (e.g. OP Build vs Typical Build, Relic A vs Baseline).
 */

import {
  AuxItem,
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

interface BuildSpec {
  label: string;
  chassisId?: ChassisId;
  mainGun?: MainGunId;
  mainLevel?: number;
  subWeapon?: WeaponType;
  subLevel?: number;
  relics?: string[];
}

interface BattleSpec {
  act: number;
  floor: number;
  nodeType: NodeType;
  bossId?: string;
  protocol?: number;
  maxSeconds?: number;
}

interface SimMetrics {
  cleared: boolean;
  ttkSec: number;
  /** Number of hull damage points taken (in sustained mode, hull is topped back up after recording each hit) */
  hullDmgTaken: number;
  /** True if hullDmgTaken < startingMaxHull (i.e. would have survived with 0 external heals) */
  survivedClean: boolean;
  baseLost: number;
  kills: number;
  dps: number;
  goldEarned: number;
}

// ---------------------------------------------------------------------------
// Improved Tactical AI: prioritizes boss/pylons, aligns cleanly, dodges lethal telegraphs
// ---------------------------------------------------------------------------

interface BotMem {
  bfsTick: number;
  bfsKey: number;
  bfs: Int32Array | null;
  latchDir: Direction | null;
  latchTicks: number;
}

function isPassable(engine: GameEngine, tx: number, ty: number, amphi: boolean): number {
  if (tx < 1 || ty < 1 || tx > MAP_COLS - 3 || ty > MAP_ROWS - 3) return -1;
  let brick = false;
  for (let oy = 0; oy <= 1; oy++) {
    for (let ox = 0; ox <= 1; ox++) {
      const t1 = engine.map.get1(tx + ox, ty + oy);
      const t0 = engine.map.get0(tx + ox, ty + oy);
      if (t1 >= 40) return -1;
      if (!amphi && t0 >= 4 && t0 <= 7) return -1;
      if (t1 >= 24) brick = true;
    }
  }
  return brick ? 5 : 1;
}

function bfsToLane(
  engine: GameEngine,
  gx: number,
  gy: number,
  amphi: boolean,
  minT: number,
  maxT: number,
  avoidDir: Direction | null
): Int32Array {
  const INF = 1 << 28;
  const field = new Int32Array(MAP_COLS * MAP_ROWS).fill(INF);
  const buckets: number[][] = [[]];

  for (let d = 0; d < 4; d++) {
    if (avoidDir !== null && d === avoidDir) continue;
    for (let s = 1; s <= maxT; s++) {
      const tx = gx + DIR_DX[d] * s;
      const ty = gy + DIR_DY[d] * s;
      if (tx < 1 || ty < 1 || tx > MAP_COLS - 3 || ty > MAP_ROWS - 3) break;
      if (engine.map.get1(tx, ty) >= 40 || engine.map.get1(tx + 1, ty + 1) >= 40) break;
      if (s < minT) continue;
      if (isPassable(engine, tx, ty, amphi) === 1) {
        const k = ty * MAP_COLS + tx;
        if (field[k] > 0) {
          field[k] = 0;
          buckets[0].push(k);
        }
      }
    }
  }
  if (buckets[0].length === 0) {
    const cx = Math.max(1, Math.min(MAP_COLS - 3, gx));
    const cy = Math.max(1, Math.min(MAP_ROWS - 3, gy));
    field[cy * MAP_COLS + cx] = 0;
    buckets[0].push(cy * MAP_COLS + cx);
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
        const c = isPassable(engine, nx, ny, amphi);
        if (c < 0) continue;
        const ni = ny * MAP_COLS + nx;
        const nd = d + c;
        if (nd < field[ni]) {
          field[ni] = nd;
          (buckets[nd] ??= []).push(ni);
        }
      }
    }
  }
  return field;
}

function hardWallBetween(engine: GameEngine, x1: number, y1: number, x2: number, y2: number): boolean {
  const dist = Math.hypot(x2 - x1, y2 - y1);
  const steps = Math.max(1, Math.floor(dist / TILE_SIZE));
  for (let i = 1; i < steps - 1; i++) {
    const tx = Math.floor((x1 + ((x2 - x1) * i) / steps) / TILE_SIZE);
    const ty = Math.floor((y1 + ((y2 - y1) * i) / steps) / TILE_SIZE);
    if (engine.map.get1(tx, ty) >= 40) return true;
  }
  return false;
}

function setDir(inp: PlayerInputState, d: Direction | null): void {
  if (d === Direction.Up) inp.up = true;
  else if (d === Direction.Right) inp.right = true;
  else if (d === Direction.Down) inp.down = true;
  else if (d === Direction.Left) inp.left = true;
}

function botStep(engine: GameEngine, run: RunState, mem: BotMem): PlayerInputState {
  const inp = emptyInput();
  const pt = engine.tanks.find((t) => t.isPlayer && t.playerNum === 1 && !t.dead);
  if (!pt || pt.spawnAnimMs > 0 || engine.state !== 'playing') return inp;

  const b = run.players['1'];
  const px = pt.x + 16;
  const py = pt.y + 16;
  const amphi = b.auxCores.includes(AuxItem.AmphiTank);
  const antiSkid = b.auxCores.includes(AuxItem.AntiSkid);
  const fireProof = b.chassisId === 'pyromancer' || hasRelic(b, 'asbestos_plating');

  const canStep = (dir: Direction, ignoreFire = false): boolean => {
    const tx = Math.round(pt.x / TILE_SIZE) + DIR_DX[dir];
    const ty = Math.round(pt.y / TILE_SIZE) + DIR_DY[dir];
    if (isPassable(engine, tx, ty, amphi) < 0) return false;
    if (!antiSkid) {
      const cx = tx * TILE_SIZE + 16;
      const cy = ty * TILE_SIZE + 16;
      if (engine.mines.some((m) => !m.dead && m.team === 0 && Math.hypot(m.x + 8 - cx, m.y + 8 - cy) < 22)) return false;
    }
    if (!fireProof && !ignoreFire) {
      if (engine.fires.some((f) => !f.dead && Math.abs(f.tileX - tx) <= 1 && Math.abs(f.tileY - ty) <= 1)) return false;
    }
    return true;
  };

  const pickOpen = (prefs: Direction[], ignoreFire = false): Direction | null => {
    for (const d of prefs) if (canStep(d, ignoreFire)) return d;
    for (let d = 0; d < 4; d++) if (canStep(d as Direction, ignoreFire)) return d as Direction;
    return null;
  };

  const canShootNow = (): boolean => {
    const fdx = DIR_DX[pt.dir];
    const fdy = DIR_DY[pt.dir];
    for (const e of engine.tanks) {
      if (e.isPlayer || e.dead || e.spawnAnimMs > 0) continue;
      const ex = e.x + 16;
      const ey = e.y + 16;
      const along = (ex - px) * fdx + (ey - py) * fdy;
      const perp = fdx !== 0 ? Math.abs(ey - py) : Math.abs(ex - px);
      if (along > 0 && along <= 380 && perp <= 20 && !hardWallBetween(engine, px, py, ex, ey)) return true;
    }
    return false;
  };

  if (mem.latchTicks > 0 && mem.latchDir !== null) {
    mem.latchTicks--;
    if (canStep(mem.latchDir, true)) {
      setDir(inp, mem.latchDir);
      if (canShootNow()) inp.fireNormal = true;
      return inp;
    }
    mem.latchTicks = 0;
  }

  // 1. Dodge blasts
  for (const bl of run.blasts) {
    if (bl.team === 1) continue;
    const dx = px - bl.x;
    const dy = py - bl.y;
    if (Math.hypot(dx, dy) < bl.radiusPx + 22) {
      const h = dx >= 0 ? Direction.Right : Direction.Left;
      const v = dy >= 0 ? Direction.Down : Direction.Up;
      const mv = pickOpen(Math.abs(dx) >= Math.abs(dy) ? [h, v] : [v, h], true);
      mem.latchDir = mv;
      mem.latchTicks = 10;
      setDir(inp, mv);
      return inp;
    }
  }

  // 2. Dodge lasers
  for (const ls of run.lasers) {
    const horiz = ls.dir === Direction.Left || ls.dir === Direction.Right;
    if (horiz && Math.abs(py - ls.y) < 30) {
      const mv = pickOpen(py >= ls.y ? [Direction.Down, Direction.Up] : [Direction.Up, Direction.Down], true);
      mem.latchDir = mv;
      mem.latchTicks = 8;
      setDir(inp, mv);
      return inp;
    }
    if (!horiz && Math.abs(px - ls.x) < 30) {
      const mv = pickOpen(px >= ls.x ? [Direction.Right, Direction.Left] : [Direction.Left, Direction.Right], true);
      mem.latchDir = mv;
      mem.latchTicks = 8;
      setDir(inp, mv);
      return inp;
    }
  }

  // 3. Dodge dangerous non-Normal enemy bullets (Fire, AP, Explose, Rapid) or flank Normal bullets
  let dodgeDir: Direction | null = null;
  let bestThreat = 110;
  for (const bul of engine.bullets) {
    if (bul.dead || bul.team !== 0) continue;
    const dx = px - (bul.x + 8);
    const dy = py - (bul.y + 8);
    const along = dx * DIR_DX[bul.dir] + dy * DIR_DY[bul.dir];
    if (along <= 0 || along > bestThreat) continue;
    const perp = bul.dir === Direction.Left || bul.dir === Direction.Right ? dy : dx;
    if (Math.abs(perp) < 22) {
      if (bul.weapon === WeaponType.Normal && ((bul.dir + 2) & 3) === pt.dir && along > 48) continue;
      bestThreat = along;
      dodgeDir =
        bul.dir === Direction.Left || bul.dir === Direction.Right
          ? pickOpen(perp >= 0 ? [Direction.Down, Direction.Up] : [Direction.Up, Direction.Down])
          : pickOpen(perp >= 0 ? [Direction.Right, Direction.Left] : [Direction.Left, Direction.Right]);
    }
  }
  if (dodgeDir !== null) {
    mem.latchDir = dodgeDir;
    mem.latchTicks = 6;
    setDir(inp, dodgeDir);
    if (canShootNow()) inp.fireNormal = true;
    return inp;
  }

  // 4. Escape fire
  if (!fireProof) {
    const ptx = Math.floor(px / TILE_SIZE);
    const pty = Math.floor(py / TILE_SIZE);
    const nf = engine.fires.find((f) => !f.dead && Math.abs(f.tileX - ptx) <= 1 && Math.abs(f.tileY - pty) <= 1);
    if (nf) {
      let best: Direction | null = null;
      let bestScore = -1e9;
      for (let d = 0; d < 4; d++) {
        if (!canStep(d as Direction, true)) continue;
        const ntx = Math.round(pt.x / TILE_SIZE) + DIR_DX[d] * 2;
        const nty = Math.round(pt.y / TILE_SIZE) + DIR_DY[d] * 2;
        const sc = Math.hypot(ntx - nf.tileX, nty - nf.tileY) * 3 - Math.hypot(ntx - 20, nty - 15) * 0.2;
        if (sc > bestScore) {
          bestScore = sc;
          best = d as Direction;
        }
      }
      if (best !== null) {
        mem.latchDir = best;
        mem.latchTicks = 12;
        setDir(inp, best);
        if (canShootNow()) inp.fireNormal = true;
        return inp;
      }
    }
  }

  // 5. Target selection: Pylons/Hatches > Flag threats > Boss (in boss rooms, focus Boss unless escort is right next to us) > Nearest Enemy
  let tx = -1;
  let ty = -1;
  let targetTank: TankEntity | null = null;
  let isBig = false;

  let bestPylon = Infinity;
  for (const bm of run.bosses) {
    for (const g of bm.generators ?? []) {
      if (!g.alive) continue;
      const gx = g.tx * TILE_SIZE + 8;
      const gy = g.ty * TILE_SIZE + 8;
      const d = Math.hypot(gx - px, gy - py);
      if (d < bestPylon) {
        bestPylon = d;
        tx = gx;
        ty = gy;
        isBig = true;
      }
    }
  }

  if (tx < 0) {
    const fx = FLAG_TILE_X * TILE_SIZE + 16;
    const fy = FLAG_TILE_Y * TILE_SIZE + 16;
    let bestScore = Infinity;
    for (const e of engine.tanks) {
      if (e.isPlayer || e.dead || e.spawnAnimMs > 0) continue;
      const ex = e.x + 16;
      const ey = e.y + 16;
      const dp = Math.hypot(ex - px, ey - py);
      let score = dp;
      const isBoss = run.bosses.some((bm) => bm.tankId === e.id);
      if (isBoss && dp > 96) score -= 180; // Focus the boss!
      if (!run.battleNoFlag && Math.hypot(ex - fx, ey - fy) < 170) score -= 260;
      if (score < bestScore) {
        bestScore = score;
        targetTank = e;
        tx = ex;
        ty = ey;
        isBig = isBoss || run.elites.some((em) => em.tankId === e.id);
      }
    }
  }

  if (tx < 0) return inp;

  const dx = tx - px;
  const dy = ty - py;
  const dist = Math.hypot(dx, dy);
  const hDir = dx >= 0 ? Direction.Right : Direction.Left;
  const vDir = dy >= 0 ? Direction.Down : Direction.Up;
  const alignedRow = Math.abs(dy) <= 20;
  const alignedCol = Math.abs(dx) <= 20;

  const hasFrontShield = targetTank !== null && targetTank.auxItem === AuxItem.ShieldOfMoon;
  const intoShield =
    hasFrontShield &&
    ((alignedRow && ((dx > 0 && targetTank!.dir === Direction.Left) || (dx < 0 && targetTank!.dir === Direction.Right))) ||
     (alignedCol && ((dy > 0 && targetTank!.dir === Direction.Up) || (dy < 0 && targetTank!.dir === Direction.Down))));

  const maxRange = b.mainGun === 'scatter' ? 140 : 370;
  const clearShot = (alignedRow || alignedCol) && !intoShield && dist <= maxRange && !hardWallBetween(engine, px, py, tx, ty);

  let moveDir: Direction | null = null;

  if (clearShot) {
    const aim = alignedRow ? hDir : vDir;
    if (pt.dir !== aim) {
      moveDir = aim;
    } else if (dist < (b.mainGun === 'scatter' ? 40 : 56)) {
      const back = ((aim + 2) & 3) as Direction;
      if (canStep(back)) moveDir = back;
    } else if (b.mainGun === 'scatter' && dist > 96 && canStep(aim)) {
      moveDir = aim;
    }
    inp.fireNormal = true;
    if (pt.dir === aim && b.subWeapon !== WeaponType.Mine && pt.specialAmmo > 0 && (isBig || dist < 160)) {
      inp.fireSpecial = true;
    }
  } else {
    const gtx = Math.round((tx - 16) / TILE_SIZE);
    const gty = Math.round((ty - 16) / TILE_SIZE);
    const key = gty * MAP_COLS + gtx;
    if (!mem.bfs || engine.tickCount - mem.bfsTick >= 10 || mem.bfsKey !== key) {
      const minT = b.mainGun === 'scatter' ? 3 : 6;
      const maxT = b.mainGun === 'scatter' ? 8 : 20;
      const avoid = hasFrontShield && targetTank ? targetTank.dir : null;
      mem.bfs = bfsToLane(engine, gtx, gty, amphi, minT, maxT, avoid);
      mem.bfsTick = engine.tickCount;
      mem.bfsKey = key;
    }
    const ptx = Math.round(pt.x / TILE_SIZE);
    const pty = Math.round(pt.y / TILE_SIZE);
    let bestV = 1 << 28;
    let bestD: Direction | null = null;
    for (let d = 0; d < 4; d++) {
      const nx = ptx + DIR_DX[d];
      const ny = pty + DIR_DY[d];
      if (nx < 1 || ny < 1 || nx > MAP_COLS - 3 || ny > MAP_ROWS - 3) continue;
      const v = mem.bfs[ny * MAP_COLS + nx];
      if (v < bestV) {
        bestV = v;
        bestD = d as Direction;
      }
    }
    moveDir = bestD ?? (Math.abs(dx) < Math.abs(dy) ? hDir : vDir);
    // Shoot brick walls blocking our path
    if (moveDir !== null) {
      const btx = Math.round(pt.x / TILE_SIZE) + DIR_DX[moveDir];
      const bty = Math.round(pt.y / TILE_SIZE) + DIR_DY[moveDir];
      for (let oy = 0; oy <= 1; oy++) {
        for (let ox = 0; ox <= 1; ox++) {
          const t1 = engine.map.get1(btx + ox, bty + oy);
          if (t1 >= 24 && t1 < 40) inp.fireNormal = true;
        }
      }
    }
  }

  if (b.subWeapon === WeaponType.Mine && pt.specialAmmo > 0 && dist < 110 && engine.tickCount % 40 === 0) {
    inp.fireSpecial = true;
  }
  if (!inp.fireNormal && canShootNow()) inp.fireNormal = true;
  setDir(inp, moveDir);
  return inp;
}

function runSim(seed: number, build: BuildSpec, battle: BattleSpec, sustainedMode: boolean): SimMetrics {
  resetEntityIdCounter();
  const engine = new GameEngine([], {}, seed);
  engine.difficulty = 2;
  engine.setBattle(new BattleManager().getBattle(ROGUELIKE_BATTLE_ID)!);
  const host = new ModHost(engine);
  host.register(ironProtocolMod, { defaultEnabled: true });

  const protocol = battle.protocol ?? 0;
  const chassisId = build.chassisId ?? 'vanguard';
  const run = createFreshRunState(chassisId, protocol);
  run.act = battle.act;
  run.sectorMap = generateSectorMap(battle.act, protocol, engine.rng);

  const p1 = createPlayerBuildFromChassis(1, chassisId, protocol);
  if (build.mainGun) p1.mainGun = build.mainGun;
  if (build.mainLevel) p1.mainLevel = build.mainLevel;
  if (build.subWeapon !== undefined) p1.subWeapon = build.subWeapon;
  if (build.subLevel) p1.subLevel = build.subLevel;
  for (const r of build.relics ?? []) grantRelicToBuild(p1, r, true, run);
  syncBuildCapacities(p1);
  p1.hull = p1.maxHull;
  p1.shield = p1.maxShield;
  run.players['1'] = p1;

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

  engine.twoPlayerMode = false;
  engine.players[0].joined = true;
  engine.players[0].lives = 1;
  engine.players[1].joined = false;
  engine.players[1].lives = 0;
  engine.setModData(ROGUELIKE_MOD_ID, run);
  engine.beginStage(true);

  for (let i = 0; i < 140; i++) {
    engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    if (engine.state === 'playing') break;
  }

  const liveRun = getRunState(engine);
  const startMaxHull = liveRun.players['1'].maxHull;
  const startFlag = liveRun.flagHp;
  const mem: BotMem = { bfsTick: -999, bfsKey: -1, bfs: null, latchDir: null, latchTicks: 0 };

  let hullDmgTaken = 0;
  let prevArmor = startMaxHull;
  let cleared = false;
  const maxTicks = (battle.maxSeconds ?? 120) * 50;
  let ticks = 0;

  while (ticks < maxTicks) {
    const pt = engine.tanks.find((t) => t.isPlayer && t.playerNum === 1 && !t.dead);
    if (sustainedMode && pt) {
      if (pt.armor < prevArmor) {
        hullDmgTaken += prevArmor - pt.armor;
        pt.armor = startMaxHull;
        liveRun.players['1'].hull = startMaxHull;
      }
      prevArmor = pt.armor;
    }

    const inp = botStep(engine, liveRun, mem);
    engine.stepFixedTick(FIXED_TICK_MS, inp, emptyInput());
    ticks++;

    if (engine.state === 'stage_out') {
      cleared = engine.stageOut?.won ?? false;
      break;
    }
    if (engine.state === 'stage_score') {
      cleared = true;
      break;
    }
    if (engine.state === 'game_over') {
      cleared = false;
      break;
    }
  }

  if (!sustainedMode) {
    const pt = engine.tanks.find((t) => t.isPlayer && t.playerNum === 1 && !t.dead);
    hullDmgTaken = Math.max(0, startMaxHull - (pt ? pt.armor : 0));
  }

  const sec = ticks / 50;
  return {
    cleared,
    ttkSec: sec,
    hullDmgTaken,
    survivedClean: cleared && hullDmgTaken < startMaxHull,
    baseLost: Math.max(0, startFlag - liveRun.flagHp),
    kills: liveRun.stats.kills,
    dps: sec > 0 ? liveRun.stats.damageDealt / sec : 0,
    goldEarned: liveRun.stats.goldEarned,
  };
}

function batch(build: BuildSpec, battle: BattleSpec, seeds: number[], sustained: boolean) {
  let clr = 0, surv = 0, sec = 0, dmg = 0, dps = 0, gold = 0;
  for (const s of seeds) {
    const r = runSim(s, build, battle, sustained);
    if (r.cleared) clr++;
    if (r.survivedClean) surv++;
    sec += r.ttkSec;
    dmg += r.hullDmgTaken;
    dps += r.dps;
    gold += r.goldEarned;
  }
  const n = seeds.length;
  return {
    clrPct: (clr / n) * 100,
    survPct: (surv / n) * 100,
    avgSec: sec / n,
    avgHullDmg: dmg / n,
    avgDps: dps / n,
    avgGold: gold / n,
  };
}

const S5 = [101, 202, 303, 404, 505];

// ---------------------------------------------------------------------------
// 1. ALL 8 BOSSES — SUSTAINED TTK & HITS TAKEN (Exact Relative Difficulty)
// ---------------------------------------------------------------------------
console.log('=== 1. ALL 8 ACT BOSSES (Sustained TTK & Hull Damage Taken, Typical Act Build) ===');
const TYP: Record<number, BuildSpec> = {
  1: { label: 'A1', chassisId: 'vanguard', mainGun: 'standard', mainLevel: 2, subWeapon: WeaponType.Rapid, subLevel: 1, relics: ['reactive_armor', 'quick_breech', 'turbo_tracks'] },
  2: { label: 'A2', chassisId: 'vanguard', mainGun: 'standard', mainLevel: 2, subWeapon: WeaponType.Explose, subLevel: 2, relics: ['reactive_armor', 'quick_breech', 'turbo_tracks', 'capacitor_cell', 'pressure_chamber', 'kinetic_penetrator'] },
  3: { label: 'A3', chassisId: 'vanguard', mainGun: 'standard', mainLevel: 3, subWeapon: WeaponType.Armor, subLevel: 2, relics: ['reactive_armor', 'reactive_armor', 'quick_breech', 'turbo_tracks', 'capacitor_cell', 'shield_regenerator', 'hunter_protocol', 'kinetic_penetrator', 'salvo_core'] },
};

for (const b of BOSS_LIST) {
  const act = b.spec.acts[0];
  const r = batch(TYP[act], { act, floor: 11, nodeType: 'boss', bossId: b.spec.id, maxSeconds: 140 }, S5, true);
  console.log(`Act ${act} | ${b.spec.id.padEnd(20)} (HP=${String(b.spec.baseHp).padStart(3)}) | Clear=${r.clrPct.toFixed(0).padStart(3)}% | TTK=${r.avgSec.toFixed(1).padStart(5)}s | HullDmgTaken=${r.avgHullDmg.toFixed(1).padStart(4)} | DPS=${r.avgDps.toFixed(2)}`);
}

// ---------------------------------------------------------------------------
// 2. OP STEAMROLL BUILDS vs TYPICAL (Act 2 Twins & Act 3 Omega + Act 3 Mirror)
// ---------------------------------------------------------------------------
console.log('\n=== 2. STEAMROLL / OP BUILDS vs TYPICAL (Sustained TTK & HullDmgTaken) ===');
const BUILDS: BuildSpec[] = [
  { label: 'Act3 Typical (Std3 + 9 relics)', ...TYP[3] },
  { label: 'OP1: Gatling3 + Breech x2 + SiegeBreech (Tempest)', chassisId: 'tempest', mainGun: 'gatling', mainLevel: 3, subWeapon: WeaponType.Rapid, subLevel: 2, relics: ['quick_breech', 'quick_breech', 'boss_heavy_breech', 'reactive_armor'] },
  { label: 'OP2: Scatter3 + SiegeBreech + KineticPen', chassisId: 'scavenger', mainGun: 'scatter', mainLevel: 3, subWeapon: WeaponType.Explose, subLevel: 2, relics: ['boss_heavy_breech', 'kinetic_penetrator', 'choke_bore', 'quick_breech'] },
  { label: 'OP3: Std3 + Breech x2 + ChronoCore + DoubleTap', chassisId: 'vanguard', mainGun: 'standard', mainLevel: 3, subWeapon: WeaponType.Rapid, subLevel: 2, relics: ['quick_breech', 'quick_breech', 'boss_hyper_overclock', 'double_tap', 'reactive_armor'] },
  { label: 'OP4: Shield Turtle (Cap2+Dyn2+EMP+Moon)', chassisId: 'bastion', mainGun: 'standard', mainLevel: 2, subWeapon: WeaponType.Armor, subLevel: 2, relics: ['capacitor_cell', 'capacitor_cell', 'shield_regenerator', 'shield_regenerator', 'shield_discharge', 'turbo_tracks'] },
  { label: 'OP5: Gatling3 + Breech2 + Siege + Salvo + Kinetic', chassisId: 'tempest', mainGun: 'gatling', mainLevel: 3, subWeapon: WeaponType.Rapid, subLevel: 2, relics: ['quick_breech', 'quick_breech', 'boss_heavy_breech', 'salvo_core', 'kinetic_penetrator'] },
  { label: 'OP6: Railgun3 + Autoloader + Spotter + Bipod', chassisId: 'falcon', mainGun: 'railgun', mainLevel: 3, subWeapon: WeaponType.Armor, subLevel: 2, relics: ['autoloader', 'spotter_scope', 'static_sniper', 'quick_breech', 'reactive_armor'] },
];

for (const bd of BUILDS) {
  const m3 = batch(bd, { act: 3, floor: 11, nodeType: 'boss', bossId: 'mirror_ace', maxSeconds: 120 }, S5, true);
  const t2 = batch(bd, { act: 2, floor: 11, nodeType: 'boss', bossId: 'twin_rail_striders', maxSeconds: 120 }, S5, true);
  console.log(`${bd.label.padEnd(52)} | A2 Twins: TTK=${t2.avgSec.toFixed(1).padStart(5)}s HDmg=${t2.avgHullDmg.toFixed(1).padStart(4)} DPS=${t2.avgDps.toFixed(1).padStart(4)} | A3 Mirror: TTK=${m3.avgSec.toFixed(1).padStart(5)}s HDmg=${m3.avgHullDmg.toFixed(1).padStart(4)} DPS=${m3.avgDps.toFixed(1).padStart(4)}`);
}

// ---------------------------------------------------------------------------
// 3. ALL 7 MAIN GUNS AT LV1, LV2, LV3 (Sustained vs Act 1 Inferno Juggernaut)
// ---------------------------------------------------------------------------
console.log('\n=== 3. ALL 7 MAIN GUNS (Lv1 / Lv2 / Lv3 vs Act 1 Inferno Juggernaut, No Sub-Weapon) ===');
for (const g of MAIN_GUNS) {
  const r1 = batch({ label: g.id, chassisId: 'vanguard', mainGun: g.id, mainLevel: 1, subWeapon: WeaponType.Mine, subLevel: 1 }, { act: 1, floor: 11, nodeType: 'boss', bossId: 'inferno_juggernaut', maxSeconds: 140 }, S5, true);
  const r2 = batch({ label: g.id, chassisId: 'vanguard', mainGun: g.id, mainLevel: 2, subWeapon: WeaponType.Mine, subLevel: 1 }, { act: 1, floor: 11, nodeType: 'boss', bossId: 'inferno_juggernaut', maxSeconds: 140 }, S5, true);
  const r3 = batch({ label: g.id, chassisId: 'vanguard', mainGun: g.id, mainLevel: 3, subWeapon: WeaponType.Mine, subLevel: 1 }, { act: 1, floor: 11, nodeType: 'boss', bossId: 'inferno_juggernaut', maxSeconds: 140 }, S5, true);
  console.log(`${g.id.padEnd(10)} | Lv1: TTK=${r1.avgSec.toFixed(1).padStart(5)}s DPS=${r1.avgDps.toFixed(2)} | Lv2: TTK=${r2.avgSec.toFixed(1).padStart(5)}s DPS=${r2.avgDps.toFixed(2)} | Lv3: TTK=${r3.avgSec.toFixed(1).padStart(5)}s DPS=${r3.avgDps.toFixed(2)}`);
}

// ---------------------------------------------------------------------------
// 4. RELIC A/B IMPACT ON ACT 1 INFERNO & ACT 2 ELITE (Sustained TTK & HullDmgTaken)
// ---------------------------------------------------------------------------
console.log('\n=== 4. RELIC A/B IMPACT (Baseline = Vanguard Std Lv2, Sustained TTK & HullDmgTaken) ===');
const BASE: BuildSpec = { label: 'Base', chassisId: 'vanguard', mainGun: 'standard', mainLevel: 2, subWeapon: WeaponType.Rapid, subLevel: 1, relics: [] };
const B_BOSS: BattleSpec = { act: 1, floor: 11, nodeType: 'boss', bossId: 'inferno_juggernaut', maxSeconds: 140 };
const B_ELITE: BattleSpec = { act: 2, floor: 4, nodeType: 'elite', maxSeconds: 120 };

const baseB = batch(BASE, B_BOSS, S5, true);
const baseE = batch(BASE, B_ELITE, S5, true);
console.log(`BASELINE               | Boss: TTK=${baseB.avgSec.toFixed(1).padStart(5)}s HDmg=${baseB.avgHullDmg.toFixed(1).padStart(4)} DPS=${baseB.avgDps.toFixed(2)} | Elite: TTK=${baseE.avgSec.toFixed(1).padStart(5)}s HDmg=${baseE.avgHullDmg.toFixed(1).padStart(4)} DPS=${baseE.avgDps.toFixed(2)}`);

const TEST_RELICS = [
  // Suspected weak / zero-impact
  'high_velocity', 'extended_barrel', 'gyro_stabilizer', 'ember_tracks', 'extended_mag',
  'shockwave_amplifier', 'cryo_capacitor', 'aegis_extender', 'sabot_rounds',
  // Strong benchmarks
  'quick_breech', 'turbo_tracks', 'pressure_chamber', 'hunter_protocol', 'autoloader', 'double_tap', 'capacitor_cell', 'aux_moon_shield',
  // Boss & signature relics
  'kinetic_penetrator', 'boss_heavy_breech', 'boss_hyper_overclock', 'salvo_core',
  'auto_turret', 'boss_orbital_strike', 'boss_overdrive_engine', 'boss_berserker_chip',
  'boss_minelord', 'sig_mirror_lens', 'sig_crusher_plow', 'sig_glacier_heart',
  'sig_hive_swarm', 'sig_omega_reactor', 'sig_queen_crown', 'sig_inferno_core',
];

for (const rid of TEST_RELICS) {
  const sp: BuildSpec = { ...BASE, relics: [rid] };
  const rb = batch(sp, B_BOSS, S5, true);
  const re = batch(sp, B_ELITE, S5, true);
  const dTb = ((rb.avgSec - baseB.avgSec) / baseB.avgSec) * 100;
  const dHb = rb.avgHullDmg - baseB.avgHullDmg;
  const dTe = ((re.avgSec - baseE.avgSec) / baseE.avgSec) * 100;
  const dHe = re.avgHullDmg - baseE.avgHullDmg;
  const rar = (RELICS.find((x) => x.id === rid)?.rarity ?? '?').slice(0, 4).padEnd(4);
  console.log(
    `${rar} ${rid.padEnd(22)} | Boss: dTTK=${(dTb >= 0 ? '+' : '') + dTb.toFixed(0).padStart(3)}% dHDmg=${(dHb >= 0 ? '+' : '') + dHb.toFixed(1).padStart(5)} | Elite: dTTK=${(dTe >= 0 ? '+' : '') + dTe.toFixed(0).padStart(3)}% dHDmg=${(dHe >= 0 ? '+' : '') + dHe.toFixed(1).padStart(5)}`
  );
}

// ---------------------------------------------------------------------------
// 5. ARCHETYPE-SPECIFIC RELIC A/B (Shield / Fire / Ricochet on their INTENDED chassis!)
// ---------------------------------------------------------------------------
console.log('\n=== 5. ARCHETYPE-SPECIFIC RELICS ON THEIR INTENDED CHASSIS (Act 2 Elite, Sustained) ===');
const shieldBase: BuildSpec = { label: 'Amphibian', chassisId: 'amphibian', mainGun: 'twin', mainLevel: 2, relics: [] };
const sb = batch(shieldBase, B_ELITE, S5, true);
console.log(`Shield Base (Amphibian) | TTK=${sb.avgSec.toFixed(1)}s HDmg=${sb.avgHullDmg.toFixed(1)} DPS=${sb.avgDps.toFixed(2)}`);
for (const rid of ['capacitive_breech', 'recoil_barrier', 'shield_discharge', 'shield_regenerator', 'momentum_barrier']) {
  const r = batch({ ...shieldBase, relics: [rid] }, B_ELITE, S5, true);
  console.log(`   +${rid.padEnd(20)} | dTTK=${(((r.avgSec - sb.avgSec) / sb.avgSec) * 100).toFixed(0).padStart(4)}% dHDmg=${(r.avgHullDmg - sb.avgHullDmg).toFixed(1).padStart(5)}`);
}

const fireBase: BuildSpec = { label: 'Pyromancer', chassisId: 'pyromancer', mainGun: 'standard', mainLevel: 2, subWeapon: WeaponType.Fire, subLevel: 2, relics: ['incendiary_tip'] };
const fb = batch(fireBase, B_ELITE, S5, true);
console.log(`Fire Base (Pyromancer)  | TTK=${fb.avgSec.toFixed(1)}s HDmg=${fb.avgHullDmg.toFixed(1)} DPS=${fb.avgDps.toFixed(2)}`);
for (const rid of ['ember_tracks', 'scorch_marker', 'pyro_detonator', 'boss_afterburner']) {
  const r = batch({ ...fireBase, relics: [...fireBase.relics!, rid] }, B_ELITE, S5, true);
  console.log(`   +${rid.padEnd(20)} | dTTK=${(((r.avgSec - fb.avgSec) / fb.avgSec) * 100).toFixed(0).padStart(4)}% dHDmg=${(r.avgHullDmg - fb.avgHullDmg).toFixed(1).padStart(5)}`);
}

const ricoBase: BuildSpec = { label: 'Ricochet', chassisId: 'vanguard', mainGun: 'ricochet', mainLevel: 2, relics: [] };
const rb = batch(ricoBase, B_ELITE, S5, true);
console.log(`Ricochet Base (Rico2)   | TTK=${rb.avgSec.toFixed(1)}s HDmg=${rb.avgHullDmg.toFixed(1)} DPS=${rb.avgDps.toFixed(2)}`);
for (const rid of ['rubber_shells', 'ricochet_alloy', 'ricochet_seeker', 'splinter_ricochet', 'boss_pinball']) {
  const r = batch({ ...ricoBase, relics: [rid] }, B_ELITE, S5, true);
  console.log(`   +${rid.padEnd(20)} | dTTK=${(((r.avgSec - rb.avgSec) / rb.avgSec) * 100).toFixed(0).padStart(4)}% dHDmg=${(r.avgHullDmg - rb.avgHullDmg).toFixed(1).padStart(5)}`);
}
