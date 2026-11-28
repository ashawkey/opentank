import { AuxItem, Direction, TILE_SIZE, WeaponType } from '../../../../../data/constants';
import type { StageData } from '../../../../../data/stageLoader';
import type { TankEntity } from '../../../../../engine/entities';
import type { GameEngine } from '../../../../../engine/gameEngine';
import { isWater } from '../../../../../engine/tileMap';
import { getNearestPlayer, dirToward } from '../../systems/aiUtil';
import { chevron, chunkyRing, dither, hazardStripes, rect, ringPoint } from '../../render/pixelDraw';
import type { BossRuntimeMeta } from '../../types';
import { CENTER_ANCHOR, ESCORT_ANCHORS } from './classic';
import {
  bossCannon,
  bossCdFactor,
  bossFloat,
  bossVars,
  canPlaceMineAt,
  createBossMeta,
  enrageThreshold,
  placeMine,
  smashBricksAhead,
  spawnBossTank,
  steerBoss,
  tilesAhead,
} from './common';
import type { BossBehavior } from './types';

// ---------------------------------------------------------------- Minefield Queen

/** Queen mines alive at once (new patterns stop at the cap) */
const QUEEN_MINE_CAP = 16;
const QUEEN_TELEGRAPH_MS = 1200;
const QUEEN_DETONATE_WARN_MS = 1000;
const QUEEN_DETONATE_EVERY_MS = 9000;
/** Integer 12-point ring of radius ~4 tiles (no trig, so every peer computes the same tiles) */
const RING12: readonly (readonly [number, number])[] = [
  [4, 0], [3, 2], [2, 3], [0, 4], [-2, 3], [-3, 2], [-4, 0], [-3, -2], [-2, -3], [0, -4], [2, -3], [3, -2],
];

/** Mine pattern kinds: 0 ring around the target, 1 row through it, 2 column through it, 3 lattice around the queen */
export function queenPatternTiles(kind: number, cx: number, cy: number): [number, number][] {
  const out: [number, number][] = [];
  if (kind === 0) {
    for (const [dx, dy] of RING12) out.push([cx + dx, cy + dy]);
  } else if (kind === 1 || kind === 2) {
    for (let d = -10; d <= 10; d += 2) out.push(kind === 1 ? [cx + d, cy] : [cx, cy + d]);
  } else {
    for (let dy = -3; dy <= 3; dy += 3) {
      for (let dx = -3; dx <= 3; dx += 3) if (dx !== 0 || dy !== 0) out.push([cx + dx, cy + dy]);
    }
  }
  return out;
}

/** Shared by the pattern preview and the drop so the telegraph shows exactly where mines will land */
export const canPlaceQueenMine = canPlaceMineAt;

function queenMines(engine: GameEngine, tankId: number) {
  return engine.mines.filter((m) => !m.dead && m.team === 0 && m.ownerId === tankId);
}

/** Tile under a tank's center corner (mine tile that would sit right under it) */
function centerTile(t: TankEntity): [number, number] {
  return [Math.round(t.x / TILE_SIZE), Math.round(t.y / TILE_SIZE)];
}

export const MINEFIELD_QUEEN: BossBehavior = {
  spec: {
    id: 'minefield_queen',
    acts: [1],
    name: { en: 'MINEFIELD QUEEN', zh: '雷区女王' },
    subtitle: { en: 'Act I Sapper Matriarch', zh: '第一战区 · 布雷母舰' },
    tip: {
      en: 'Leave the marked tiles before her mines arm; shoot mines to pop them, AntiSkid ignores them.',
      zh: '在地雷布设前离开标记格；射击地雷可提前引爆，防滑核心可无视小型地雷。',
    },
    baseHp: 55,
    accentColor: '#f87171',
  },
  arena: { anchors: [CENTER_ANCHOR, ...ESCORT_ANCHORS] },
  rewardRelic: 'sig_queen_crown',
  spawn({ engine, run }, hpMult) {
    const main = spawnBossTank(engine, 21, 20, 3, Math.round(this.spec.baseHp * hpMult), WeaponType.Mine);
    main.auxItem = AuxItem.None;
    createBossMeta(run, main, this.spec.id, { skillCdMs: 2400, vars: { patKind: -1, patX: 0, patY: 0, patMs: 0, detCdMs: 0, detMs: 0 } });
  },
  tick({ engine }, bm) {
    // Player shells that touch one of her mines pop it early (a team-0 blast: only dangerous up close)
    const mines = queenMines(engine, bm.tankId);
    if (mines.length === 0) return;
    for (const b of engine.bullets) {
      if (b.dead || b.team <= 0 || b.lifetimeMs <= 0) continue;
      for (const m of mines) {
        if (m.dead) continue;
        if (b.x + 15 < m.x + 2 || b.x + 1 > m.x + 14 || b.y + 15 < m.y + 2 || b.y + 1 > m.y + 14) continue;
        m.dead = true;
        b.lifetimeMs = 0; // engine retires the shell this tick (releases its slot)
        engine.spawnExplosion(m.x + 8, m.y + 8, 0, m.ownerId, m.level);
        engine.playSfx('ExploseShort1');
        break;
      }
    }
  },
  control({ engine, run }, bm, tank) {
    const v = bossVars(bm);
    const cd = bossCdFactor(run, bm);
    if (tank.armor / Math.max(1, bm.maxHp) <= enrageThreshold(run) && bm.phase < 2) {
      bm.phase = 2;
      bm.enraged = true;
      v.detCdMs = 1500;
      bossFloat(engine, tank, 'PHASE 2: CHAIN BLAST!', '二阶段：连环引爆!');
    }
    const target = getNearestPlayer(engine, tank.x, tank.y);
    // She keeps her distance and lets the mines do the work
    steerBoss(engine, bm, tank, target, false, 40);
    bossCannon(engine, tank, 12);

    // Telegraphed pattern lands
    if (v.patKind >= 0) {
      v.patMs -= 40;
      if (v.patMs <= 0) {
        let count = queenMines(engine, tank.id).length;
        for (const [tx, ty] of queenPatternTiles(v.patKind, v.patX, v.patY)) {
          if (count >= QUEEN_MINE_CAP) break;
          if (!canPlaceQueenMine(engine, tx, ty)) continue;
          placeMine(engine, run, tx, ty, 0, tank.id, 0);
          count++;
        }
        engine.playSfx('S_Mine');
        v.patKind = -1;
      }
    }

    // Phase 2: periodically chain-detonate every mine she owns (1s warning)
    if (bm.phase >= 2) {
      if (v.detMs > 0) {
        v.detMs -= 40;
        if (v.detMs <= 0) {
          for (const m of queenMines(engine, tank.id)) {
            m.dead = true;
            engine.spawnExplosion(m.x + 8, m.y + 8, 0, tank.id, 1);
          }
          engine.playSfx('ExploseMine1');
          bm.skillCdMs = Math.min(bm.skillCdMs, 600);
        }
      } else {
        v.detCdMs -= 40;
        if (v.detCdMs <= 0) {
          v.detCdMs = Math.round(QUEEN_DETONATE_EVERY_MS * cd);
          if (queenMines(engine, tank.id).length > 0) {
            v.detMs = QUEEN_DETONATE_WARN_MS;
            bossFloat(engine, tank, 'DETONATE!', '引爆!', false);
          }
        }
      }
    }

    bm.skillCdMs -= 40;
    if (bm.skillCdMs <= 0 && target && v.patKind < 0 && v.detMs <= 0) {
      const kind = bm.skillIndex % 4;
      const [cx, cy] = centerTile(kind === 3 ? tank : target);
      v.patKind = kind;
      v.patX = cx;
      v.patY = cy;
      v.patMs = QUEEN_TELEGRAPH_MS;
      bm.skillIndex++;
      bm.skillCdMs = Math.round(3400 * cd);
    }
  },
  renderOverlay(ctx, { engine }, bm, ox, oy, tick) {
    const v = bm.vars;
    if (!v) return;
    const blink = ((tick >> 2) & 1) === 1;
    // Her stealthy mines stay faintly marked so the field remains readable
    for (const m of queenMines(engine, bm.tankId)) {
      const sx = m.x + 8 + ox;
      const sy = m.y + 8 + oy;
      if (v.detMs > 0) {
        chunkyRing(ctx, sx, sy, 6 + ((tick >> 1) & 3), blink ? '#ffffff' : '#ff4040', { width: 1 });
      } else if (m.alpha <= 0) {
        rect(ctx, sx - 1, sy, 3, 1, '#7f1d1d');
        rect(ctx, sx, sy - 1, 1, 3, '#7f1d1d');
      }
    }
    // Pattern preview: a chunky target ring + reticle on every tile that will receive a mine
    if (v.patKind >= 0) {
      const urgent = v.patMs < 450;
      const hot = urgent && blink ? '#ffffff' : '#f87171';
      for (const [tx, ty] of queenPatternTiles(v.patKind, v.patX, v.patY)) {
        if (!canPlaceQueenMine(engine, tx, ty)) continue;
        const sx = tx * TILE_SIZE + 16 + ox;
        const sy = ty * TILE_SIZE + 16 + oy;
        chunkyRing(ctx, sx, sy, 8, hot, { segments: 4, duty: 0.55, phase: (tick >> 2) / 4 });
        rect(ctx, sx - 2, sy - 2, 4, 4, '#000');
        rect(ctx, sx - 1, sy - 1, 2, 2, hot);
      }
    }
  },
};

// ---------------------------------------------------------------- Siege Crusher

const CRUSH_ROAM = 0;
const CRUSH_ALIGN = 1;
const CRUSH_TELEGRAPH = 2;
const CRUSH_CHARGE = 3;
const CRUSH_STUN = 4;
const CRUSH_TELEGRAPH_MS = 900;
const CRUSH_CHARGE_MAX_MS = 2600;
export const CRUSH_STUN_MS = 2800;
/** Players hit by the ram take this much (capped by PLAYER_MAX_DAMAGE_PER_HIT anyway) */
const CRUSH_RAM_DAMAGE = 2;
/** Iron bait pillars (playable 2x2 top-left); each sits in a cleared 6x6 reserve so it never seals a lane */
const CRUSH_PILLARS: readonly (readonly [number, number])[] = [[9, 11], [29, 11], [9, 19], [29, 19]];

/** Tiles that stop the charge (and stun it): anything solid that is not brick, plus water */
function stopsCharge(engine: GameEngine, tx: number, ty: number): boolean {
  return engine.map.get1(tx, ty) >= 40 || isWater(engine.map.get0(tx, ty));
}

/** Length (in tile lines) of the charge lane ahead of the hull: bricks get smashed, anything harder ends it */
export function crushLaneLength(engine: GameEngine, tank: TankEntity, dir: Direction): number {
  for (let d = 0; d < 40; d++) {
    if (tilesAhead(tank, dir, d).some(([tx, ty]) => stopsCharge(engine, tx, ty))) return d;
  }
  return 40;
}

/** Charge speed (engine units; a Lv1 player drives ~820) */
const CRUSH_CHARGE_SPEED = 1500;

function endCharge(bm: BossRuntimeMeta, tank: TankEntity): void {
  tank.speed = Math.min(tank.speed, 300);
  bm.desiredDir = tank.dir;
}

export const SIEGE_CRUSHER: BossBehavior = {
  spec: {
    id: 'siege_crusher',
    acts: [1],
    name: { en: 'SIEGE CRUSHER', zh: '攻城巨钳' },
    subtitle: { en: 'Act I Battering Ram', zh: '第一战区 · 破城冲车' },
    tip: {
      en: 'Its front plate blocks shells; sidestep the charge lane and bait it into iron to stun it.',
      zh: '正面装甲挡住炮弹；躲开冲锋预警线，引它撞上铁墙使其眩晕。',
    },
    baseHp: 50,
    accentColor: '#facc15',
  },
  arena: {
    anchors: [CENTER_ANCHOR, ...ESCORT_ANCHORS],
    reserveRects: CRUSH_PILLARS.map(([x, y]) => [x - 2, y - 2, 6, 6] as const),
    postProcess(stage: StageData) {
      for (const [x, y] of CRUSH_PILLARS) {
        for (let dy = 0; dy <= 1; dy++) {
          for (let dx = 0; dx <= 1; dx++) {
            const i = (y + dy) * 40 + x + dx;
            stage.layer0[i] = -1;
            stage.layer1[i] = 56 + ((dx + dy * 2) & 3);
          }
        }
      }
    },
  },
  rewardRelic: 'sig_crusher_plow',
  spawn({ engine, run }, hpMult) {
    const main = spawnBossTank(engine, 13, 20, 3, Math.round(this.spec.baseHp * hpMult), WeaponType.Explose);
    main.auxItem = AuxItem.ShieldOfMoon;
    createBossMeta(run, main, this.spec.id, {
      skillCdMs: 2600,
      vars: { mode: CRUSH_ROAM, modeMs: 0, chargeDir: 0, chain: 0 },
    });
  },
  control({ engine, run }, bm, tank) {
    const v = bossVars(bm);
    const cd = bossCdFactor(run, bm);
    if (tank.armor / Math.max(1, bm.maxHp) <= enrageThreshold(run) && bm.phase < 2) {
      bm.phase = 2;
      bm.enraged = true;
      bossFloat(engine, tank, 'PHASE 2: RAMPAGE!', '二阶段：狂暴冲撞!');
    }
    // The ram plate (frontal Shield of Moon) is only down while stunned
    tank.auxItem = v.mode === CRUSH_STUN ? AuxItem.None : AuxItem.ShieldOfMoon;
    const target = getNearestPlayer(engine, tank.x, tank.y);

    switch (v.mode) {
      case CRUSH_ROAM: {
        steerBoss(engine, bm, tank, target, false, 70);
        bossCannon(engine, tank, 12);
        bm.skillCdMs -= 40;
        if (bm.skillCdMs <= 0 && target) {
          v.mode = CRUSH_ALIGN;
          v.modeMs = 1500;
          v.chain = bm.enraged ? 1 : 0;
        }
        return;
      }
      case CRUSH_ALIGN: {
        // Line up on the target's row / column (whichever is closer) before winding up
        v.modeMs -= 40;
        if (!target) {
          v.mode = CRUSH_ROAM;
          return;
        }
        const dx = target.x - tank.x;
        const dy = target.y - tank.y;
        const horiz = Math.abs(dx) >= Math.abs(dy);
        const off = horiz ? dy : dx;
        if (Math.abs(off) <= 12 || v.modeMs <= 0) {
          v.mode = CRUSH_TELEGRAPH;
          v.modeMs = Math.round(CRUSH_TELEGRAPH_MS * (bm.enraged ? 0.8 : 1));
          v.chargeDir = dirToward(tank.x, tank.y, target.x, target.y);
          engine.commandTank(tank, 4);
          return;
        }
        engine.commandTank(tank, horiz ? (off > 0 ? Direction.Down : Direction.Up) : off > 0 ? Direction.Right : Direction.Left);
        return;
      }
      case CRUSH_TELEGRAPH: {
        engine.commandTank(tank, 4);
        tank.dir = v.chargeDir as Direction;
        v.modeMs -= 40;
        if (v.modeMs <= 0) {
          v.mode = CRUSH_CHARGE;
          v.modeMs = CRUSH_CHARGE_MAX_MS;
          tank.speed = CRUSH_CHARGE_SPEED;
          tank.moving = true;
          engine.playSfx('S_Armor');
        }
        return;
      }
      case CRUSH_CHARGE: {
        const dir = v.chargeDir as Direction;
        tank.dir = dir;
        if (smashBricksAhead(engine, tank, dir, 2) > 0) engine.playSfx('HitWall');
        const elapsed = CRUSH_CHARGE_MAX_MS - v.modeMs;
        v.modeMs -= 40;
        if (tank.speed === 0 && elapsed >= 80) {
          endCharge(bm, tank);
          if (tilesAhead(tank, dir, 0).some(([tx, ty]) => stopsCharge(engine, tx, ty))) {
            // Rammed something it can't break: dazed, plate down
            v.mode = CRUSH_STUN;
            v.modeMs = CRUSH_STUN_MS;
            const [fx, fy] = tilesAhead(tank, dir, 0)[0];
            engine.spawnFx('_B_32B', fx * TILE_SIZE + 8, fy * TILE_SIZE + 8);
            engine.playSfx('ExploseShort2');
            bossFloat(engine, tank, 'STUNNED!', '眩晕!');
            return;
          }
          // Blocked by a tank: players in the lane get rammed
          for (const p of engine.tanks) {
            if (!p.isPlayer || p.dead || p.spawnAnimMs > 0 || p.invulnMs > 0) continue;
            const ahead = (p.x - tank.x) * (dir === Direction.Right ? 1 : dir === Direction.Left ? -1 : 0) +
              (p.y - tank.y) * (dir === Direction.Down ? 1 : dir === Direction.Up ? -1 : 0);
            const side = dir === Direction.Left || dir === Direction.Right ? p.y - tank.y : p.x - tank.x;
            if (ahead > 0 && ahead <= 40 && Math.abs(side) < 30) engine.damageTank(p, CRUSH_RAM_DAMAGE, 0, tank.id);
          }
        } else if (v.modeMs > 0) {
          // Driven directly (no acceleration cap); the engine zeroes speed when the hull is blocked
          tank.speed = CRUSH_CHARGE_SPEED;
          tank.moving = true;
          return;
        } else {
          endCharge(bm, tank);
        }
        // Charge over without a stun: enraged it winds up once more
        if (v.chain > 0 && target) {
          v.chain--;
          v.mode = CRUSH_TELEGRAPH;
          v.modeMs = Math.round(CRUSH_TELEGRAPH_MS * 0.7);
          v.chargeDir = dirToward(tank.x, tank.y, target.x, target.y);
        } else {
          v.mode = CRUSH_ROAM;
          bm.skillCdMs = Math.round(4200 * cd);
        }
        return;
      }
      default: {
        engine.commandTank(tank, 4);
        v.modeMs -= 40;
        if (v.modeMs <= 0) {
          v.mode = CRUSH_ROAM;
          bm.skillCdMs = Math.round(3000 * cd);
        }
      }
    }
  },
  renderOverlay(ctx, { engine }, bm, ox, oy, tick) {
    const v = bm.vars;
    const tank = engine.tanks.find((t) => t.id === bm.tankId && !t.dead);
    if (!v || !tank) return;
    const blink = ((tick >> 2) & 1) === 1;
    if (v.mode === CRUSH_TELEGRAPH) {
      // Charge lane: 2-tile band from the hull to the first unbreakable tile, chevrons marching outward
      const dir = v.chargeDir as Direction;
      const len = crushLaneLength(engine, tank, dir) * TILE_SIZE;
      const horiz = dir === Direction.Left || dir === Direction.Right;
      const gx = Math.round(tank.x / TILE_SIZE) * TILE_SIZE;
      const gy = Math.round(tank.y / TILE_SIZE) * TILE_SIZE;
      const x0 = horiz ? (dir === Direction.Right ? tank.x + 32 : tank.x - len) : gx;
      const y0 = horiz ? gy : dir === Direction.Down ? tank.y + 32 : tank.y - len;
      const w = horiz ? len : 32;
      const h = horiz ? 32 : len;
      const hot = v.modeMs < 350 && blink ? '#ffffff' : '#facc15';
      // Construction-tape lane edges (yellow / black hazard stripes) around a sparse dithered band
      dither(ctx, x0 + ox, y0 + oy + (horiz ? 4 : 0), horiz ? w : 32, horiz ? 24 : h, 'rgba(250,204,21,0.35)', tick >> 2);
      const sgn = dir === Direction.Right || dir === Direction.Down ? 1 : -1;
      const scroll = -(tick >> 1) * sgn;
      hazardStripes(ctx, x0 + ox, y0 + oy, horiz ? w : 4, horiz ? 4 : h, hot, '#000', scroll);
      hazardStripes(ctx, x0 + ox + (horiz ? 0 : 28), y0 + oy + (horiz ? 28 : 0), horiz ? w : 4, horiz ? 4 : h, hot, '#000', scroll);
      for (let s = ((tick >> 1) % 16); s < len; s += 16) {
        const along = sgn > 0 ? s : len - s;
        const cx = horiz ? x0 + along : gx + 16;
        const cy = horiz ? gy + 16 : y0 + along;
        chevron(ctx, cx + ox, cy + oy, dir, hot);
      }
    } else if (v.mode === CRUSH_STUN) {
      // Dazed: three stars orbit the hull
      const cx = tank.x + 16 + ox;
      const cy = tank.y + 16 + oy;
      for (let i = 0; i < 3; i++) {
        const [sx, sy] = ringPoint(cx, cy - 4, 14, ((tick % 48) / 48 + i / 3) % 1);
        rect(ctx, sx - 1, sy, 3, 1, '#fde047');
        rect(ctx, sx, sy - 1, 1, 3, '#fde047');
      }
    }
  },
};
