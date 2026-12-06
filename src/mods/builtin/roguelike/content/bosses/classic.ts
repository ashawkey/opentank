import { AuxItem, Direction, TILE_SIZE, WeaponType } from '../../../../../data/constants';
import { BOSS_SUMMON_INTERVAL_MS, getNearestPlayer, dirToward } from '../../systems/aiUtil';
import { queueLaser } from '../../systems/laserSystem';
import {
  bossCannon,
  bossCdFactor,
  bossFloat,
  bossShell,
  bossStrikeLine,
  createBossMeta,
  enrageThreshold,
  placePylons,
  spawnBossTank,
  spawnFireBlock,
  steerBoss,
  updatePylons,
} from './common';
import type { BossBehavior } from './types';

/** Shared escort spawn spots (top corners) every boss arena keeps open */
export const ESCORT_ANCHORS: readonly [number, number][] = [[3, 0], [35, 0]];
/** Default main boss spawn (top center) */
export const CENTER_ANCHOR: [number, number] = [19, 2];

export const INFERNO_JUGGERNAUT: BossBehavior = {
  spec: {
    id: 'inferno_juggernaut',
    acts: [1],
    name: { en: 'INFERNO JUGGERNAUT', zh: '焦土堡垒' },
    subtitle: { en: 'Act I Flame Dreadnought', zh: '第一战区 · 烈焰无畏舰' },
    tip: { en: 'Below half HP it leaves a burning trail — keep moving, fight from range.', zh: '半血后沿途留下火焰——保持走位，远距离作战。' },
    baseHp: 56,
    accentColor: '#fb923c',
  },
  arena: { anchors: [CENTER_ANCHOR, ...ESCORT_ANCHORS] },
  rewardRelic: 'sig_inferno_core',
  spawn({ engine, run }, hpMult) {
    const hp = Math.round(this.spec.baseHp * hpMult);
    const main = spawnBossTank(engine, 11, 20, 3, hp, WeaponType.Fire);
    // Archetype 11 carries a Shield of Moon (frontal shell block); the Inferno Juggernaut fights without it
    main.auxItem = AuxItem.None;
    createBossMeta(run, main, this.spec.id);
  },
  control({ engine, run }, bm, tank) {
    const hpRatio = tank.armor / Math.max(1, bm.maxHp);
    if (hpRatio <= enrageThreshold(run) && bm.phase < 2) {
      bm.phase = 2;
      bm.enraged = true;
      bossFloat(engine, tank, 'PHASE 2: INFERNO!', '二阶段：焦土炼狱!');
    }
    const target = getNearestPlayer(engine, tank.x, tank.y);

    // Phase 2: every time the hull advances a tile, the 2x2-footprint tiles it vacated catch fire
    if (bm.phase >= 2) {
      const cx = Math.floor((tank.x + 16) / TILE_SIZE);
      const cy = Math.floor((tank.y + 16) / TILE_SIZE);
      if (bm.trailTx === undefined || bm.trailTy === undefined) {
        bm.trailTx = cx;
        bm.trailTy = cy;
      } else if (cx !== bm.trailTx || cy !== bm.trailTy) {
        // Footprint of a hull centered on tile corner (c) covers tiles c-1..c on each axis
        for (let ty = bm.trailTy - 1; ty <= bm.trailTy; ty++) {
          for (let tx = bm.trailTx - 1; tx <= bm.trailTx; tx++) {
            const stillCovered = tx >= cx - 1 && tx <= cx && ty >= cy - 1 && ty <= cy;
            if (!stillCovered) engine.spawnFire(tx, ty, 0, tank.id, 1);
          }
        }
        bm.trailTx = cx;
        bm.trailTy = cy;
      }
    }

    const telegraphing = run.lasers.some((l) => l.ownerId === tank.id);
    steerBoss(engine, bm, tank, target, telegraphing);
    if (!telegraphing) {
      bossCannon(engine, tank);
      bm.skillCdMs -= 40;
    }
    if (bm.skillCdMs <= 0 && target && !telegraphing) {
      const fireDir = dirToward(tank.x, tank.y, target.x, target.y);
      if (bm.phase >= 2 && bm.skillIndex % 2 === 1) {
        // Phase 2 thermal laser: pierces cover and ignites hit targets
        tank.dir = fireDir;
        queueLaser(run, {
          ownerId: tank.id,
          team: 0,
          x: tank.x + 16,
          y: tank.y + 16,
          dir: fireDir,
          timerMs: 1100,
          damage: 1,
          pierceWalls: true,
          color: '#fb923c',
          igniteHits: true,
        });
      } else {
        // Signature napalm shell
        bossShell(engine, tank, WeaponType.Fire, fireDir, { powerLvl: 2 });
        engine.playSfx('S_Fire');
      }
      bm.skillIndex++;
      bm.skillCdMs = Math.round(2800 * bossCdFactor(run, bm));
    }
  },
};

/** Sniper laser warning (ms); enrage / Protocol speed up the cadence, not the warning */
const TWIN_LASER_WARN_MS = 1150;

export const TWIN_RAIL_STRIDERS: BossBehavior = {
  spec: {
    id: 'twin_rail_striders',
    acts: [2],
    name: { en: 'TWIN RAIL-STRIDERS', zh: '磁暴双子' },
    subtitle: { en: 'Act II Synchronized Sniper & Aegis', zh: '第二战区 · 磁轨狙击与神盾联队' },
    tip: { en: 'Step out of the sniper laser line; the survivor enrages when one twin falls.', zh: '躲开狙击激光的预警线；击毁一台后另一台会狂暴。' },
    baseHp: 44, // Each of the two bosses!
    accentColor: '#38bdf8',
  },
  arena: { anchors: [CENTER_ANCHOR, [9, 2], [29, 2], ...ESCORT_ANCHORS] },
  rewardRelic: 'sig_twin_coil',
  spawn({ engine, run }, hpMult) {
    const hp = Math.round(this.spec.baseHp * hpMult);
    // Alpha Sniper (AP heavy) + Beta Aegis (Shielded Explose heavy)
    const alpha = spawnBossTank(engine, 15, 10, 3, hp, WeaponType.Armor);
    const beta = spawnBossTank(engine, 19, 30, 3, Math.round(hp * 1.1), WeaponType.Explose);
    beta.auxItem = AuxItem.ShieldOfMoon;
    createBossMeta(run, alpha, this.spec.id, { role: 'alpha', skillCdMs: 3500, moveCdMs: 1200 });
    createBossMeta(run, beta, this.spec.id, {
      role: 'beta',
      skillCdMs: 4200,
      moveCdMs: 1400,
      // Only one twin summons at a time
      summonCdMs: 9999999,
      // The Aegis twin carries a regenerating 2-layer shield
      shield: { layers: 2, max: 2, regenMs: 0 },
    });
  },
  control({ engine, run }, bm, tank) {
    const target = getNearestPlayer(engine, tank.x, tank.y);
    const telegraphing = run.lasers.some((l) => l.ownerId === tank.id);
    steerBoss(engine, bm, tank, target, telegraphing);
    if (!telegraphing) {
      bossCannon(engine, tank);
      bm.skillCdMs -= 40;
    }
    if (bm.skillCdMs <= 0 && target) {
      const cd = bossCdFactor(run, bm);
      const fireDir = dirToward(tank.x, tank.y, target.x, target.y);
      tank.dir = fireDir;
      if (bm.role === 'alpha') {
        // Lock wall-piercing laser telegraph for a fixed 1.15s (never shortened: a hull needs ~0.9s to clear the line)
        queueLaser(run, {
          ownerId: tank.id,
          team: 0,
          x: tank.x + 16,
          y: tank.y + 16,
          dir: fireDir,
          timerMs: TWIN_LASER_WARN_MS,
          damage: 2,
          pierceWalls: true,
          color: '#38bdf8',
        });
        bm.skillCdMs = Math.round(4200 * cd);
      } else {
        bossShell(engine, tank, WeaponType.Explose, fireDir, { powerLvl: bm.enraged ? 3 : 2 });
        engine.playSfx('S_Explose');
        bm.skillCdMs = Math.round(3200 * cd);
      }
    }
  },
  onPartKilled({ engine, run }) {
    const survivor = run.bosses.find((b) => b.bossId === this.spec.id);
    if (!survivor) return;
    survivor.enraged = true;
    survivor.summonCdMs = Math.min(survivor.summonCdMs, BOSS_SUMMON_INTERVAL_MS);
    const st = engine.tanks.find((t) => t.id === survivor.tankId);
    if (st) bossFloat(engine, st, 'TWIN ENRAGED!', '双子狂暴!');
  },
};

const OMEGA_PYLONS: readonly [number, number][] = [[6, 6], [35, 6], [6, 24], [35, 24]];

export const OMEGA_CORE: BossBehavior = {
  spec: {
    id: 'omega_core',
    acts: [3],
    name: { en: 'OMEGA COMMAND CORE', zh: '钢铁核心·欧米茄' },
    subtitle: { en: 'Final Sovereign AI Tank', zh: '终局战区 · 机械主宰核心' },
    tip: { en: 'Invulnerable until all 4 corner pylons are destroyed.', zh: '摧毁四角全部 4 座能量塔之前无敌。' },
    baseHp: 140,
    accentColor: '#f43f5e',
  },
  // Pylon anchors are the playable 2x2 spots next to the pylon tiles (internal coords - 1)
  arena: { anchors: [CENTER_ANCHOR, ...ESCORT_ANCHORS, [5, 5], [34, 5], [5, 23], [34, 23]] },
  rewardRelic: 'sig_omega_reactor',
  spawn({ engine, run }, hpMult) {
    const hp = Math.round(this.spec.baseHp * hpMult);
    const main = spawnBossTank(engine, 15, 20, 3, hp, WeaponType.Explose);
    createBossMeta(run, main, this.spec.id, {
      generators: placePylons(engine, OMEGA_PYLONS, 7),
      ringShrinkStage: 0,
      // 3 regenerating layers that only matter once the pylons are down
      shield: { layers: 3, max: 3, regenMs: 0 },
    });
  },
  tick(ctx, bm) {
    updatePylons(ctx, bm, (tank) => {
      bossFloat(ctx.engine, tank, 'SHIELD BROKEN!', '首领护盾击破!');
      ctx.engine.playSfx('ExploseMine1');
    });
  },
  control({ engine, run }, bm, tank) {
    const hpRatio = tank.armor / Math.max(1, bm.maxHp);
    if (hpRatio <= 0.35 + (run.protocol >= 10 ? 0.1 : 0) && bm.phase < 3) {
      bm.phase = 3;
      bm.enraged = true;
      bossFloat(engine, tank, 'PHASE 3: OVERLOAD!', '三阶段：终极过载!');
      // Perimeter fire ring: hull-sized 2x2 blocks with 4-tile gaps. Lv0 fire never spreads (heat
      // diffusion needs Lv1+), so the gaps stay open and it can't swallow the spawn row.
      for (let tx = 2; tx <= 38; tx += 6) {
        spawnFireBlock(engine, tx, 2, 0, tank.id, 0, 12000);
        spawnFireBlock(engine, tx, 28, 0, tank.id, 0, 12000);
      }
    }
    const target = getNearestPlayer(engine, tank.x, tank.y);
    steerBoss(engine, bm, tank, target);
    bossCannon(engine, tank);

    bm.skillCdMs -= 40;
    if (bm.skillCdMs <= 0 && target) {
      const fireDir = dirToward(tank.x, tank.y, target.x, target.y);
      const cycle = bm.skillIndex % 3;
      bm.skillIndex++;
      if (cycle === 0) {
        // 3-shot Rapid fan
        for (const spread of [-2, 0, 2]) bossShell(engine, tank, WeaponType.Rapid, fireDir, { perpSpread: spread, speed: 9500 });
        engine.playSfx('S_Rapid');
      } else if (cycle === 1) {
        // Targeted airstrikes in a line through the player (dodge sideways)
        bossStrikeLine(engine, run, tank, target, bm.phase >= 3 ? 3 : 2);
      } else {
        // 4-way AP nova
        for (let d = 0; d < 4; d++) bossShell(engine, tank, WeaponType.Armor, d as Direction, { life: 4, speed: 7500 });
        engine.playSfx('S_Armor');
      }
      bm.skillCdMs = Math.round(2800 * bossCdFactor(run, bm));
    }
  },
};
