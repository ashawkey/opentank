import { CookieType, DIFFICULTIES, MAP_COLS, MAP_ROWS, PLAY_COLS, TILE_SIZE } from '../../../../data/constants';
import type { StageData } from '../../../../data/stageLoader';
import { createEnemyTank } from '../../../../engine/entities';
import type { GameEngine } from '../../../../engine/gameEngine';
import type { DelphiRng } from '../../../../engine/rng';
import type { LocalizedText } from '../../../modHost';
import { gauge, line, pattern, ring } from '../render/pixelDraw';
import { promoteTankToElite } from '../systems/combatSystem';
import type { RunState } from '../types';
import { CRATE_STYLE, VaultLoot, placeVaultLoot, pruneVaultCrates, resetVaultState, rollVaultLoot } from './vaultCrates';

/**
 * Treasure Vault node variants. The variant is drawn with the sector map (stored in SectorNode.envTag)
 * so it shows on the map before the player commits. Stage-side hooks edit the generated StageData
 * (playable tile coords, layer index = y * 40 + x); `populate` runs once the battlefield is
 * initialized (engine coords: internal tile = playable tile + 1).
 */
export interface VaultVariantDef {
  id: string;
  name: LocalizedText;
  /** One-line description shown on the sector map tooltip */
  desc: LocalizedText;
  /** Relative draw weight */
  weight: number;
  /** Earliest Act this variant can appear in (default 1) */
  minAct?: number;
  /** Rects [x, y, w, h] (playable tiles) the generator keeps empty */
  reserveRects: readonly (readonly [number, number, number, number])[];
  /** 2x2 spots (playable tile coords) kept clear and reachable */
  anchors: readonly (readonly [number, number])[];
  /** Template tags never used for this variant (default ['dig']) */
  excludeTags?: readonly ('open' | 'dig' | 'boss_ok')[];
  /** Draws the vault structure into the generated stage */
  build(stage: StageData, rng: DelphiRng): void;
  /** Places treasure / guards / hazards after the battlefield is initialized */
  populate(engine: GameEngine, run: RunState): void;
  /** Optional 50Hz tick during the vault battle (timers, locks, crate pickups) */
  tick?(engine: GameEngine, run: RunState, dt: number): void;
  /** Optional playfield overlay (ox / oy = engine-to-screen offset, i.e. -16) */
  renderOverlay?(ctx: CanvasRenderingContext2D, engine: GameEngine, run: RunState, ox: number, oy: number, tick: number): void;
}

/** Spawns a long-lived treasure cookie at an internal tile coordinate */
export function placeTreasure(engine: GameEngine, tx: number, ty: number, cookie: CookieType, lifeMs = 45000): void {
  engine.spawnCookieAt(tx * TILE_SIZE, ty * TILE_SIZE, cookie, lifeMs);
  const last = engine.cookies[engine.cookies.length - 1];
  if (last) {
    last.targetX = tx * TILE_SIZE;
    last.targetY = ty * TILE_SIZE;
  }
}

export const CENTRAL_VAULT: VaultVariantDef = {
  id: 'central_vault',
  name: { en: 'Central Vault', zh: '中央金库' },
  desc: { en: 'A walled vault in the middle of the field, open to the west.', zh: '战场中央的围墙金库，西侧可以突入。' },
  weight: 6,
  // Treasure vault (walls drawn below) plus a 1-tile margin; reachable from its west side
  reserveRects: [[15, 10, 10, 9]],
  anchors: [[13, 13]],
  build(stage) {
    for (let y = 11; y <= 17; y++) {
      for (let x = 16; x <= 23; x++) {
        const isEdge = x === 16 || x === 23 || y === 11 || y === 17;
        if (isEdge) {
          stage.layer1[y * PLAY_COLS + x] = (x + y) % 2 === 0 ? 40 : 24; // Concrete & Brick vault
        } else {
          stage.layer1[y * PLAY_COLS + x] = -1;
          stage.layer0[y * PLAY_COLS + x] = -1;
        }
      }
    }
  },
  populate(engine, run) {
    resetVaultState(run);
    // Gold caches inside the central vault (treasure caches also repair 2 Hull)
    const coords: [number, number][] = [[18, 13], [22, 13], [20, 15], [18, 16], [22, 16]];
    const cookies: CookieType[] = [
      CookieType.Score2000,
      CookieType.Score1000,
      CookieType.MaxSpeedPower,
      CookieType.Score1000,
      CookieType.Score2000,
    ];
    coords.forEach(([tx, ty], i) => placeTreasure(engine, tx, ty, cookies[i]));
  },
};

// ---------------------------------------------------------------- shared helpers

type Spot = readonly [number, number];

const setTile = (stage: StageData, x: number, y: number, t1: number, t0 = -1) => {
  stage.layer1[y * PLAY_COLS + x] = t1;
  stage.layer0[y * PLAY_COLS + x] = t0;
};

/** Wall cells (playable coords) of the box x0..x1, y0..y1 */
function boxEdge(x0: number, y0: number, x1: number, y1: number): Spot[] {
  const out: Spot[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) if (x === x0 || x === x1 || y === y0 || y === y1) out.push([x, y]);
  }
  return out;
}

/** Places loot rolled from `table` on `spots` (2x2 playable coords) */
function placeLoot(engine: GameEngine, run: RunState, spots: readonly Spot[], table: readonly (readonly [VaultLoot, number])[], lifeMs = 45000): void {
  const loot = rollVaultLoot(engine.rng, table, spots.length);
  spots.forEach(([x, y], i) => placeVaultLoot(engine, run, x, y, loot[i], lifeMs));
}

function vaultFloat(engine: GameEngine, px: number, py: number, en: string, zh: string): void {
  engine.spawnFloatingText(en, (px + 1) * TILE_SIZE - 24, (py + 1) * TILE_SIZE, 'Text', { kind: 'localized', en, zh });
}

function pruneSometimes(engine: GameEngine, run: RunState): void {
  if (engine.tickCount % 25 === 0) pruneVaultCrates(engine, run);
}

const BADGE_DARK = '#111111';

/** Badge + ring over every special crate so the player can tell crates apart */
export function renderVaultCrates(ctx: CanvasRenderingContext2D, engine: GameEngine, run: RunState, ox: number, oy: number, tick: number): void {
  const crates = run.vault?.crates;
  if (!crates) return;
  for (const c of engine.cookies) {
    const kind = c.dead ? undefined : crates[String(c.id)];
    if (!kind) continue;
    const style = CRATE_STYLE[kind];
    const cx = c.x + 16 + ox;
    const cy = c.y + 16 + oy;
    ring(ctx, cx, cy, 17, style.color, { dash: 5, gap: 3, phase: tick >> 1 });
    const bob = (tick >> 3) & 1;
    pattern(ctx, style.rows, { X: BADGE_DARK, C: style.color, W: '#ffffff' }, cx - 3, c.y + oy - 9 - bob);
  }
}

// ---------------------------------------------------------------- 1. Scattered Caches

/** Candidate cache spots spread over the field (6-8 of them get a cache) */
const SCATTER_SPOTS: readonly Spot[] = [
  [4, 6], [34, 6], [11, 12], [27, 12], [4, 19], [34, 19], [19, 15], [10, 23], [28, 23],
];
export const SCATTER_LIFE_MS = 15000;

export const SCATTERED_CACHES: VaultVariantDef = {
  id: 'scattered_caches',
  name: { en: 'Scattered Caches', zh: '散落补给' },
  desc: {
    en: '6-8 supply caches spread over the field that expire in ~20s, while every enemy hunts you.',
    zh: '战场各处散落 6-8 个补给箱，约 20 秒后消失，所有敌军都会主动追猎你。',
  },
  weight: 6,
  reserveRects: [],
  anchors: SCATTER_SPOTS,
  build(stage) {
    stage.enemyAppearMax = Math.min(14, stage.enemyAppearMax + 2);
  },
  populate(engine, run) {
    const vault = resetVaultState(run);
    vault.vars.hunt = 1;
    const spots = SCATTER_SPOTS.slice();
    const keep = 6 + engine.rng.random(3);
    while (spots.length > keep) spots.splice(engine.rng.random(spots.length), 1);
    placeLoot(
      engine,
      run,
      spots,
      [[CookieType.Score1000, 18], [CookieType.Score2000, 12], ['gold', 14], ['repair', 12], ['ammo', 12], ['weapon', 6], ['relic', 8], [CookieType.ArmorUp, 8]],
      SCATTER_LIFE_MS
    );
    vaultFloat(engine, 17, 13, 'GRAB THE CACHES - HUNTERS INBOUND!', '快抢补给——敌军正在追猎！');
  },
  tick(engine, run) {
    pruneSometimes(engine, run);
  },
  renderOverlay: renderVaultCrates,
};

// ---------------------------------------------------------------- 2. Sealed Vault

/** Iron vault box (playable coords) with its gate on the south wall */
const SEAL_BOX = { x0: 15, y0: 9, x1: 24, y1: 16 } as const;
const SEAL_GATE: readonly Spot[] = [[19, 16], [20, 16]];
const SEAL_RING = boxEdge(SEAL_BOX.x0, SEAL_BOX.y0, SEAL_BOX.x1, SEAL_BOX.y1);
const SEAL_PYLONS: readonly Spot[] = [[3, 8], [35, 8], [8, 21]];
const SEAL_LOOT: readonly Spot[] = [[16, 10], [19, 10], [22, 10], [16, 13], [19, 13], [22, 13]];
/** Lock pylons are 2x2 cracked concrete (2 hits per tile) */
const PYLON_TILE = 48;

/** Remaining wall hits of an engine tile (bricks 1, concrete 1..4) */
function wallHits(t: number): number {
  if (t >= 40 && t <= 55) return (59 - t) >> 2;
  return t >= 24 && t <= 39 ? 1 : 0;
}

export const SEALED_VAULT: VaultVariantDef = {
  id: 'sealed_vault',
  name: { en: 'Sealed Vault', zh: '封印宝库' },
  desc: {
    en: 'An iron vault that stays sealed until the 3 lock pylons around the map are shot down.',
    zh: '钢铁宝库处于封印状态，必须先击毁地图各处的 3 座锁定塔才能打开。',
  },
  weight: 6,
  // Vault box plus a 2-tile margin; the south gate opens onto the entrance anchor
  reserveRects: [[13, 7, 14, 12]],
  anchors: [[19, 17], ...SEAL_PYLONS],
  build(stage, rng) {
    for (let y = SEAL_BOX.y0 + 1; y < SEAL_BOX.y1; y++) {
      for (let x = SEAL_BOX.x0 + 1; x < SEAL_BOX.x1; x++) setTile(stage, x, y, -1);
    }
    for (const [x, y] of SEAL_RING) setTile(stage, x, y, 56 + rng.random(4));
  },
  populate(engine, run) {
    const vault = resetVaultState(run);
    vault.vars.sealed = 1;
    vault.pylons = SEAL_PYLONS.map(([ax, ay]) => {
      for (let dy = 1; dy <= 2; dy++) {
        for (let dx = 1; dx <= 2; dx++) engine.map.set1(ax + dx, ay + dy, PYLON_TILE + engine.rng.random(4), false);
      }
      return { tx: ax + 1, ty: ay + 1, hp: 8, maxHp: 8, alive: true };
    });
    placeLoot(engine, run, SEAL_LOOT, [['gold', 20], ['repair', 14], ['weapon', 12], ['relic', 16], ['cursed', 6], [CookieType.Score2000, 10], ['ammo', 8]], 90000);
    vaultFloat(engine, 15, 18, 'SHOOT THE 3 LOCK PYLONS!', '击毁 3 座锁定塔！');
  },
  tick(engine, run) {
    const vault = run.vault;
    if (!vault?.pylons) return;
    pruneSometimes(engine, run);
    if (vault.vars.sealed !== 1) return;
    let alive = 0;
    for (const p of vault.pylons) {
      if (!p.alive) continue;
      let hp = 0;
      for (let dy = 0; dy <= 1; dy++) for (let dx = 0; dx <= 1; dx++) hp += wallHits(engine.map.get1(p.tx + dx, p.ty + dy));
      p.hp = hp;
      if (hp > 0) {
        alive++;
        continue;
      }
      p.alive = false;
      const cx = p.tx * TILE_SIZE + 16;
      const cy = p.ty * TILE_SIZE + 16;
      engine.spawnExplosion(cx, cy, 1, 0, 1);
      engine.playSfx('ExploseShort1');
      const left = vault.pylons.filter((q) => q.alive).length;
      engine.spawnFloatingText(`LOCK DOWN! ${left} LEFT`, cx - 28, cy - 12, 'Text2', { kind: 'localized', en: `LOCK DOWN! ${left} LEFT`, zh: `锁定塔摧毁！剩余 ${left}` });
    }
    if (alive > 0) {
      // Sealed: the iron shell cannot be breached (AP / blasts are patched back)
      for (const [x, y] of SEAL_RING) {
        if (engine.map.get1(x + 1, y + 1) < 56) engine.map.set1(x + 1, y + 1, 56, false);
      }
      return;
    }
    vault.vars.sealed = 0;
    for (const [x, y] of SEAL_RING) {
      const gate = SEAL_GATE.some(([gx, gy]) => gx === x && gy === y);
      engine.map.set1(x + 1, y + 1, gate ? -1 : 24 + engine.rng.random(4), false);
    }
    engine.playSfx('Reware', 0.4);
    vaultFloat(engine, 16, 12, 'VAULT UNSEALED!', '宝库封印解除！');
  },
  renderOverlay(ctx, engine, run, ox, oy, tick) {
    renderVaultCrates(ctx, engine, run, ox, oy, tick);
    const vault = run.vault;
    if (!vault?.pylons || vault.vars.sealed !== 1) return;
    const vx = (SEAL_BOX.x0 + SEAL_BOX.x1 + 3) * 8 + ox;
    const vy = (SEAL_BOX.y0 + SEAL_BOX.y1 + 3) * 8 + oy;
    for (const p of vault.pylons) {
      if (!p.alive) continue;
      const gx = p.tx * TILE_SIZE + 16 + ox;
      const gy = p.ty * TILE_SIZE + 16 + oy;
      ring(ctx, gx, gy, 20, '#c084fc', { dash: 4, gap: 3, phase: tick >> 1 });
      line(ctx, gx, gy, vx, vy, 'rgba(192,132,252,0.45)', { dash: 1, gap: 5, phase: -tick });
      gauge(ctx, gx - 12, gy + 21, 24, 2, p.hp / Math.max(1, p.maxHp), '#c084fc', { frame: false });
    }
  },
};

// ---------------------------------------------------------------- 3. Guarded Vault

const GUARD_BOX = { x0: 27, y0: 10, x1: 36, y1: 17 } as const;
const GUARD_ENTRANCE: Spot = [25, 13];
const GUARD_LOOT: readonly Spot[] = [[30, 11], [33, 11], [30, 15], [33, 15], [34, 13]];

export const GUARDED_VAULT: VaultVariantDef = {
  id: 'guarded_vault',
  name: { en: 'Guarded Vault', zh: '守卫宝库' },
  desc: {
    en: 'A rich east-side vault held by an elite Vault Guardian that drops a relic crate.',
    zh: '东侧宝库藏有丰厚战利品，由一台精英「宝库守卫」把守，击毁它会掉落遗物箱。',
  },
  weight: 6,
  // Vault box plus a 2-tile margin; the west wall has a 2-tile opening onto the entrance anchor
  reserveRects: [[25, 8, 14, 12]],
  anchors: [GUARD_ENTRANCE],
  build(stage) {
    for (const [x, y] of boxEdge(GUARD_BOX.x0, GUARD_BOX.y0, GUARD_BOX.x1, GUARD_BOX.y1)) {
      const gate = x === GUARD_BOX.x0 && (y === 13 || y === 14);
      setTile(stage, x, y, gate ? -1 : (x + y) % 2 === 0 ? 40 : 24);
    }
  },
  populate(engine, run) {
    const vault = resetVaultState(run);
    const archPool = run.act === 1 ? [7, 11, 13, 17] : [13, 15, 19, 23];
    const tank = createEnemyTank(archPool[engine.rng.random(archPool.length)], 29 * TILE_SIZE, 14 * TILE_SIZE, DIFFICULTIES[engine.difficulty], engine.rng);
    promoteTankToElite(engine, run, tank);
    engine.tanks.push(tank);
    vault.vars.guardian = tank.id;
    placeLoot(engine, run, GUARD_LOOT, [['gold', 18], ['repair', 14], ['weapon', 14], ['relic', 16], ['cursed', 8], [CookieType.Score2000, 10]], 90000);
  },
  tick(engine, run) {
    const vault = run.vault;
    if (!vault) return;
    pruneSometimes(engine, run);
    const id = vault.vars.guardian ?? 0;
    if (id <= 0) return;
    const alive = engine.tanks.some((t) => t.id === id && !t.dead) || engine.flyingTanks.some((f) => f.tank.id === id && !f.dead);
    if (alive) return;
    vault.vars.guardian = 0;
    placeVaultLoot(engine, run, GUARD_ENTRANCE[0], GUARD_ENTRANCE[1], 'relic', 60000);
    vaultFloat(engine, GUARD_ENTRANCE[0] - 2, GUARD_ENTRANCE[1] - 2, 'GUARDIAN DOWN! RELIC CRATE', '守卫已击毁！掉落遗物箱');
  },
  renderOverlay(ctx, engine, run, ox, oy, tick) {
    renderVaultCrates(ctx, engine, run, ox, oy, tick);
    const id = run.vault?.vars.guardian ?? 0;
    const g = id > 0 ? engine.tanks.find((t) => t.id === id && !t.dead) : undefined;
    if (g) ring(ctx, g.x + 16 + ox, g.y + 16 + oy, 22, '#f87171', { dash: 3, gap: 3, phase: -(tick >> 1) });
  },
};

// ---------------------------------------------------------------- 4. Minefield Vault

/** 2x2 reachability from the Flag apron (internal coords), blocking only water & indestructible walls */
function reachable2x2FromBase(engine: GameEngine): Uint8Array {
  const map = engine.map;
  const pass = (x: number, y: number) => {
    for (let dy = 0; dy <= 1; dy++) {
      for (let dx = 0; dx <= 1; dx++) {
        const t0 = map.get0(x + dx, y + dy);
        if (map.get1(x + dx, y + dy) >= 56 || (t0 >= 4 && t0 <= 7)) return false;
      }
    }
    return true;
  };
  const seen = new Uint8Array(MAP_COLS * MAP_ROWS);
  const q: [number, number][] = [[20, 26]];
  seen[26 * MAP_COLS + 20] = 1;
  while (q.length > 0) {
    const [x, y] = q.pop()!;
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 1 || ny < 1 || nx > MAP_COLS - 3 || ny > MAP_ROWS - 3 || seen[ny * MAP_COLS + nx] || !pass(nx, ny)) continue;
      seen[ny * MAP_COLS + nx] = 1;
      q.push([nx, ny]);
    }
  }
  return seen;
}

function shuffleInPlace<T>(arr: T[], rng: DelphiRng): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = rng.random(i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

export const MINEFIELD_VAULT: VaultVariantDef = {
  id: 'minefield_vault',
  name: { en: 'Minefield Vault', zh: '雷区宝库' },
  desc: {
    en: 'Treasure caches are scattered across the battlefield amid a hidden, randomized minefield.',
    zh: '宝藏散落在战场各处，同时随机埋设了大片隐形敌雷。',
  },
  weight: 6,
  reserveRects: [],
  anchors: [[9, 10], [29, 10], [19, 16]],
  build() {},
  populate(engine, run) {
    resetVaultState(run);
    const map = engine.map;
    const rng = engine.rng;
    const seen = reachable2x2FromBase(engine);

    // 1. Collect reachable 2x2 treasure spots across the battlefield (prefer open floor)
    const openSpots: Spot[] = [];
    const brickSpots: Spot[] = [];
    for (let ty = 5; ty <= 23; ty++) {
      for (let tx = 3; tx <= 37; tx++) {
        if (!seen[ty * MAP_COLS + tx]) continue;
        let hasWall = false;
        for (let dy = 0; dy <= 1; dy++) {
          for (let dx = 0; dx <= 1; dx++) {
            if (map.get1(tx + dx, ty + dy) >= 24) hasWall = true;
          }
        }
        const spot: Spot = [tx - 1, ty - 1]; // playable coords
        if (hasWall) brickSpots.push(spot);
        else openSpots.push(spot);
      }
    }
    shuffleInPlace(openSpots, rng);
    shuffleInPlace(brickSpots, rng);

    // Pick 6 well-separated treasure spots spread across the map
    const lootSpots: Spot[] = [];
    const targetLoot = 6;
    const tryPick = (pool: Spot[], minDist: number) => {
      for (const s of pool) {
        if (lootSpots.length >= targetLoot) break;
        if (lootSpots.some(([ox, oy]) => Math.hypot(s[0] - ox, s[1] - oy) < minDist)) continue;
        lootSpots.push(s);
      }
    };
    tryPick(openSpots, 8);
    tryPick(openSpots, 5);
    tryPick(brickSpots, 6);
    tryPick(openSpots, 3);
    tryPick(brickSpots, 3);
    if (lootSpots.length < 5) {
      for (const fallback of [[9, 10], [29, 10], [19, 16]] as const) {
        if (!lootSpots.some(([ox, oy]) => ox === fallback[0] && oy === fallback[1])) lootSpots.push(fallback);
      }
    }

    // Clear destructible bricks on any chosen treasure footprint so caches sit cleanly on the floor
    for (const [px, py] of lootSpots) {
      for (let dy = 1; dy <= 2; dy++) {
        for (let dx = 1; dx <= 2; dx++) {
          const t1 = map.get1(px + dx, py + dy);
          if (t1 >= 24 && t1 < 56) map.set1(px + dx, py + dy, -1, false);
        }
      }
    }

    // 2. Scatter hidden enemy mines randomly across passable tiles (avoiding spawns, base apron, and treasure footprints)
    const isOnLoot = (tx: number, ty: number) =>
      lootSpots.some(([px, py]) => tx >= px + 1 && tx <= px + 2 && ty >= py + 1 && ty <= py + 2);
    const isNearLoot = (tx: number, ty: number) =>
      lootSpots.some(([px, py]) => {
        const d = Math.hypot(tx - (px + 1.5), ty - (py + 1.5));
        return d >= 2 && d <= 4.5;
      });

    const nearCandidates: Spot[] = [];
    const fieldCandidates: Spot[] = [];
    for (let ty = 5; ty <= 24; ty++) {
      for (let tx = 2; tx <= 39; tx++) {
        // Keep base apron & player spawn corridor clear
        if (ty >= 23 && tx >= 13 && tx <= 28) continue;
        const t0 = map.get0(tx, ty);
        if (map.get1(tx, ty) >= 24 || (t0 >= 4 && t0 <= 7)) continue;
        if (isOnLoot(tx, ty)) continue;
        if (isNearLoot(tx, ty)) nearCandidates.push([tx, ty]);
        else fieldCandidates.push([tx, ty]);
      }
    }
    shuffleInPlace(nearCandidates, rng);
    shuffleInPlace(fieldCandidates, rng);

    const mineCount = 20 + rng.random(5); // 20..24 mines
    const placedMines: Spot[] = [];
    const addMinesFrom = (pool: Spot[], limit: number, minGap: number) => {
      for (const [tx, ty] of pool) {
        if (placedMines.length >= limit) break;
        if (placedMines.some(([mx, my]) => Math.hypot(tx - mx, ty - my) < minGap)) continue;
        placedMines.push([tx, ty]);
      }
    };
    addMinesFrom(nearCandidates, Math.min(10, mineCount), 2.2);
    addMinesFrom(fieldCandidates, mineCount, 2.5);
    addMinesFrom(nearCandidates, mineCount, 1.5);
    addMinesFrom(fieldCandidates, mineCount, 1.5);

    for (const [tx, ty] of placedMines) {
      const level = run.act >= 3 ? (rng.random(2) === 0 ? 3 : 2) : run.act === 2 ? (rng.random(2) === 0 ? 2 : 1) : rng.random(3) === 0 ? 2 : 1;
      engine.mines.push({
        id: run.nextLocalId++ + 800000,
        tileX: tx,
        tileY: ty,
        x: tx * TILE_SIZE + 8,
        y: ty * TILE_SIZE + 8,
        team: 0,
        ownerId: 0,
        level,
        life: 3,
        armMs: 400,
        alpha: 0.9,
        animPhase: 0,
        dead: false,
      });
    }

    placeLoot(engine, run, lootSpots, [['gold', 20], ['repair', 16], ['ammo', 10], ['weapon', 10], ['relic', 12], ['cursed', 8], [CookieType.Score2000, 14]], 90000);
    vaultFloat(engine, 15, 13, 'MINEFIELD! WATCH YOUR STEP!', '雷区寻宝！小心隐形地雷！');
  },
  tick(engine, run) {
    pruneSometimes(engine, run);
  },
  renderOverlay(ctx, engine, run, ox, oy, tick) {
    renderVaultCrates(ctx, engine, run, ox, oy, tick);
  },
};

// ---------------------------------------------------------------- 5. Sunken Vault

/** Water moat (2 thick) x 12..27, y 6..17 around the island x 14..25, y 8..15; bridge deck x 19..20 south, brick rails x 18 / 21 */
const MOAT: Readonly<Record<'x0' | 'y0' | 'x1' | 'y1', number>> = { x0: 12, y0: 6, x1: 27, y1: 17 };
const SUNKEN_LOOT: readonly Spot[] = [[15, 9], [19, 9], [23, 9], [15, 13], [19, 12], [23, 13]];

export const SUNKEN_VAULT: VaultVariantDef = {
  id: 'sunken_vault',
  name: { en: 'Sunken Vault', zh: '沉船宝库' },
  desc: {
    en: 'A wreck island ringed by deep water, reachable only over one narrow bridge to the south.',
    zh: '沉船宝藏位于深水环绕的小岛上，只有南侧一座砖栏窄桥可以登岛。',
  },
  weight: 6,
  minAct: 2,
  // Moat plus a 2-tile dry margin all around; the bridge lands on the south anchor
  reserveRects: [[10, 4, 20, 16]],
  anchors: [[19, 18]],
  build(stage, rng) {
    for (let y = MOAT.y0; y <= MOAT.y1; y++) {
      for (let x = MOAT.x0; x <= MOAT.x1; x++) {
        const moat = x <= MOAT.x0 + 1 || x >= MOAT.x1 - 1 || y <= MOAT.y0 + 1 || y >= MOAT.y1 - 1;
        const south = y >= MOAT.y1 - 1;
        if (south && (x === 19 || x === 20)) setTile(stage, x, y, -1);
        else if (south && (x === 18 || x === 21)) setTile(stage, x, y, 24 + rng.random(4));
        else if (moat) setTile(stage, x, y, -1, 4 + rng.random(4));
        else setTile(stage, x, y, -1);
      }
    }
    // Wreck pillars on the island corners
    for (const [x, y] of [[14, 8], [25, 8], [14, 15], [25, 15]] as const) setTile(stage, x, y, 40 + rng.random(4));
  },
  populate(engine, run) {
    resetVaultState(run);
    placeLoot(engine, run, SUNKEN_LOOT, [['gold', 18], ['repair', 14], ['weapon', 12], ['relic', 16], ['cursed', 10], [CookieType.Score2000, 10], ['ammo', 8]], 90000);
  },
  tick(engine, run) {
    pruneSometimes(engine, run);
  },
  renderOverlay: renderVaultCrates,
};

/** Append-only (draws index into the filtered list) */
export const VAULT_VARIANTS: readonly VaultVariantDef[] = [
  CENTRAL_VAULT,
  SCATTERED_CACHES,
  SEALED_VAULT,
  GUARDED_VAULT,
  MINEFIELD_VAULT,
  SUNKEN_VAULT,
];

export const VAULT_VARIANT_MAP: Readonly<Record<string, VaultVariantDef>> = Object.fromEntries(VAULT_VARIANTS.map((v) => [v.id, v]));

export function getVaultVariant(id: string | null | undefined): VaultVariantDef {
  return (id && VAULT_VARIANT_MAP[id]) || CENTRAL_VAULT;
}

/** The vault variant of the battle in progress (null outside vault battles) */
export function getActiveVault(run: RunState): VaultVariantDef | null {
  if (run.battleNodeType !== 'vault') return null;
  return getVaultVariant(run.sectorMap?.nodes.find((n) => n.id === run.currentNodeId)?.envTag);
}

export function drawVaultVariant(act: number, rng: DelphiRng): string {
  const pool = VAULT_VARIANTS.filter((v) => (v.minAct ?? 1) <= act);
  let total = 0;
  for (const v of pool) total += v.weight;
  let roll = rng.random(total);
  for (const v of pool) {
    roll -= v.weight;
    if (roll < 0) return v.id;
  }
  return pool[pool.length - 1].id;
}
