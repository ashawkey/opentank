import {
  AuxItem,
  DIR_DX,
  DIR_DY,
  TILE_SIZE,
} from '../../../../data/constants';
import type { GameEngine } from '../../../../engine/gameEngine';
import type { Lang } from '../../../../i18n';
import { resolveLocalizedText } from '../../../modHost';
import { BOSS_SPECS, ELITE_AFFIXES } from '../content/affixes';
import { getPlayerBuild, hasRelic } from '../state';
import type { RunState } from '../types';

const OX = -TILE_SIZE;
const OY = -TILE_SIZE;

/**
 * Renders Roguelike in-world combat telegraphing & visual feedback on top of the playfield:
 * - Magnetic Scrap Gold coins
 * - Player Energy Shield aura, Overdrive fiery ring, Sniper crosshair & stacked Moon Shield glow
 * - Flag Radial Angular HP Arc (hidden completely when Flag is invulnerable / no-flag node!)
 * - Elite affix rings, Commander links, HP bars & short tags
 * - Pending Volatile / Airstrike / Fire-Cross telegraph red circles
 * - Boss sniper laser telegraphs, Twin link, and Act 3 Shield Generators
 */
export function renderRoguelikePlayfield(
  engine: GameEngine,
  ctx: CanvasRenderingContext2D,
  run: RunState,
  lang: Lang
): void {
  if (!run.active || run.phase !== 'in_battle') return;

  ctx.save();

  // 1. Scrap Gold Coins
  for (const c of run.coins) {
    const sx = c.x + OX;
    const sy = c.y + OY;
    const pulse = 1 + Math.sin(c.ageMs * 0.012) * 0.15;
    const r = (c.value >= 50 ? 6 : c.value >= 25 ? 5 : 4) * pulse;
    ctx.fillStyle = c.value >= 50 ? '#fbbf24' : '#fde047';
    ctx.strokeStyle = '#78350f';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // 2. Pending Blast Telegraph Circles (Volatile Elites / Boss Airstrikes / Orbital Strikes)
  for (const bl of run.blasts) {
    const sx = bl.x + OX;
    const sy = bl.y + OY;
    const progress = 1 - Math.max(0, bl.timerMs / bl.maxTimerMs);
    const isFriendly = bl.team > 0;
    const baseColor = isFriendly ? '56, 189, 248' : '244, 63, 94';

    ctx.fillStyle = `rgba(${baseColor}, ${0.14 + progress * 0.22})`;
    ctx.beginPath();
    ctx.arc(sx, sy, bl.radiusPx, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = `rgba(${baseColor}, 0.9)`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(sx, sy, bl.radiusPx, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(sx, sy, Math.max(4, bl.radiusPx * progress), 0, Math.PI * 2);
    ctx.stroke();

    if (bl.kind === 'fire_cross') {
      ctx.strokeStyle = 'rgba(251, 146, 60, 0.85)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(sx - 64, sy);
      ctx.lineTo(sx + 64, sy);
      ctx.moveTo(sx, sy - 64);
      ctx.lineTo(sx, sy + 64);
      ctx.stroke();
    }
  }

  // 3. Boss Sniper Laser Telegraphs
  for (const ls of run.lasers) {
    const sx = ls.x + OX;
    const sy = ls.y + OY;
    const ex = sx + DIR_DX[ls.dir] * 640;
    const ey = sy + DIR_DY[ls.dir] * 640;
    const urgent = ls.timerMs < 350;
    ctx.strokeStyle = urgent ? 'rgba(255, 255, 255, 0.95)' : 'rgba(244, 63, 94, 0.82)';
    ctx.lineWidth = urgent ? 3.5 : 2;
    ctx.setLineDash(urgent ? [] : [8, 5]);
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 4. Player Energy Shield Aura, Overdrive Ring, Sniper Crosshair & Stacked Aux indicator
  for (const pt of engine.tanks) {
    if (!pt.isPlayer || pt.dead || pt.spawnAnimMs > 0) continue;
    const b = getPlayerBuild(run, pt.playerNum as 1 | 2);
    const cx = pt.x + 16 + OX;
    const cy = pt.y + 16 + OY;

    if (b.shield > 0) {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, 20, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (b.overdrivePct >= 100) {
      ctx.strokeStyle = 'rgba(251, 146, 60, 0.88)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.arc(cx, cy, 23 + Math.sin(engine.tickCount * 0.3) * 1.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (hasRelic(b, 'static_sniper') && b.stillTimerMs >= 600) {
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.9)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx - 22, cy); ctx.lineTo(cx - 15, cy);
      ctx.moveTo(cx + 15, cy); ctx.lineTo(cx + 22, cy);
      ctx.moveTo(cx, cy - 22); ctx.lineTo(cx, cy - 15);
      ctx.moveTo(cx, cy + 15); ctx.lineTo(cx, cy + 22);
      ctx.stroke();
    }

    if (b.auxCores.includes(AuxItem.ShieldOfMoon) && pt.auxItem !== AuxItem.ShieldOfMoon) {
      const fx = cx + DIR_DX[pt.dir] * 17;
      const fy = cy + DIR_DY[pt.dir] * 17;
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.85)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      if (pt.dir === 0 || pt.dir === 2) {
        ctx.moveTo(fx - 16, fy);
        ctx.lineTo(fx + 16, fy);
      } else {
        ctx.moveTo(fx, fy - 16);
        ctx.lineTo(fx, fy + 16);
      }
      ctx.stroke();
    }
  }

  // 5. Base Flag Radial Angular HP Gauge (Hidden completely on special no-flag / permanently invulnerable stages!)
  const flagIsPermanentlyInvuln = run.battleNoFlag || engine.flag.invulnMs > 999999;
  if (!flagIsPermanentlyInvuln && engine.flag.alive) {
    const fcx = engine.flag.x + 16 + OX;
    const fcy = engine.flag.y + 16 + OY;

    // Optional Repair Aura range circle
    if (run.flagModules.includes('flag_repair_aura')) {
      ctx.strokeStyle = 'rgba(74, 222, 128, 0.22)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.arc(fcx, fcy, 88, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Radial Angular HP Arc encircling the Flag (270-degree tactical arc opening downward, or full 360° clockwise from top!)
    const arcRadius = 21;
    const startAngle = -Math.PI / 2;
    const pct = Math.max(0, Math.min(1, run.flagHp / Math.max(1, run.flagMaxHp)));
    const endAngle = startAngle + Math.PI * 2 * pct;

    // Dark backing track
    ctx.strokeStyle = 'rgba(8, 12, 20, 0.78)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(fcx, fcy, arcRadius, 0, Math.PI * 2);
    ctx.stroke();

    // Active HP angular arc
    if (pct > 0) {
      ctx.strokeStyle = pct > 0.55 ? '#fde047' : pct > 0.28 ? '#fb923c' : '#ef4444';
      ctx.lineWidth = 3.2;
      ctx.lineCap = 'round';
      ctx.shadowColor = pct > 0.55 ? 'rgba(250, 204, 21, 0.65)' : 'rgba(239, 68, 68, 0.7)';
      ctx.shadowBlur = 5;
      ctx.beginPath();
      ctx.arc(fcx, fcy, arcRadius, startAngle, endAngle);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.lineCap = 'butt';
    }

    // Temporary invulnerability outer cyan shimmer arc
    if (engine.flag.invulnMs > 0) {
      const invAlpha = 0.45 + 0.35 * Math.sin(engine.tickCount * 0.25);
      ctx.strokeStyle = `rgba(125, 211, 252, ${invAlpha})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(fcx, fcy, arcRadius + 4, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Optional Auto-Turret golden crosshair ticks
    if (run.flagModules.includes('flag_turret')) {
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.8)';
      ctx.lineWidth = 1.5;
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2 + engine.tickCount * 0.03;
        ctx.beginPath();
        ctx.moveTo(fcx + Math.cos(a) * 16, fcy + Math.sin(a) * 16);
        ctx.lineTo(fcx + Math.cos(a) * 20, fcy + Math.sin(a) * 20);
        ctx.stroke();
      }
    }

    // Crisp compact HP numeral pill cleanly perched above the radial arc
    const hpText = `${run.flagHp}/${run.flagMaxHp}`;
    ctx.font = '800 10px "Cascadia Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tw = Math.ceil(ctx.measureText(hpText).width) + 10;
    const th = 14;
    const px = fcx - tw / 2;
    const py = fcy - arcRadius - 10;
    ctx.beginPath();
    ctx.roundRect(px, py - th / 2, tw, th, 5);
    ctx.fillStyle = 'rgba(10, 14, 24, 0.9)';
    ctx.fill();
    ctx.strokeStyle = pct > 0.3 ? 'rgba(250, 204, 21, 0.72)' : 'rgba(239, 68, 68, 0.85)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = pct > 0.3 ? '#fef08a' : '#fca5a5';
    ctx.fillText(hpText, fcx, py + 0.5);
  }

  // 6. Elite Affix Rings, Commander Links, HP Bars & Tags
  for (const em of run.elites) {
    const tank = engine.tanks.find((t) => t.id === em.tankId && !t.dead);
    if (!tank || tank.spawnAnimMs > 0) continue;
    const sx = tank.x + OX;
    const sy = tank.y + OY;
    const primary = ELITE_AFFIXES[em.affixes[0]];

    ctx.strokeStyle = primary.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(sx + 16, sy + 16, 19 + Math.sin(engine.tickCount * 0.2) * 1.5, 0, Math.PI * 2);
    ctx.stroke();

    if (em.affixes.includes('commander')) {
      ctx.strokeStyle = 'rgba(74, 222, 128, 0.45)';
      ctx.lineWidth = 1.5;
      for (const ally of engine.tanks) {
        if (ally.isPlayer || ally.dead || ally.id === tank.id) continue;
        if (Math.hypot(ally.x - tank.x, ally.y - tank.y) <= 96) {
          ctx.beginPath();
          ctx.moveTo(sx + 16, sy + 16);
          ctx.lineTo(ally.x + 16 + OX, ally.y + 16 + OY);
          ctx.stroke();
        }
      }
    }

    ctx.fillStyle = 'rgba(0, 0, 0, 0.8)';
    ctx.fillRect(sx - 2, sy - 9, 36, 5);
    const hpPct = Math.max(0, Math.min(1, tank.armor / Math.max(1, em.maxHp)));
    ctx.fillStyle = primary.color;
    ctx.fillRect(sx - 1, sy - 8, Math.round(34 * hpPct), 3);

    ctx.font = 'bold 9px "Microsoft YaHei", monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#000';
    const label = em.affixes.map((a) => resolveLocalizedText(ELITE_AFFIXES[a].shortTag, lang)).join('+');
    ctx.fillText(label, sx + 17, sy - 11);
    ctx.fillStyle = primary.color;
    ctx.fillText(label, sx + 16, sy - 12);
  }

  // 7. Boss Aura, Twin Link & Act 3 Generators (Boss HP Bar now renders cleanly in HUD layer)
  if (run.bosses.length > 0) {
    if (run.bosses.length === 2) {
      const t0 = engine.tanks.find((t) => t.id === run.bosses[0].tankId && !t.dead);
      const t1 = engine.tanks.find((t) => t.id === run.bosses[1].tankId && !t.dead);
      if (t0 && t1) {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(t0.x + 16 + OX, t0.y + 16 + OY);
        ctx.lineTo(t1.x + 16 + OX, t1.y + 16 + OY);
        ctx.stroke();
      }
    }

    const bossSpec = BOSS_SPECS[run.bosses[0].bossId];
    for (const bm of run.bosses) {
      const tank = engine.tanks.find((t) => t.id === bm.tankId && !t.dead);
      if (tank) {
        const cx = tank.x + 16 + OX;
        const cy = tank.y + 16 + OY;
        ctx.strokeStyle = bm.enraged ? '#f43f5e' : bossSpec.accentColor;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, cy, 24 + Math.sin(engine.tickCount * 0.25) * 2, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (bm.generators) {
        for (const g of bm.generators) {
          if (!g.alive) continue;
          const gx = g.tx * TILE_SIZE + 8 + OX;
          const gy = g.ty * TILE_SIZE + 8 + OY;
          ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(gx, gy, 13, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          if (tank) {
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(gx, gy);
            ctx.lineTo(tank.x + 16 + OX, tank.y + 16 + OY);
            ctx.stroke();
          }
        }
      }
    }
  }

  ctx.restore();
}
