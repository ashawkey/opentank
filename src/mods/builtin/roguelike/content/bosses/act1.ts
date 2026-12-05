import { AuxItem, DIR_DX, DIR_DY, Direction, MAP_COLS, MAP_ROWS, TILE_SIZE, WeaponType } from '../../../../../data/constants';
import type { StageData } from '../../../../../data/stageLoader';
import type { TankEntity } from '../../../../../engine/entities';
import type { GameEngine } from '../../../../../engine/gameEngine';
import { isWater } from '../../../../../engine/tileMap';
import { getNearestPlayer, dirToward } from '../../systems/aiUtil';
import { fireLaserBeam } from '../../systems/laserSystem';
import { pushDanger } from '../../systems/specialWeapons';
import { box, chevron, chunkyRing, dither, hazardStripes, line, rect, ringPoint } from '../../render/pixelDraw';
import type { BossRuntimeMeta } from '../../types';
import { CENTER_ANCHOR, ESCORT_ANCHORS } from './classic';
import {
  BOSS_AIRSTRIKE_WARN_MS,
  bossCannon,
  bossCdFactor,
  bossFloat,
  bossShell,
  bossStrikeLine,
  bossVars,
  canPlaceMineAt,
  createBossMeta,
  enrageThreshold,
  markBossMines,
  placeMine,
  smashBricksAhead,
  spawnBossTank,
  steerBoss,
  tilesAhead,
} from './common';
import type { BossBehavior } from './types';

// ---------------------------------------------------------------- Minefield Queen

/**
 * Fairness rules of the Queen's minefield (verified by roguelikeBosses.test.ts):
 * - no pattern ever closes around a hull: mines in a line sit 4 tiles apart, leaving a hull-wide lane,
 *   and patterns aimed at a player only cover the side facing the Queen (the retreat side stays open);
 * - nothing lands under or touching a player hull, nor on the base apron; every drop is telegraphed
 *   (the preview shows exactly the tiles that will be mined), and mines fizzle out after 15s.
 */
/** Queen mines alive at once (patterns are truncated at the cap, and the preview shows the truncation) */
export const QUEEN_MINE_CAP = 12;
/** A Queen mine fizzles out (no blast) this long after landing, so the arena never clogs up */
export const QUEEN_MINE_LIFE_MS = 15000;
const QUEEN_TELEGRAPH_MS = 1200;
const QUEEN_DETONATE_WARN_MS = 1500;
const QUEEN_DETONATE_EVERY_MS = 9000;
/** Half-size (px) of the 4x4-tile square a chain-detonated (Lv0) mine damages, drawn during the warning */
const QUEEN_DETONATE_HALF_PX = 32;
/** No Queen mine lands within this Chebyshev distance (px, center to center) of the Flag */
const QUEEN_FLAG_CLEAR_PX = 80;
/** Skill rotation: arc, fence, arc, bastion */
const QUEEN_ROTATION = [0, 1, 0, 2] as const;
/** Arc offsets for a Queen straight above the target (radius ~4 tiles, spanning about +-60 deg) */
// The tips sit 3 rows up so a hull on the target spot can still slide sideways under them
const ARC_UP: readonly (readonly [number, number])[] = [[-4, -3], [-2, -4], [0, -4], [2, -4], [4, -3]];

/** Rotates an offset given for "Queen is above" (Direction.Up) toward `dir` */
function rotateOffset(dx: number, dy: number, dir: Direction): [number, number] {
  switch (dir) {
    case Direction.Right:
      return [-dy, dx];
    case Direction.Down:
      return [-dx, -dy];
    case Direction.Left:
      return [dy, -dx];
    default:
      return [dx, dy];
  }
}

/**
 * Mine pattern tiles. `dir` points from the target toward the Queen.
 * 0 arc: 5 mines on the Queen-facing side of the target (open behind it);
 * 1 fence: a dotted line 4 tiles toward the Queen, across the approach (hull-wide lanes every 4 tiles);
 * 2 bastion: a 3x3 lattice around the Queen herself, 4 tiles apart (lanes in between).
 */
export function queenPatternTiles(kind: number, cx: number, cy: number, dir: Direction = Direction.Up): [number, number][] {
  const out: [number, number][] = [];
  if (kind === 0) {
    for (const [dx, dy] of ARC_UP) {
      const [rx, ry] = rotateOffset(dx, dy, dir);
      out.push([cx + rx, cy + ry]);
    }
  } else if (kind === 1) {
    for (let d = -12; d <= 12; d += 4) {
      const [rx, ry] = rotateOffset(d, -4, dir);
      out.push([cx + rx, cy + ry]);
    }
  } else {
    for (let dy = -4; dy <= 4; dy += 4) {
      for (let dx = -4; dx <= 4; dx += 4) if (dx !== 0 || dy !== 0) out.push([cx + dx, cy + dy]);
    }
  }
  return out;
}

function queenMines(engine: GameEngine, tankId: number) {
  return engine.mines.filter((m) => !m.dead && m.team === 0 && m.ownerId === tankId);
}

/** Tiles the pending pattern will actually mine (placeable, off the base apron, truncated at the cap): shared by preview and drop */
function queenDropTiles(engine: GameEngine, bm: BossRuntimeMeta): [number, number][] {
  const v = bm.vars;
  if (!v || v.patKind < 0) return [];
  let room = QUEEN_MINE_CAP - queenMines(engine, bm.tankId).length;
  const out: [number, number][] = [];
  const fx = engine.flag.x + 16;
  const fy = engine.flag.y + 16;
  for (const [tx, ty] of queenPatternTiles(v.patKind, v.patX, v.patY, v.patDir as Direction)) {
    if (room <= 0) break;
    // Engine blasts hurt the Flag whatever their team, so keep her mines off the base apron
    if (Math.max(Math.abs(tx * TILE_SIZE + 16 - fx), Math.abs(ty * TILE_SIZE + 16 - fy)) < QUEEN_FLAG_CLEAR_PX) continue;
    if (!canPlaceMineAt(engine, tx, ty) || out.some(([x, y]) => x === tx && y === ty)) continue;
    // Never drop a mine right under a player hull (it would arm under them with no way out)
    const mx = tx * TILE_SIZE + 16;
    const my = ty * TILE_SIZE + 16;
    if (engine.tanks.some((p) => p.isPlayer && !p.dead && Math.abs(p.x + 16 - mx) < 22 && Math.abs(p.y + 16 - my) < 22)) continue;
    out.push([tx, ty]);
    room--;
  }
  return out;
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
      en: 'Her mines block the way toward her but always leave lanes; shoot a mine next to her to blast her with it.',
      zh: '她的地雷会封堵前进方向但总留有通道；射爆她身边的地雷可以炸伤她。',
    },
    baseHp: 55,
    accentColor: '#f87171',
  },
  arena: { anchors: [CENTER_ANCHOR, ...ESCORT_ANCHORS] },
  rewardRelic: 'sig_queen_crown',
  spawn({ engine, run }, hpMult) {
    const main = spawnBossTank(engine, 21, 20, 3, Math.round(this.spec.baseHp * hpMult), WeaponType.Mine);
    main.auxItem = AuxItem.None;
    createBossMeta(run, main, this.spec.id, {
      skillCdMs: 2400,
      vars: { patKind: -1, patX: 0, patY: 0, patDir: 0, patMs: 0, detCdMs: 0, detMs: 0 },
    });
  },
  tick({ engine }, bm) {
    const mines = queenMines(engine, bm.tankId);
    if (mines.length === 0) return;
    // Old mines fizzle out quietly (animPhase counts ms since the mine landed)
    for (const m of mines) {
      if (m.animPhase < QUEEN_MINE_LIFE_MS) continue;
      m.dead = true;
      engine.spawnFx('_B_16', m.x + 8, m.y + 8);
    }
    // Player shells that touch one of her mines pop it: the blast belongs to the shooter, so it hurts
    // the Queen and her escorts (and sets off her other mines nearby)
    for (const b of engine.bullets) {
      if (b.dead || b.team <= 0 || b.lifetimeMs <= 0) continue;
      for (const m of mines) {
        if (m.dead) continue;
        if (b.x + 15 < m.x + 2 || b.x + 1 > m.x + 14 || b.y + 15 < m.y + 2 || b.y + 1 > m.y + 14) continue;
        m.dead = true;
        b.lifetimeMs = 0; // engine retires the shell this tick (releases its slot)
        engine.spawnExplosion(m.x + 8, m.y + 8, b.team, b.ownerId, m.level);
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
        for (const [tx, ty] of queenDropTiles(engine, bm)) placeMine(engine, run, tx, ty, 0, tank.id, 0);
        engine.playSfx('S_Mine');
        v.patKind = -1;
      }
    }

    // Phase 2: periodically chain-detonate every mine she owns (1.5s warning with the blast reach drawn)
    if (bm.phase >= 2) {
      if (v.detMs > 0) {
        v.detMs -= 40;
        if (v.detMs <= 0) {
          for (const m of queenMines(engine, tank.id)) {
            m.dead = true;
            engine.spawnExplosion(m.x + 8, m.y + 8, 0, tank.id, 0);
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
      const kind = QUEEN_ROTATION[bm.skillIndex % QUEEN_ROTATION.length];
      const [cx, cy] = centerTile(kind === 2 ? tank : target);
      v.patKind = kind;
      v.patX = cx;
      v.patY = cy;
      v.patDir = dirToward(target.x, target.y, tank.x, tank.y);
      v.patMs = QUEEN_TELEGRAPH_MS;
      bm.skillIndex++;
      bm.skillCdMs = Math.round(3400 * cd);
    }
  },
  renderOverlay(ctx, { engine }, bm, ox, oy, tick) {
    const v = bm.vars;
    if (!v) return;
    const blink = ((tick >> 2) & 1) === 1;
    if (v.detMs > 0) {
      // Chain-blast warning: every mine shows the exact 4x4-tile square its coming blast covers
      const hot = blink ? '#ffffff' : '#ff4040';
      for (const m of queenMines(engine, bm.tankId)) {
        const x0 = m.x + 8 - QUEEN_DETONATE_HALF_PX + ox;
        const y0 = m.y + 8 - QUEEN_DETONATE_HALF_PX + oy;
        dither(ctx, x0, y0, QUEEN_DETONATE_HALF_PX * 2, QUEEN_DETONATE_HALF_PX * 2, 'rgba(255,64,64,0.3)', tick >> 2);
        box(ctx, x0, y0, QUEEN_DETONATE_HALF_PX * 2, QUEEN_DETONATE_HALF_PX * 2, hot);
      }
    }
    // Her stealthy mines stay marked so the field remains readable (blinking in their last 2s)
    markBossMines(ctx, engine, bm.tankId, ox, oy, (m) => m.animPhase > QUEEN_MINE_LIFE_MS - 2000 && blink);
    // Pattern preview: a chunky target ring + reticle on every tile that will receive a mine
    if (v.patKind >= 0) {
      const urgent = v.patMs < 450;
      const hot = urgent && blink ? '#ffffff' : '#f87171';
      for (const [tx, ty] of queenDropTiles(engine, bm)) {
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
          v.modeMs = Math.round(CRUSH_TELEGRAPH_MS * 0.8);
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

// ---------------------------------------------------------------- Iron Howitzer

/** Playable top-left coords of the 4 destructible 4x2 brick bunkers in the Howitzer arena */
const HOWITZER_BUNKERS: readonly (readonly [number, number])[] = [[8, 12], [28, 12], [8, 20], [28, 20]];
const HOWITZER_OVERHEAT_MS = 2000;

export const IRON_HOWITZER: BossBehavior = {
  spec: {
    id: 'iron_howitzer',
    acts: [1],
    name: { en: 'IRON HOWITZER', zh: '铁穹炮垒' },
    subtitle: { en: 'Act I Siege Artillery', zh: '第一战区 · 远程攻城炮台' },
    tip: {
      en: 'Its mortar barrages wreck cover, then overheat the barrel — rush in during the overheat window.',
      zh: '重炮齐射会不断拆毁掩体并在之后短暂过热——利用过热窗口突进输出。',
    },
    baseHp: 58,
    accentColor: '#f59e0b',
  },
  arena: {
    anchors: [CENTER_ANCHOR, ...ESCORT_ANCHORS],
    reserveRects: HOWITZER_BUNKERS.map(([x, y]) => [x - 1, y - 1, 6, 4] as const),
    postProcess(stage: StageData) {
      for (const [bx, by] of HOWITZER_BUNKERS) {
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 4; dx++) {
            const i = (by + dy) * 40 + bx + dx;
            stage.layer0[i] = -1;
            stage.layer1[i] = 24 + ((dx + dy * 2) & 3);
          }
        }
      }
    },
  },
  rewardRelic: 'sig_howitzer_sight',
  spawn({ engine, run }, hpMult) {
    const main = spawnBossTank(engine, 19, 20, 3, Math.round(this.spec.baseHp * hpMult), WeaponType.Explose);
    main.auxItem = AuxItem.None;
    createBossMeta(run, main, this.spec.id, {
      skillCdMs: 2600,
      vars: { overheatMs: 0 },
    });
  },
  control({ engine, run }, bm, tank) {
    const v = bossVars(bm);
    if (tank.armor / Math.max(1, bm.maxHp) <= enrageThreshold(run) && bm.phase < 2) {
      bm.phase = 2;
      bm.enraged = true;
      bossFloat(engine, tank, 'PHASE 2: BARRAGE!', '二阶段：饱和炮击!');
    }
    const target = getNearestPlayer(engine, tank.x, tank.y);

    // Overheat punish window: barrel vents, cannon stops firing, hull holds still
    if (v.overheatMs > 0) {
      v.overheatMs = Math.max(0, v.overheatMs - 40);
      engine.commandTank(tank, 4);
      return;
    }

    steerBoss(engine, bm, tank, target, false, 45);
    bossCannon(engine, tank, 12);

    bm.skillCdMs -= 40;
    if (bm.skillCdMs <= 0 && target) {
      const cd = bossCdFactor(run, bm);
      if (bm.skillIndex % 2 === 0) {
        // Telegraphed mortar line over walls (perpendicular sidestep always clears it), then barrel overheats
        bossStrikeLine(engine, run, tank, target, bm.phase >= 2 ? 4 : 3, 38, BOSS_AIRSTRIKE_WARN_MS, 2);
        engine.playSfx('S_Explose');
        v.overheatMs = HOWITZER_OVERHEAT_MS;
        bossFloat(engine, tank, 'OVERHEAT!', '炮管过热!', false);
      } else {
        // Bunker-buster Explose fan
        const fireDir = dirToward(tank.x, tank.y, target.x, target.y);
        tank.dir = fireDir;
        for (const spread of [-2, 0, 2]) {
          bossShell(engine, tank, WeaponType.Explose, fireDir, { perpSpread: spread, powerLvl: bm.phase >= 2 ? 3 : 2 });
        }
        engine.playSfx('S_Explose');
      }
      bm.skillIndex++;
      bm.skillCdMs = Math.round(3100 * cd);
    }
  },
  renderOverlay(ctx, { engine }, bm, ox, oy, tick) {
    const v = bm.vars;
    const tank = engine.tanks.find((t) => t.id === bm.tankId && !t.dead);
    if (!v || !tank || v.overheatMs <= 0) return;
    const cx = Math.round(tank.x + 16 + ox);
    const cy = Math.round(tank.y + oy);
    const hot = ((tick >> 2) & 1) === 1 ? '#ffffff' : '#f59e0b';
    // Venting heat pips rising from the turret
    for (let i = -1; i <= 1; i++) {
      const rise = ((tick + i * 7) & 15) >> 1;
      rect(ctx, cx + i * 7 - 1, cy - 6 - rise, 3, 3, hot);
    }
  },
};

// ---------------------------------------------------------------- Phantom Stalker

/** Playable top-left coords of the 4 grass/forest concealment groves (6x4 each) */
const STALKER_GROVES: readonly (readonly [number, number])[] = [[6, 8], [28, 8], [6, 18], [28, 18]];
const STALKER_AIM_MS = 900;
const STALKER_BURST_GAP_MS = 120;

function pickStalkerBlink(engine: GameEngine, tank: TankEntity): { x: number; y: number } | null {
  const start = engine.rng.random(4);
  const dist = (4 + engine.rng.random(3)) * TILE_SIZE;
  for (let i = 0; i < 4; i++) {
    const dir = ((start + i) & 3) as Direction;
    const tx = Math.round((tank.x + DIR_DX[dir] * dist) / TILE_SIZE);
    const ty = Math.round((tank.y + DIR_DY[dir] * dist) / TILE_SIZE);
    if (tx < 2 || ty < 2 || tx > MAP_COLS - 4 || ty > MAP_ROWS - 4) continue;
    let ok = true;
    for (let oy = 0; oy <= 1 && ok; oy++) {
      for (let ox = 0; ox <= 1 && ok; ox++) {
        const t1 = engine.map.get1(tx + ox, ty + oy);
        const t0 = engine.map.get0(tx + ox, ty + oy);
        if (t1 >= 24 || isWater(t0)) ok = false;
      }
    }
    if (!ok) continue;
    const px = tx * TILE_SIZE;
    const py = ty * TILE_SIZE;
    if (engine.tanks.some((t) => !t.dead && Math.abs(t.x - px) < 36 && Math.abs(t.y - py) < 36)) continue;
    return { x: px, y: py };
  }
  return null;
}

export const PHANTOM_STALKER: BossBehavior = {
  spec: {
    id: 'phantom_stalker',
    acts: [1],
    name: { en: 'PHANTOM STALKER', zh: '幽影猎手' },
    subtitle: { en: 'Act I Forest Ambusher', zh: '第一战区 · 密林突袭车' },
    tip: {
      en: 'It flanks through forest cover and locks on before a 3-shot burst — punish it while it holds still to aim.',
      zh: '它善用树林包抄并锁定连射——锁定瞬间完全静止，烧毁树林可压缩它的藏身空间。',
    },
    baseHp: 48,
    accentColor: '#22c55e',
  },
  arena: {
    anchors: [CENTER_ANCHOR, ...ESCORT_ANCHORS],
    postProcess(stage: StageData) {
      for (const [gx, gy] of STALKER_GROVES) {
        for (let dy = 0; dy < 4; dy++) {
          for (let dx = 0; dx < 6; dx++) {
            const i = (gy + dy) * 40 + gx + dx;
            if (stage.layer0[i] >= 4 && stage.layer0[i] <= 7) continue;
            if (stage.layer1[i] >= 24) continue;
            stage.layer1[i] = 8 + ((dx + dy) & 3);
          }
        }
      }
    },
  },
  rewardRelic: 'sig_phantom_cloak',
  spawn({ engine, run }, hpMult) {
    const main = spawnBossTank(engine, 21, 20, 3, Math.round(this.spec.baseHp * hpMult), WeaponType.Armor);
    main.auxItem = AuxItem.None;
    createBossMeta(run, main, this.spec.id, {
      skillCdMs: 2200,
      vars: { aimMs: 0, aimDir: Direction.Down, burstLeft: 0, burstCdMs: 0 },
    });
  },
  control({ engine, run }, bm, tank) {
    const v = bossVars(bm);
    if (tank.armor / Math.max(1, bm.maxHp) <= enrageThreshold(run) && bm.phase < 2) {
      bm.phase = 2;
      bm.enraged = true;
      bossFloat(engine, tank, 'PHASE 2: HUNTING!', '二阶段：猎杀时刻!');
    }
    const target = getNearestPlayer(engine, tank.x, tank.y);

    // Burst fire after lock-on completes
    if (v.burstLeft > 0) {
      engine.commandTank(tank, 4);
      tank.dir = v.aimDir as Direction;
      v.burstCdMs -= 40;
      if (v.burstCdMs <= 0) {
        if (v.burstLeft === 1) {
          // Final shot of the locked-on burst fires a true wall-piercing sniper laser along the sightline
          fireLaserBeam(engine, run, {
            ownerId: tank.id,
            team: 0,
            x: tank.x + 16,
            y: tank.y + 16,
            dir: v.aimDir as Direction,
            damage: bm.phase >= 2 ? 2 : 1,
            pierceWalls: true,
            color: '#4ade80',
          });
        } else if (bm.phase >= 2) {
          for (const sp of [-1, 1]) bossShell(engine, tank, WeaponType.Armor, v.aimDir as Direction, { life: 3, speed: 10500, perpSpread: sp });
          engine.playSfx('S_Armor');
        } else {
          bossShell(engine, tank, WeaponType.Armor, v.aimDir as Direction, { life: 3, speed: 10500 });
          engine.playSfx('S_Armor');
        }
        v.burstLeft -= 1;
        v.burstCdMs = STALKER_BURST_GAP_MS;
        if (v.burstLeft === 0) {
          // Tactical phase sidestep after finishing the burst
          const spot = pickStalkerBlink(engine, tank);
          if (spot) pushDanger(run, { kind: 'phase', ownerId: tank.id, x: spot.x + 16, y: spot.y + 16, radiusPx: 18, timerMs: 800, damage: 0 });
        }
      }
      return;
    }

    // Telegraphed lock-on: holds completely still with a green sightline
    if (v.aimMs > 0) {
      engine.commandTank(tank, 4);
      tank.dir = v.aimDir as Direction;
      v.aimMs -= 40;
      if (v.aimMs <= 0) {
        v.burstLeft = 3;
        v.burstCdMs = 0;
      }
      return;
    }

    steerBoss(engine, bm, tank, target, false, 75);
    bossCannon(engine, tank, 10);

    bm.skillCdMs -= 40;
    if (bm.skillCdMs <= 0 && target) {
      v.aimDir = dirToward(tank.x, tank.y, target.x, target.y);
      v.aimMs = STALKER_AIM_MS;
      bm.skillIndex++;
      bm.skillCdMs = Math.round(3200 * bossCdFactor(run, bm));
    }
  },
  renderOverlay(ctx, { engine }, bm, ox, oy, tick) {
    const v = bm.vars;
    const tank = engine.tanks.find((t) => t.id === bm.tankId && !t.dead);
    if (!v || !tank || v.aimMs <= 0) return;
    const dir = v.aimDir as Direction;
    const sx = tank.x + 16 + ox;
    const sy = tank.y + 16 + oy;
    const ex = sx + DIR_DX[dir] * 640;
    const ey = sy + DIR_DY[dir] * 480;
    const urgent = v.aimMs < 300;
    const col = urgent && ((tick >> 1) & 1) === 1 ? '#ffffff' : '#4ade80';
    line(ctx, sx + DIR_DX[dir] * 16, sy + DIR_DY[dir] * 16, ex, ey, col, urgent ? {} : { dash: 6, gap: 4, phase: -(tick >> 1) });
    chunkyRing(ctx, sx, sy, 18, col, { segments: 4, duty: 0.5, phase: (tick >> 2) / 4 });
  },
};
