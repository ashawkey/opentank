import { AuxItem, DIFFICULTIES, DIR_DX, DIR_DY, TILE_SIZE, WEAPONS, WeaponType } from '../../../../../data/constants';
import { createEnemyTank, TankEntity } from '../../../../../engine/entities';
import type { GameEngine } from '../../../../../engine/gameEngine';
import { getMainGunProfile, subCarrierWeapon } from '../weapons';
import { getPlayerBuild } from '../../state';
import { getNearestPlayer, dirToward } from '../../systems/aiUtil';
import { hasWallBetween, queueLaser } from '../../systems/laserSystem';
import { chunkyRing, label } from '../../render/pixelDraw';
import { CENTER_ANCHOR, ESCORT_ANCHORS } from './classic';
import {
  BOSS_AIRSTRIKE_WARN_MS,
  BOSS_SHELL_SPEED_SCALE,
  bossAirstrike,
  bossCannon,
  bossCdFactor,
  bossFloat,
  bossShell,
  bossStrikeLine,
  bossVars,
  createBossMeta,
  damagePylons,
  markBossMines,
  placePylons,
  spawnBossTank,
  steerBoss,
} from './common';
import type { BossBehavior } from './types';

/** Mirror Ace hull archetype (decoys share it, so they look the same) */
const MIRROR_ARCH = 23;
/** Decoy spawn spots (playable 2x2 top-left = internal - 1) */
const MIRROR_DECOY_ANCHORS: readonly [number, number][] = [[9, 2], [29, 2]];
const MIRROR_DECOY_HP = 4;
/** Main-cannon volley cadence (ms) in phase 1-2 and phase 3 */
const MIRROR_VOLLEY_MS = 1300;
const MIRROR_VOLLEY_FAST_MS = 650;
const MIRROR_LASER_WARN_MS = 1050;
const MIRROR_DECOY_LASER_WARN_MS = 1100;

/** Volley copying a player's main gun: one Normal shell per ShellSpec (offset + spread), range scaled */
export function mirrorMainVolley(engine: GameEngine, tank: TankEntity, gun: Parameters<typeof getMainGunProfile>[0], level: number): number {
  const p = getMainGunProfile(gun, level);
  const dx = DIR_DX[tank.dir];
  const dy = DIR_DY[tank.dir];
  const normalSpec = WEAPONS[WeaponType.Normal];
  const speed = Math.round(normalSpec.initSpeed * BOSS_SHELL_SPEED_SCALE);
  const maxSpeed = Math.round(normalSpec.maxSpeed * BOSS_SHELL_SPEED_SCALE);
  for (const s of p.shells) {
    engine.spawnBullet({
      weapon: WeaponType.Normal,
      dir: tank.dir,
      team: 0,
      ownerId: tank.id,
      x: tank.x + (dx + 1) * 8 + dy * s.off,
      y: tank.y + (dy + 1) * 8 + dx * s.off,
      perpSpread: s.spread,
      speed,
      maxSpeed,
      lifetimeMs: Math.max(400, Math.round(1800 * (1 + p.rangePct / 100))),
    });
  }
  return p.shells.length;
}

/** Special shot copying a player's sub-weapon at its level (mines are laid behind like the player's) */
function mirrorSpecial(engine: GameEngine, tank: TankEntity, weapon: WeaponType, level: number): void {
  const dir = tank.dir;
  switch (weapon) {
    case WeaponType.Rapid:
      for (const spread of level >= 3 ? [-3, 0, 3] : level >= 2 ? [-2, 2] : [0]) {
        bossShell(engine, tank, WeaponType.Rapid, dir, { perpSpread: spread, speed: 10000 });
      }
      break;
    case WeaponType.Armor:
      // Cap copied AP life below 6 so it never permanently shatters the player's Moon Shield relic
      bossShell(engine, tank, WeaponType.Armor, dir, { life: Math.min(5, 3 + level) });
      break;
    case WeaponType.Mine: {
      const prev = tank.powerLvl;
      tank.powerLvl = Math.min(2, level);
      tank.fireCooldownMs = 0;
      engine.tryFireWeapon(tank, WeaponType.Mine);
      tank.powerLvl = prev;
      return;
    }
    default:
      bossShell(engine, tank, weapon === WeaponType.Fire ? WeaponType.Fire : WeaponType.Explose, dir, { powerLvl: Math.min(3, level) });
  }
  engine.playSfx(weapon === WeaponType.Rapid ? 'S_Rapid' : weapon === WeaponType.Armor ? 'S_Armor' : weapon === WeaponType.Fire ? 'S_Fire' : 'S_Explose');
}

export const MIRROR_ACE: BossBehavior = {
  spec: {
    id: 'mirror_ace',
    acts: [3],
    name: { en: 'MIRROR ACE', zh: '镜像王牌' },
    subtitle: { en: 'Act III Adaptive Duelist', zh: '终局战区 · 自适应决斗者' },
    tip: {
      en: 'It copies your guns, splits into decoys, and fires wall-piercing prism lasers with its decoys — clear decoys and sidestep beams.',
      zh: '它会复制你的武器、分出诱饵，并与分身同步发射穿墙棱镜激光——优先清理分身并横向躲避光束。',
    },
    baseHp: 150,
    accentColor: '#e879f9',
  },
  arena: { anchors: [CENTER_ANCHOR, ...ESCORT_ANCHORS, ...MIRROR_DECOY_ANCHORS] },
  rewardRelic: 'sig_mirror_lens',
  spawn({ engine, run }, hpMult) {
    const main = spawnBossTank(engine, MIRROR_ARCH, 20, 3, Math.round(this.spec.baseHp * hpMult), WeaponType.Rapid);
    main.auxItem = AuxItem.None;
    createBossMeta(run, main, this.spec.id, { skillCdMs: 2600, vars: { volleyMs: 1200, copyWeapon: WeaponType.Rapid, copyPlayer: 1 } });
  },
  control({ engine, run }, bm, tank) {
    const v = bossVars(bm);
    const hpRatio = tank.armor / Math.max(1, bm.maxHp);
    const late = run.protocol >= 10 ? 0.1 : 0;
    if (hpRatio <= 0.7 + late && bm.phase < 2) {
      // Phase 2: two low-HP decoys in the same hull join the fight, and a 2-layer shield activates
      bm.phase = 2;
      bm.shield = { layers: 2, max: 2, regenMs: 0 };
      bossFloat(engine, tank, 'PHASE 2: DECOYS!', '二阶段：镜像分身!');
      for (const [px, py] of MIRROR_DECOY_ANCHORS) {
        const decoy = createEnemyTank(MIRROR_ARCH, (px + 1) * 16, (py + 1) * 16, DIFFICULTIES[engine.difficulty], engine.rng);
        decoy.armor = decoy.maxArmor = MIRROR_DECOY_HP;
        decoy.isRed = tank.isRed;
        decoy.specialAmmo = 0;
        decoy.auxItem = AuxItem.None;
        decoy.spawnAnimMs = 400;
        engine.tanks.push(decoy);
      }
      engine.playSfx('SignIn');
    }
    if (hpRatio <= 0.35 + late && bm.phase < 3) {
      bm.phase = 3;
      bm.enraged = true;
      bossFloat(engine, tank, 'PHASE 3: OVERDRIVE!', '三阶段：超频连射!');
    }

    const target = getNearestPlayer(engine, tank.x, tank.y);
    const telegraphing = run.lasers.some((l) => l.ownerId === tank.id);
    const aligned = !!target && (Math.abs(target.x - tank.x) <= 12 || Math.abs(target.y - tank.y) <= 12);
    // Duelist footwork: hold still while telegraphing a prism laser or lined up for a volley
    steerBoss(engine, bm, tank, target, telegraphing || (aligned && v.volleyMs <= 120), 70);
    if (!target) return;
    const build = getPlayerBuild(run, target.playerNum === 2 ? 2 : 1);
    v.copyWeapon = build.subWeapon;
    v.copyPlayer = target.playerNum;

    // Main cannon: copies the target's gun pattern (shell count / spread / range)
    v.volleyMs -= 40;
    if (v.volleyMs <= 0 && aligned && !telegraphing) {
      tank.dir = dirToward(tank.x, tank.y, target.x, target.y);
      mirrorMainVolley(engine, tank, build.mainGun, build.mainLevel);
      v.volleyMs = Math.round((bm.phase >= 3 ? MIRROR_VOLLEY_FAST_MS : MIRROR_VOLLEY_MS) * (run.protocol >= 9 ? 0.8 : 1));
    }

    // Special: alternates copied sub-weapon with wall-piercing Prism Laser (prioritized when target hides behind walls)
    bm.skillCdMs -= 40;
    if (bm.skillCdMs <= 0 && !telegraphing) {
      const fireDir = dirToward(tank.x, tank.y, target.x, target.y);
      tank.dir = fireDir;
      const blocked = hasWallBetween(engine, tank.x + 16, tank.y + 16, target.x + 16, target.y + 16);
      if (bm.skillIndex % 2 === 1 || blocked) {
        const dirs = bm.phase >= 3 ? [fireDir, (fireDir + 1) & 3] : [fireDir];
        for (const d of dirs) {
          queueLaser(run, {
            ownerId: tank.id,
            team: 0,
            x: tank.x + 16,
            y: tank.y + 16,
            dir: d,
            timerMs: MIRROR_LASER_WARN_MS,
            damage: 2,
            pierceWalls: true,
            color: '#e879f9',
          });
        }
        // Living decoys fire synchronized weaker wall-piercing lasers
        for (const decoy of engine.tanks) {
          if (
            decoy.isPlayer ||
            decoy.dead ||
            decoy.spawnAnimMs > 0 ||
            decoy.id === tank.id ||
            decoy.archetypeId !== MIRROR_ARCH ||
            run.bosses.some((b) => b.tankId === decoy.id) ||
            run.lasers.some((l) => l.ownerId === decoy.id)
          ) {
            continue;
          }
          const dDir = dirToward(decoy.x, decoy.y, target.x, target.y);
          decoy.dir = dDir;
          queueLaser(run, {
            ownerId: decoy.id,
            team: 0,
            x: decoy.x + 16,
            y: decoy.y + 16,
            dir: dDir,
            timerMs: MIRROR_DECOY_LASER_WARN_MS,
            damage: 1,
            pierceWalls: true,
            color: '#f0abfc',
          });
        }
      } else {
        mirrorSpecial(engine, tank, subCarrierWeapon(build.subWeapon), build.subLevel);
      }
      bm.skillIndex++;
      bm.skillCdMs = Math.round((bm.phase >= 3 ? 2000 : 3000) * bossCdFactor(run, bm));
    }
  },
  renderOverlay(ctx, { engine }, bm, ox, oy) {
    // Small tag naming the copied player so the mimicry reads at a glance
    const tank = engine.tanks.find((t) => t.id === bm.tankId && !t.dead);
    if (!tank || !bm.vars) return;
    // Mines copied from the player stealth-fade like vanilla enemy mines: keep them marked
    markBossMines(ctx, engine, bm.tankId, ox, oy);
    label(ctx, `≡P${bm.vars.copyPlayer}`, tank.x + 16 + ox, tank.y - 22 + oy, '#f5d0fe', { size: 9, align: 'center', weight: 900 });
  },
};

// ---------------------------------------------------------------- Orbital Arbiter

/** Internal tile coords of the 2 Phase-2 Orbital Relay Beacons */
const ARBITER_RELAYS: readonly (readonly [number, number])[] = [[10, 9], [31, 9]];
const ARBITER_RELAY_HP = 7;
const ARBITER_RELAY_CD_MS = 5500;
const ARBITER_LASER_WARN_MS = 1200;

export const ORBITAL_ARBITER: BossBehavior = {
  spec: {
    id: 'orbital_arbiter',
    acts: [3],
    name: { en: 'ORBITAL ARBITER', zh: '天穹裁决者' },
    subtitle: { en: 'Act III Orbital Siege Array', zh: '终局战区 · 轨道裁决阵列' },
    tip: {
      en: 'Dodge its perpendicular rail locks; destroy the 2 Phase-2 Relay Beacons to halt their extra orbital strikes.',
      zh: '躲开垂直交叉的磁轨预警线；二阶段摧毁 2 座轨道中继塔可中止额外空袭。',
    },
    baseHp: 145,
    accentColor: '#a78bfa',
  },
  arena: {
    anchors: [CENTER_ANCHOR, ...ESCORT_ANCHORS, ...ARBITER_RELAYS.map(([tx, ty]) => [tx - 1, ty - 1] as const)],
    reserveRects: ARBITER_RELAYS.map(([tx, ty]) => [tx - 2, ty - 2, 4, 4] as const),
  },
  rewardRelic: 'sig_orbital_beacon',
  spawn({ engine, run }, hpMult) {
    const main = spawnBossTank(engine, 19, 20, 3, Math.round(this.spec.baseHp * hpMult), WeaponType.Armor);
    main.auxItem = AuxItem.None;
    createBossMeta(run, main, this.spec.id, {
      skillCdMs: 2600,
      vars: { relayCdMs: ARBITER_RELAY_CD_MS },
    });
  },
  tick({ engine, run }, bm, dt) {
    if (engine.state !== 'playing' || !bm.generators) return;
    const alive = damagePylons(engine, bm, { en: 'RELAY DOWN!', zh: '中继塔摧毁!' });
    if (alive <= 0 || engine.holdEnemyMs > 0) return;
    const tank = engine.tanks.find((t) => t.id === bm.tankId && !t.dead);
    if (!tank) return;
    const v = bossVars(bm);
    v.relayCdMs -= dt;
    if (v.relayCdMs <= 0) {
      v.relayCdMs = Math.round(ARBITER_RELAY_CD_MS * (alive >= 2 ? 0.85 : 1));
      const target = getNearestPlayer(engine, tank.x, tank.y);
      if (target) {
        bossAirstrike(run, tank, target.x + 16, target.y + 16, 38, BOSS_AIRSTRIKE_WARN_MS, 2);
        engine.playSfx('S_Explose');
      }
    }
  },
  control({ engine, run }, bm, tank) {
    const hpRatio = tank.armor / Math.max(1, bm.maxHp);
    const late = run.protocol >= 10 ? 0.1 : 0;
    if (hpRatio <= 0.7 + late && bm.phase < 2) {
      bm.phase = 2;
      bm.generators = placePylons(engine, ARBITER_RELAYS, ARBITER_RELAY_HP);
      bm.shield = { layers: 2, max: 2, regenMs: 0 };
      bossFloat(engine, tank, 'PHASE 2: RELAY ARRAY!', '二阶段：轨道中继!');
      engine.playSfx('SignIn');
    }
    if (hpRatio <= 0.35 + late && bm.phase < 3) {
      bm.phase = 3;
      bm.enraged = true;
      bossFloat(engine, tank, 'PHASE 3: JUDGMENT!', '三阶段：天穹裁决!');
    }

    const target = getNearestPlayer(engine, tank.x, tank.y);
    const telegraphing = run.lasers.some((l) => l.ownerId === tank.id);
    steerBoss(engine, bm, tank, target, telegraphing, 55);
    if (!telegraphing) bossCannon(engine, tank, 12);

    bm.skillCdMs -= 40;
    if (bm.skillCdMs <= 0 && target && !telegraphing) {
      const fireDir = dirToward(tank.x, tank.y, target.x, target.y);
      const cycle = bm.skillIndex % 3;
      bm.skillIndex++;
      if (cycle === 0) {
        // Cardinal Rail Cross: 2 perpendicular laser locks (Phase 3: all 4 cardinal directions!)
        const dirs = bm.phase >= 3 ? [0, 1, 2, 3] : [fireDir, (fireDir + 1) & 3];
        tank.dir = fireDir;
        for (const d of dirs) {
          queueLaser(run, {
            ownerId: tank.id,
            team: 0,
            x: tank.x + 16,
            y: tank.y + 16,
            dir: d,
            timerMs: ARBITER_LASER_WARN_MS,
            damage: 2,
            pierceWalls: true,
            color: '#a78bfa',
          });
        }
      } else if (cycle === 1) {
        // Orbital Strike Line across the target (dodge sideways)
        bossStrikeLine(engine, run, tank, target, bm.phase >= 3 ? 4 : 3, 40, BOSS_AIRSTRIKE_WARN_MS, 2);
        engine.playSfx('S_Explose');
      } else {
        // Purge Volley: 5-shell Rapid fan
        for (const spread of [-4, -2, 0, 2, 4]) bossShell(engine, tank, WeaponType.Rapid, fireDir, { perpSpread: spread, speed: 9500 });
        engine.playSfx('S_Rapid');
      }
      bm.skillCdMs = Math.round(3000 * bossCdFactor(run, bm));
    }
  },
  renderOverlay(ctx, _ctxB, bm, ox, oy, tick) {
    if (!bm.generators) return;
    for (const g of bm.generators) {
      if (!g.alive) continue;
      chunkyRing(ctx, g.tx * TILE_SIZE + 8 + ox, g.ty * TILE_SIZE + 8 + oy, 13, '#c4b5fd', {
        segments: 6,
        duty: 0.55,
        phase: (tick >> 2) / 6,
      });
    }
  },
};
