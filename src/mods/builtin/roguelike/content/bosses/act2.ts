import { AuxItem, DIFFICULTIES, DIR_DX, DIR_DY, Direction, MAP_COLS, MAP_ROWS, TILE_SIZE, WeaponType } from '../../../../../data/constants';
import { createEnemyTank } from '../../../../../engine/entities';
import type { GameEngine } from '../../../../../engine/gameEngine';
import { isBrick, isIron, isWater } from '../../../../../engine/tileMap';
import { getNearestPlayer, dirToward } from '../../systems/aiUtil';
import { queueLaser } from '../../systems/laserSystem';
import { box, chunkyRing, line, ring } from '../../render/pixelDraw';
import { CENTER_ANCHOR, ESCORT_ANCHORS } from './classic';
import {
  BOSS_AIRSTRIKE_WARN_MS,
  BOSS_SHELL_SPEED_SCALE,
  bossCannon,
  bossCdFactor,
  bossFloat,
  bossShell,
  bossStrikeLine,
  blockAt,
  bossVars,
  createBossMeta,
  damagePylons,
  enrageThreshold,
  freezeGround,
  placePylons,
  spawnBossTank,
  steerBoss,
} from './common';
import type { BossBehavior } from './types';

// ---------------------------------------------------------------- Hive Carrier

/** Hatch tiles (internal coords). Each keeps a cleared 5x6 reserve with a 2x2 launch pad below-left of it. */
const HIVE_HATCHES: readonly (readonly [number, number])[] = [[8, 9], [33, 9], [20, 15]];
const HIVE_HATCH_HP = 8;
/** Each standing hatch launches a scout on this cadence (staggered per hatch) */
const HIVE_LAUNCH_MS = 7000;
/** Live enemy tanks above which hatches hold their scouts */
const HIVE_MAX_ENEMIES = 9;
/** While N hatches stand, one carrier shield layer regrows every HIVE_REGEN_MS / N (reset on shield hit) */
const HIVE_REGEN_MS = 5000;

/** Launch pad (internal 2x2 top-left) of a hatch */
function hatchPad(tx: number, ty: number): [number, number] {
  return [tx - 1, ty + 1];
}

export const HIVE_CARRIER: BossBehavior = {
  spec: {
    id: 'hive_carrier',
    acts: [2],
    name: { en: 'HIVE CARRIER', zh: '蜂巢母舰' },
    subtitle: { en: 'Act II Drone Mothership', zh: '第二战区 · 无人机母舰' },
    tip: {
      en: 'Destroy the 3 hatches first: each launches scouts and keeps rebuilding the carrier shield.',
      zh: '优先摧毁 3 座舱门：它们会不断放出侦察车，并持续为母舰重建护盾。',
    },
    baseHp: 85,
    accentColor: '#a3e635',
  },
  arena: {
    // Boss spawn, escorts, and each hatch's launch pad (playable = internal - 1)
    anchors: [CENTER_ANCHOR, ...ESCORT_ANCHORS, ...HIVE_HATCHES.map(([tx, ty]) => {
      const [px, py] = hatchPad(tx, ty);
      return [px - 1, py - 1] as const;
    })],
    reserveRects: HIVE_HATCHES.map(([tx, ty]) => [tx - 3, ty - 3, 5, 6] as const),
  },
  rewardRelic: 'sig_hive_swarm',
  spawn({ engine, run }, hpMult) {
    const main = spawnBossTank(engine, 14, 20, 3, Math.round(this.spec.baseHp * hpMult), WeaponType.Rapid);
    main.auxItem = AuxItem.None;
    const vars: Record<string, number> = { regenMs: 0 };
    HIVE_HATCHES.forEach((_, i) => (vars[`launch${i}`] = 2500 + i * 1800));
    createBossMeta(run, main, this.spec.id, {
      skillCdMs: 2600,
      generators: placePylons(engine, HIVE_HATCHES, HIVE_HATCH_HP),
      shield: { layers: 3, max: 3, regenMs: 0 },
      vars,
    });
  },
  tick({ engine, run }, bm, dt) {
    const v = bossVars(bm);
    const alive = damagePylons(engine, bm, { en: 'HATCH DOWN!', zh: '舱门摧毁!' });
    const tank = engine.tanks.find((t) => t.id === bm.tankId && !t.dead);
    if (!tank || engine.state !== 'playing') return;

    if (alive === 0 && bm.phase === 1) {
      // Hive broken: shield collapses for good and the carrier goes berserk
      bm.phase = 2;
      bm.enraged = true;
      if (bm.shield) bm.shield = { layers: 0, max: 0, regenMs: 0 };
      bossFloat(engine, tank, 'HIVE BROKEN!', '蜂巢崩溃!');
      engine.playSfx('ExploseMine1');
      return;
    }

    if (alive > 0 && bm.shield && bm.shield.layers < bm.shield.max) {
      // Sustained fire (whether hitting shields or the exposed hull) resets the hive shield regen timer
      const shieldHit = bm.shield.regenMs === 0 && (v.lastShield ?? bm.shield.max) > bm.shield.layers;
      const hullHit = v.lastArmor !== undefined && tank.armor < v.lastArmor;
      if (shieldHit || hullHit) {
        v.regenMs = 0;
      }
      v.lastShield = bm.shield.layers;
      v.lastArmor = tank.armor;
      v.regenMs += dt;
      if (v.regenMs >= HIVE_REGEN_MS / alive) {
        v.regenMs = 0;
        bm.shield.layers += 1;
        v.lastShield = bm.shield.layers;
        engine.spawnFloatingText('+1 SHIELD', tank.x, tank.y - 10, 'Text2', { kind: 'localized', en: '+1 SHIELD', zh: '+1 护盾' });
      }
    } else if (bm.shield) {
      v.lastShield = bm.shield.layers;
      v.lastArmor = tank.armor;
    }

    if (engine.holdEnemyMs > 0) return;
    bm.generators?.forEach((g, i) => {
      if (!g.alive) return;
      const key = `launch${i}`;
      v[key] -= dt;
      if (v[key] > 0) return;
      v[key] = HIVE_LAUNCH_MS;
      if (engine.tanks.filter((t) => !t.isPlayer && !t.dead).length >= HIVE_MAX_ENEMIES) return;
      const [px, py] = hatchPad(g.tx, g.ty);
      const scout = createEnemyTank(4, px * TILE_SIZE, py * TILE_SIZE, DIFFICULTIES[engine.difficulty], engine.rng);
      scout.spawnAnimMs = 300;
      scout.armor = scout.maxArmor = run.act >= 2 ? 2 : 1;
      engine.tanks.push(scout);
      engine.spawnFx('_B_32A', g.tx * TILE_SIZE + 8, g.ty * TILE_SIZE + 8);
    });
  },
  control({ engine, run }, bm, tank) {
    if (tank.armor / Math.max(1, bm.maxHp) <= enrageThreshold(run) && !bm.enraged) {
      bm.enraged = true;
      bossFloat(engine, tank, 'CARRIER ENRAGED!', '母舰狂暴!');
    }
    const target = getNearestPlayer(engine, tank.x, tank.y);
    steerBoss(engine, bm, tank, target, false, 55);
    bossCannon(engine, tank, 12);

    bm.skillCdMs -= 40;
    if (bm.skillCdMs <= 0 && target) {
      const fireDir = dirToward(tank.x, tank.y, target.x, target.y);
      if (bm.skillIndex % 2 === 0) {
        // Flak screen: 5-shell Rapid fan
        for (const spread of [-4, -2, 0, 2, 4]) bossShell(engine, tank, WeaponType.Rapid, fireDir, { perpSpread: spread, speed: 9000 });
        engine.playSfx('S_Rapid');
      } else {
        // Drone bombing run: 2-3 telegraphed blasts in a line through the target (dodge sideways)
        bossStrikeLine(engine, run, tank, target, bm.phase >= 2 ? 3 : 2, 38, BOSS_AIRSTRIKE_WARN_MS, 1);
      }
      bm.skillIndex++;
      bm.skillCdMs = Math.round(3000 * bossCdFactor(run, bm));
    }
  },
  renderOverlay(ctx, _ctxB, bm, ox, oy, tick) {
    const v = bm.vars;
    if (!v || !bm.generators) return;
    // A hatch about to launch flashes its pad
    bm.generators.forEach((g, i) => {
      if (!g.alive || (v[`launch${i}`] ?? 9999) > 900) return;
      const [px, py] = hatchPad(g.tx, g.ty);
      const cx = px * TILE_SIZE + 16 + ox;
      const cy = py * TILE_SIZE + 16 + oy;
      ring(ctx, cx, cy, 14 - ((tick >> 1) & 3), ((tick >> 2) & 1) === 1 ? '#ffffff' : '#a3e635', { dash: 3, gap: 2, phase: tick });
    });
  },
};

// ---------------------------------------------------------------- Glacier Leviathan

const FROST_RADIUS_TILES = 2;
/** Leviathan ice thaws back to open ground this long after it formed (so the arena never ends up all ice) */
export const GLACIER_THAW_MS = 12000;
/** Frost bomb warning: longer than other strikes because a hull on ice accelerates 8x slower */
const FROST_BOMB_WARN_MS = 1800;

/** Freezes a tile for the Leviathan and schedules its thaw (`vars['ice' + tile index]` = ms left) */
function glacierFreeze(engine: GameEngine, v: Record<string, number>, tx: number, ty: number): void {
  if (freezeGround(engine, tx, ty)) v[`ice${ty * MAP_COLS + tx}`] = GLACIER_THAW_MS;
}

/** Counts down the thaw timers; ice the Leviathan made turns back into open ground */
function thawGlacierIce(engine: GameEngine, v: Record<string, number>, dt: number): void {
  for (const key of Object.keys(v)) {
    if (!key.startsWith('ice')) continue;
    v[key] -= dt;
    if (v[key] > 0) continue;
    delete v[key];
    const idx = Number(key.slice(3));
    const tx = idx % MAP_COLS;
    const ty = (idx - tx) / MAP_COLS;
    const t0 = engine.map.get0(tx, ty);
    if (t0 >= 0 && t0 <= 3) engine.map.set0(tx, ty, -1);
  }
}

export const GLACIER_LEVIATHAN: BossBehavior = {
  spec: {
    id: 'glacier_leviathan',
    acts: [2],
    name: { en: 'GLACIER LEVIATHAN', zh: '冰川利维坦' },
    subtitle: { en: 'Act II Amphibious Icebreaker', zh: '第二战区 · 两栖破冰舰' },
    tip: {
      en: 'Its frost ices the ground for 12s and hulls crawl on ice: stay off it when frost bombs fall. AntiSkid stops the sliding.',
      zh: '冰霜会把地面冻结 12 秒，冰面上难以加速：投下冰霜炸弹时别站在冰上。防滑核心可避免打滑。',
    },
    baseHp: 90,
    accentColor: '#67e8f9',
  },
  arena: { forceBiome: 'glacier_outpost', anchors: [CENTER_ANCHOR, ...ESCORT_ANCHORS] },
  rewardRelic: 'sig_glacier_heart',
  spawn({ engine, run }, hpMult) {
    const main = spawnBossTank(engine, 15, 20, 3, Math.round(this.spec.baseHp * hpMult), WeaponType.Rapid);
    // Amphibious hull: crosses water like an AmphiTank
    main.auxItem = AuxItem.AmphiTank;
    createBossMeta(run, main, this.spec.id, { skillCdMs: 2800, vars: { trailTx: -1, trailTy: -1 } });
  },
  tick({ engine, run }, bm, dt) {
    if (engine.state !== 'playing') return;
    const v = bossVars(bm);
    thawGlacierIce(engine, v, dt);
    // The center frost shard (its straight Rapid shell) glazes a 2-tile-wide (hull-wide) lane as it flies
    for (const b of engine.bullets) {
      if (b.dead || b.ownerId !== bm.tankId || b.weapon !== WeaponType.Rapid || b.perpSpread !== 0) continue;
      const [bx, by] = blockAt(b.x + 8, b.y + 8);
      for (let oy = 0; oy <= 1; oy++) for (let ox = 0; ox <= 1; ox++) glacierFreeze(engine, v, bx + ox, by + oy);
    }
    // Frost bombs freeze a disc of ground as they land (blasts tick after boss ticks this frame).
    // The disc is centered on a tile corner (even width) so it lines up with 2x2 hulls.
    for (const bl of run.blasts) {
      if (bl.ownerId !== bm.tankId || bl.timerMs > dt) continue;
      const [bx, by] = blockAt(bl.x, bl.y);
      for (let dy = -FROST_RADIUS_TILES; dy <= FROST_RADIUS_TILES + 1; dy++) {
        for (let dx = -FROST_RADIUS_TILES; dx <= FROST_RADIUS_TILES + 1; dx++) {
          // Offsets of the tile centers from the corner, doubled to stay in integers
          const ex = 2 * dx - 1;
          const ey = 2 * dy - 1;
          if (ex * ex + ey * ey <= 26) glacierFreeze(engine, v, bx + dx, by + dy);
        }
      }
    }
  },
  control({ engine, run }, bm, tank) {
    const v = bossVars(bm);
    // Hit side effects may strip the aux core; the amphibious hull never loses it
    tank.auxItem = AuxItem.AmphiTank;
    if (tank.armor / Math.max(1, bm.maxHp) <= enrageThreshold(run) && bm.phase < 2) {
      bm.phase = 2;
      bm.enraged = true;
      bossFloat(engine, tank, 'PHASE 2: BLIZZARD!', '二阶段：暴风雪!');
    }
    // Phase 2: the hull leaves a sheet of ice behind it
    if (bm.phase >= 2) {
      const tx = Math.floor((tank.x + 16) / TILE_SIZE);
      const ty = Math.floor((tank.y + 16) / TILE_SIZE);
      if (tx !== v.trailTx || ty !== v.trailTy) {
        for (let oy = -1; oy <= 0; oy++) for (let ox = -1; ox <= 0; ox++) glacierFreeze(engine, v, tx + ox, ty + oy);
        v.trailTx = tx;
        v.trailTy = ty;
      }
    }
    const target = getNearestPlayer(engine, tank.x, tank.y);
    steerBoss(engine, bm, tank, target, false, 60);
    bossCannon(engine, tank, 12);

    bm.skillCdMs -= 40;
    if (bm.skillCdMs <= 0 && target) {
      const fireDir = dirToward(tank.x, tank.y, target.x, target.y);
      if (bm.skillIndex % 2 === 0) {
        // Frost shard spread (freezes its flight path)
        for (const spread of [-3, 0, 3]) bossShell(engine, tank, WeaponType.Rapid, fireDir, { perpSpread: spread, speed: 8000, lifetimeMs: 2200 });
        engine.playSfx('S_Rapid');
      } else {
        // Frost bombs in a line through the target, with extra warning since hulls crawl on ice
        bossStrikeLine(engine, run, tank, target, bm.phase >= 2 ? 3 : 2, 30, FROST_BOMB_WARN_MS, 1);
      }
      bm.skillIndex++;
      bm.skillCdMs = Math.round(2900 * bossCdFactor(run, bm));
    }
  },
  renderOverlay(ctx, { run }, bm, ox, oy, tick) {
    // Frost bombs get an icy segmented inner rim on top of the generic red telegraph
    for (const bl of run.blasts) {
      if (bl.ownerId !== bm.tankId) continue;
      chunkyRing(ctx, bl.x + ox, bl.y + oy, bl.radiusPx - 5, '#cffafe', { width: 1, segments: 12, duty: 0.5, phase: -(tick >> 2) / 4, outline: '#0e4a5c' });
    }
  },
};

// ---------------------------------------------------------------- Tesla Weaver

/** Internal tile coords of the 4 Tesla coil deployment points */
const TESLA_COILS: readonly (readonly [number, number])[] = [[10, 10], [31, 10], [10, 21], [31, 21]];
const TESLA_COIL_HP = 6;
const TESLA_GRID_CD_MS = 5600;
const TESLA_GRID_WARN_MS = 1200;
const TESLA_GRID_ACTIVE_MS = 1500;

/** Distance from point (px, py) to segment (ax, ay)-(bx, by) */
function pointToSegmentDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  if (len2 === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / len2));
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

function teslaNodes(engine: GameEngine, bm: { generators?: { tx: number; ty: number; alive: boolean }[]; tankId: number; phase: number }): [number, number][] {
  const pts: [number, number][] = [];
  for (const g of bm.generators ?? []) {
    if (g.alive) pts.push([g.tx * TILE_SIZE + 8, g.ty * TILE_SIZE + 8]);
  }
  if (bm.phase >= 2) {
    const tank = engine.tanks.find((t) => t.id === bm.tankId && !t.dead);
    if (tank) pts.push([tank.x + 16, tank.y + 16]);
  }
  return pts;
}

export const TESLA_WEAVER: BossBehavior = {
  spec: {
    id: 'tesla_weaver',
    acts: [2],
    name: { en: 'TESLA WEAVER', zh: '磁暴织网者' },
    subtitle: { en: 'Act II High-Voltage Engineer', zh: '第二战区 · 高压电网工兵' },
    tip: {
      en: 'Destroy its Tesla coils to cut the high-voltage grid; in Phase 2 the boss itself anchors a live beam.',
      zh: '优先摧毁场上的特斯拉线圈柱即可剪断电网；二阶段首领本体也会拉起高压电弧。',
    },
    baseHp: 88,
    accentColor: '#22d3ee',
  },
  arena: {
    anchors: [CENTER_ANCHOR, ...ESCORT_ANCHORS, ...TESLA_COILS.map(([tx, ty]) => [tx - 2, ty - 2] as const)],
    reserveRects: TESLA_COILS.map(([tx, ty]) => [tx - 3, ty - 3, 5, 5] as const),
  },
  rewardRelic: 'sig_tesla_coil',
  spawn({ engine, run }, hpMult) {
    const main = spawnBossTank(engine, 15, 20, 3, Math.round(this.spec.baseHp * hpMult), WeaponType.Rapid);
    main.auxItem = AuxItem.None;
    // Start with 3 of the 4 coils deployed; the 4th slot starts destroyed and can be rebuilt later
    const gens = placePylons(engine, TESLA_COILS.slice(0, 3), TESLA_COIL_HP);
    gens.push({ tx: TESLA_COILS[3][0], ty: TESLA_COILS[3][1], hp: 0, maxHp: TESLA_COIL_HP, alive: false });
    createBossMeta(run, main, this.spec.id, {
      skillCdMs: 2800,
      generators: gens,
      vars: { gridCdMs: 3600, gridWarnMs: 0, gridActiveMs: 0 },
    });
  },
  tick({ engine, run }, bm, dt) {
    if (engine.state !== 'playing') return;
    damagePylons(engine, bm, { en: 'COIL DOWN!', zh: '线圈摧毁!' });
    const tank = engine.tanks.find((t) => t.id === bm.tankId && !t.dead);
    if (!tank || engine.holdEnemyMs > 0) return;

    const v = bossVars(bm);
    const nodes = teslaNodes(engine, bm);
    if (nodes.length < 2) {
      v.gridWarnMs = 0;
      v.gridActiveMs = 0;
      return;
    }

    if (v.gridActiveMs > 0) {
      v.gridActiveMs = Math.max(0, v.gridActiveMs - dt);
      for (const p of engine.tanks) {
        if (!p.isPlayer || p.dead || p.spawnAnimMs > 0 || p.invulnMs > 0) continue;
        const px = p.x + 16;
        const py = p.y + 16;
        for (let i = 0; i < nodes.length; i++) {
          const a = nodes[i];
          const b = nodes[(i + 1) % nodes.length];
          if (nodes.length === 2 && i > 0) break;
          if (pointToSegmentDist(px, py, a[0], a[1], b[0], b[1]) <= 14) {
            engine.damageTank(p, 1, 0, tank.id, true);
            (run.arcFx ??= []).push({ pts: [a[0], a[1], px, py], ttlMs: 220, team: 0 });
            engine.playSfx('HitTank');
            break;
          }
        }
      }
      return;
    }

    if (v.gridWarnMs > 0) {
      v.gridWarnMs -= dt;
      if (v.gridWarnMs <= 0) {
        v.gridWarnMs = 0;
        v.gridActiveMs = TESLA_GRID_ACTIVE_MS;
        engine.playSfx('S_Rapid');
      }
      return;
    }

    v.gridCdMs -= dt;
    if (v.gridCdMs <= 0) {
      v.gridWarnMs = TESLA_GRID_WARN_MS;
      v.gridCdMs = Math.round(TESLA_GRID_CD_MS * bossCdFactor(run, bm));
    }
  },
  control({ engine, run }, bm, tank) {
    if (tank.armor / Math.max(1, bm.maxHp) <= enrageThreshold(run) && bm.phase < 2) {
      bm.phase = 2;
      bm.enraged = true;
      bossFloat(engine, tank, 'PHASE 2: HIGH VOLTAGE!', '二阶段：高压过载!');
    }
    const target = getNearestPlayer(engine, tank.x, tank.y);
    const v = bossVars(bm);
    const gridBusy = (v.gridWarnMs ?? 0) > 0 || (v.gridActiveMs ?? 0) > 0;
    steerBoss(engine, bm, tank, target, gridBusy, 55);
    bossCannon(engine, tank, 12);

    bm.skillCdMs -= 40;
    if (bm.skillCdMs <= 0 && target) {
      const cd = bossCdFactor(run, bm);
      const fireDir = dirToward(tank.x, tank.y, target.x, target.y);
      const aliveCoils = (bm.generators ?? []).filter((g) => g.alive);
      if (bm.skillIndex % 2 === 0) {
        // Arc Volley + refraction bolt from the nearest alive coil
        for (const spread of [-2, 0, 2]) bossShell(engine, tank, WeaponType.Rapid, fireDir, { perpSpread: spread, speed: 9200 });
        if (aliveCoils.length > 0) {
          const c = aliveCoils[bm.skillIndex % aliveCoils.length];
          const cx = c.tx * TILE_SIZE + 8;
          const cy = c.ty * TILE_SIZE + 8;
          const rDir = dirToward(cx - 16, cy - 16, target.x, target.y);
          engine.spawnBullet({
            weapon: WeaponType.Armor,
            dir: rDir,
            team: 0,
            ownerId: tank.id,
            x: cx - 8,
            y: cy - 8,
            life: 3,
            speed: Math.round(8500 * BOSS_SHELL_SPEED_SCALE),
          });
          (run.arcFx ??= []).push({ pts: [tank.x + 16, tank.y + 16, cx, cy], ttlMs: 260, team: 0 });
        }
        engine.playSfx('S_Rapid');
      } else {
        // Redeploy a destroyed coil (up to 3 alive) if free of player hulls, else 4-way Arc Nova
        const dead = (bm.generators ?? []).find(
          (g) =>
            !g.alive &&
            !engine.tanks.some((t) => !t.dead && Math.abs(t.x + 16 - (g.tx * TILE_SIZE + 8)) < 28 && Math.abs(t.y + 16 - (g.ty * TILE_SIZE + 8)) < 28)
        );
        if (dead && aliveCoils.length < 3) {
          dead.alive = true;
          dead.hp = TESLA_COIL_HP - 1;
          dead.maxHp = TESLA_COIL_HP - 1;
          engine.map.set1(dead.tx, dead.ty, 40, false);
          engine.spawnFx('_B_32A', dead.tx * TILE_SIZE + 8, dead.ty * TILE_SIZE + 8);
          bossFloat(engine, tank, 'COIL DEPLOYED!', '线圈部署!', false);
        } else {
          for (let d = 0; d < 4; d++) bossShell(engine, tank, WeaponType.Armor, d as Direction, { life: 3, speed: 8000 });
          engine.playSfx('S_Armor');
        }
      }
      bm.skillIndex++;
      bm.skillCdMs = Math.round(3100 * cd);
    }
  },
  renderOverlay(ctx, { engine }, bm, ox, oy, tick) {
    const v = bm.vars;
    if (!v) return;
    const nodes = teslaNodes(engine, bm);
    if (nodes.length < 2) return;
    const blink = ((tick >> 1) & 1) === 1;
    if (v.gridWarnMs > 0) {
      const col = v.gridWarnMs < 350 && blink ? '#ffffff' : '#22d3ee';
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        const b = nodes[(i + 1) % nodes.length];
        if (nodes.length === 2 && i > 0) break;
        line(ctx, a[0] + ox, a[1] + oy, b[0] + ox, b[1] + oy, col, { dash: 4, gap: 4, phase: -(tick >> 1) });
      }
    } else if (v.gridActiveMs > 0) {
      const col = blink ? '#ffffff' : '#67e8f9';
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        const b = nodes[(i + 1) % nodes.length];
        if (nodes.length === 2 && i > 0) break;
        line(ctx, a[0] + ox, a[1] + oy, b[0] + ox, b[1] + oy, '#0891b2', { size: 3 });
        line(ctx, a[0] + ox, a[1] + oy, b[0] + ox, b[1] + oy, col, { size: 1 });
      }
    }
  },
};

// ---------------------------------------------------------------- Bastion Architect

const BASTION_BUILD_WARN_MS = 1000;
const BASTION_BRICK_TTL_MS = 12000;
const BASTION_IRON_TTL_MS = 8000;
const BASTION_LASER_WARN_MS = 1100;

/** 4 tiles of the wall bar centered at internal tile (cx, cy) perpendicular to `dir` */
function bastionWallTiles(cx: number, cy: number, dir: Direction): [number, number][] {
  const horiz = dir === Direction.Up || dir === Direction.Down;
  const out: [number, number][] = [];
  for (let o = -2; o <= 1; o++) {
    out.push(horiz ? [cx + o, cy] : [cx, cy + o]);
  }
  return out;
}

function canBuildWallAt(engine: GameEngine, tx: number, ty: number): boolean {
  if (tx < 2 || ty < 2 || tx > MAP_COLS - 3 || ty > MAP_ROWS - 3) return false;
  if (engine.map.get1(tx, ty) >= 24 || isWater(engine.map.get0(tx, ty))) return false;
  const mx = tx * TILE_SIZE + 8;
  const my = ty * TILE_SIZE + 8;
  return !engine.tanks.some((t) => !t.dead && Math.abs(t.x + 16 - mx) < 26 && Math.abs(t.y + 16 - my) < 26);
}

export const BASTION_ARCHITECT: BossBehavior = {
  spec: {
    id: 'bastion_architect',
    acts: [2],
    name: { en: 'BASTION ARCHITECT', zh: '重筑巨像' },
    subtitle: { en: 'Act II Mobile Fortress Builder', zh: '第二战区 · 移动筑垒要塞' },
    tip: {
      en: 'It raises temporary walls then shatters them into shrapnel — break its walls early or flank around its shields.',
      zh: '它会构筑临时掩体再引爆为破片——趁引爆前拆掉墙体，或绕侧翼打击本体。',
    },
    baseHp: 94,
    accentColor: '#eab308',
  },
  arena: { anchors: [CENTER_ANCHOR, ...ESCORT_ANCHORS] },
  rewardRelic: 'sig_bastion_kit',
  spawn({ engine, run }, hpMult) {
    const main = spawnBossTank(engine, 13, 20, 3, Math.round(this.spec.baseHp * hpMult), WeaponType.Explose);
    main.auxItem = AuxItem.None;
    createBossMeta(run, main, this.spec.id, {
      skillCdMs: 2600,
      shield: { layers: 2, max: 2, regenMs: 0 },
      vars: { buildMs: 0, shatterMs: 0, shatterCount: 0, bx: 0, by: 0, bDir: Direction.Down },
    });
  },
  tick({ engine }, bm, dt) {
    if (engine.state !== 'playing') return;
    const v = bossVars(bm);
    // Decay temporary constructed walls
    for (const key of Object.keys(v)) {
      if (!key.startsWith('w')) continue;
      v[key] -= dt;
      if (v[key] > 0) continue;
      delete v[key];
      const idx = Number(key.slice(1));
      const tx = idx % MAP_COLS;
      const ty = (idx - tx) / MAP_COLS;
      const t1 = engine.map.get1(tx, ty);
      if (isBrick(t1) || isIron(t1)) {
        engine.map.set1(tx, ty, -1, false);
        engine.spawnFx('_B_16', tx * TILE_SIZE + 8, ty * TILE_SIZE + 8);
      }
    }
    // Complete telegraphed wall shatter into 4-way shrapnel
    if ((v.shatterMs ?? 0) > 0) {
      v.shatterMs -= dt;
      if (v.shatterMs <= 0) {
        v.shatterMs = 0;
        const count = v.shatterCount ?? 0;
        v.shatterCount = 0;
        let shattered = 0;
        for (let i = 0; i < count; i++) {
          const idx = v[`s${i}`];
          delete v[`s${i}`];
          if (idx === undefined) continue;
          delete v[`w${idx}`];
          const tx = idx % MAP_COLS;
          const ty = (idx - tx) / MAP_COLS;
          const t1 = engine.map.get1(tx, ty);
          if (!isBrick(t1) && !isIron(t1)) continue;
          engine.map.set1(tx, ty, -1, false);
          engine.spawnFx('_B_32A', tx * TILE_SIZE + 8, ty * TILE_SIZE + 8);
          for (let d = 0; d < 4; d++) {
            engine.spawnBullet({
              weapon: WeaponType.Rapid,
              dir: d as Direction,
              team: 0,
              ownerId: bm.tankId,
              x: tx * TILE_SIZE,
              y: ty * TILE_SIZE,
              life: 1,
              speed: Math.round(7500 * BOSS_SHELL_SPEED_SCALE),
              lifetimeMs: 1100,
            });
          }
          shattered++;
        }
        if (shattered > 0) engine.playSfx('ExploseShort1');
      }
    }
    // Complete telegraphed wall construction
    if (v.buildMs > 0) {
      v.buildMs -= dt;
      if (v.buildMs <= 0) {
        v.buildMs = 0;
        const tiles = bastionWallTiles(v.bx, v.by, v.bDir as Direction);
        tiles.forEach(([tx, ty], i) => {
          if (!canBuildWallAt(engine, tx, ty)) return;
          const makeIron = bm.phase >= 2 && (i === 1 || i === 2);
          engine.map.set1(tx, ty, makeIron ? 56 + (i & 3) : 24 + (i & 3), false);
          v[`w${ty * MAP_COLS + tx}`] = makeIron ? BASTION_IRON_TTL_MS : BASTION_BRICK_TTL_MS;
          engine.spawnFx('_B_16', tx * TILE_SIZE + 8, ty * TILE_SIZE + 8);
        });
        engine.playSfx('HitWall');
      }
    }
  },
  control({ engine, run }, bm, tank) {
    const v = bossVars(bm);
    if (tank.armor / Math.max(1, bm.maxHp) <= enrageThreshold(run) && bm.phase < 2) {
      bm.phase = 2;
      bm.enraged = true;
      bossFloat(engine, tank, 'PHASE 2: IRON CITADEL!', '二阶段：钢铁堡垒!');
    }
    const target = getNearestPlayer(engine, tank.x, tank.y);
    const telegraphing = run.lasers.some((l) => l.ownerId === tank.id);
    steerBoss(engine, bm, tank, target, v.buildMs > 0 || telegraphing, 50);
    if (!telegraphing) bossCannon(engine, tank, 12);

    bm.skillCdMs -= 40;
    if (bm.skillCdMs <= 0 && target && v.buildMs <= 0 && !telegraphing) {
      const cd = bossCdFactor(run, bm);
      const fireDir = dirToward(tank.x, tank.y, target.x, target.y);
      const wallKeys = Object.keys(v).filter((k) => k.startsWith('w'));
      const step = bm.skillIndex % 3;
      if (step === 2) {
        // Resonance laser: pierces straight through its own temporary iron/brick walls
        tank.dir = fireDir;
        queueLaser(run, {
          ownerId: tank.id,
          team: 0,
          x: tank.x + 16,
          y: tank.y + 16,
          dir: fireDir,
          timerMs: BASTION_LASER_WARN_MS,
          damage: 2,
          pierceWalls: true,
          color: '#facc15',
        });
      } else if (step === 0 || wallKeys.length === 0) {
        // Telegraph a 4-tile wall bar 3 tiles ahead toward the target
        const cx = Math.round((tank.x + 16) / TILE_SIZE) + DIR_DX[fireDir] * 3;
        const cy = Math.round((tank.y + 16) / TILE_SIZE) + DIR_DY[fireDir] * 3;
        v.bx = Math.max(4, Math.min(MAP_COLS - 5, cx));
        v.by = Math.max(4, Math.min(MAP_ROWS - 5, cy));
        v.bDir = fireDir;
        v.buildMs = BASTION_BUILD_WARN_MS;
      } else {
        // Telegraph up to 3 surviving constructed walls to shatter into 4-way shrapnel
        let queued = 0;
        for (const k of wallKeys) {
          if (queued >= 3) break;
          const idx = Number(k.slice(1));
          const tx = idx % MAP_COLS;
          const ty = (idx - tx) / MAP_COLS;
          const t1 = engine.map.get1(tx, ty);
          if (!isBrick(t1) && !isIron(t1)) {
            delete v[k];
            continue;
          }
          v[`s${queued}`] = idx;
          queued++;
        }
        if (queued > 0) {
          v.shatterCount = queued;
          v.shatterMs = 800;
          bossFloat(engine, tank, 'SHATTER!', '破障震荡!', false);
        } else {
          for (const spread of [-2, 0, 2]) bossShell(engine, tank, WeaponType.Explose, fireDir, { perpSpread: spread, powerLvl: 2 });
          engine.playSfx('S_Explose');
        }
      }
      bm.skillIndex++;
      bm.skillCdMs = Math.round(3000 * cd);
    }
  },
  renderOverlay(ctx, { engine }, bm, ox, oy, tick) {
    const v = bm.vars;
    if (!v) return;
    if (v.buildMs > 0) {
      const hot = v.buildMs < 350 && ((tick >> 2) & 1) === 1 ? '#ffffff' : '#eab308';
      for (const [tx, ty] of bastionWallTiles(v.bx, v.by, v.bDir as Direction)) {
        if (!canBuildWallAt(engine, tx, ty)) continue;
        box(ctx, tx * TILE_SIZE + ox, ty * TILE_SIZE + oy, TILE_SIZE, TILE_SIZE, hot);
      }
    }
    if ((v.shatterMs ?? 0) > 0) {
      const hot = ((tick >> 1) & 1) === 1 ? '#ffffff' : '#ef4444';
      const count = v.shatterCount ?? 0;
      for (let i = 0; i < count; i++) {
        const idx = v[`s${i}`];
        if (idx === undefined) continue;
        const tx = idx % MAP_COLS;
        const ty = (idx - tx) / MAP_COLS;
        box(ctx, tx * TILE_SIZE + ox, ty * TILE_SIZE + oy, TILE_SIZE, TILE_SIZE, hot);
      }
    }
  },
};
