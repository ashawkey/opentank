import { AuxItem, DIFFICULTIES, MAP_COLS, TILE_SIZE, WeaponType } from '../../../../../data/constants';
import { createEnemyTank } from '../../../../../engine/entities';
import type { GameEngine } from '../../../../../engine/gameEngine';
import { getNearestPlayer, dirToward } from '../../systems/aiUtil';
import { chunkyRing, ring } from '../../render/pixelDraw';
import { CENTER_ANCHOR, ESCORT_ANCHORS } from './classic';
import {
  BOSS_AIRSTRIKE_WARN_MS,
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
      // Sustained fire resets the hive shield regen timer
      if (bm.shield.regenMs === 0 && (v.lastShield ?? bm.shield.max) > bm.shield.layers) {
        v.regenMs = 0;
      }
      v.lastShield = bm.shield.layers;
      v.regenMs += dt;
      if (v.regenMs >= HIVE_REGEN_MS / alive) {
        v.regenMs = 0;
        bm.shield.layers += 1;
        v.lastShield = bm.shield.layers;
        engine.spawnFloatingText('+1 SHIELD', tank.x, tank.y - 10, 'Text2', { kind: 'localized', en: '+1 SHIELD', zh: '+1 护盾' });
      }
    } else if (bm.shield) {
      v.lastShield = bm.shield.layers;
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
        bossStrikeLine(engine, run, tank, target, bm.phase >= 2 ? 3 : 2, 40, FROST_BOMB_WARN_MS, 1);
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
