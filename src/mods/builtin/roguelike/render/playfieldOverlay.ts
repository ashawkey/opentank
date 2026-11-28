import { AuxItem, DIR_DX, DIR_DY, TILE_SIZE } from '../../../../data/constants';
import type { GameEngine } from '../../../../engine/gameEngine';
import type { Lang } from '../../../../i18n';
import { resolveLocalizedText } from '../../../modHost';
import { ELITE_AFFIXES } from '../content/affixes';
import { getBossBehavior } from '../content/bosses';
import { getActiveVault } from '../content/vaults';
import { VETERAN_TRAITS } from '../content/veterans';
import { WeaponType } from '../../../../data/constants';
import { computeEffectiveBuildStats } from '../core/statPipeline';
import { anyPlayerHasRelic, getPlayerBuild, hasRelic } from '../state';
import { CHARGE_MAX_MS, CHARGE_TAP_MS, HEAT_MAX, WARDEN_GUARD_PX, getWardenOrigin } from '../systems/playerPassives';
import type { RunState } from '../types';
import {
  COIN_PALETTE,
  COIN_ROWS,
  GOLD,
  SHIELD_PIP_EMPTY,
  SHIELD_PIP_ROWS,
  box,
  ditherDisc,
  gauge,
  label,
  line,
  pattern,
  rect,
  ring,
} from './pixelDraw';

const OX = -TILE_SIZE;
const OY = -TILE_SIZE;

/** Render-only: full length of each player's current reload (fireCooldownMs peaks right after a shot) */
const reloadPeak = new WeakMap<object, number>();

/** Sekiro-style danger glyph: a red diamond "危" mark that flashes faster as the attack lands */
function dangerMark(ctx: CanvasRenderingContext2D, x: number, y: number, urgent: boolean, blink: boolean): void {
  const c = urgent && blink ? '#ffffff' : '#ff2020';
  // 15px diamond with a dark rim and a "!" cut-out
  for (let i = 0; i <= 7; i++) {
    rect(ctx, x - i, y - 7 + i, 1 + i * 2, 1, '#3a0000');
    rect(ctx, x - i, y + 7 - i, 1 + i * 2, 1, '#3a0000');
  }
  for (let i = 0; i <= 6; i++) {
    rect(ctx, x - i, y - 6 + i, 1 + i * 2, 1, c);
    rect(ctx, x - i, y + 6 - i, 1 + i * 2, 1, c);
  }
  rect(ctx, x - 1, y - 4, 3, 5, '#3a0000');
  rect(ctx, x - 1, y + 2, 3, 2, '#3a0000');
}

/** 5x5 corner bracket used for target locks (top-left orientation; mirrored for others) */
function brackets(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string, len = 5): void {
  for (const [bx, by, sx, sy] of [
    [x, y, 1, 1],
    [x + w - 1, y, -1, 1],
    [x, y + h - 1, 1, -1],
    [x + w - 1, y + h - 1, -1, -1],
  ] as const) {
    rect(ctx, sx > 0 ? bx : bx - len + 1, by, len, 1, color);
    rect(ctx, bx, sy > 0 ? by : by - len + 1, 1, len, color);
  }
}

/** Shield layers as concentric rotating blue rings around a tank (one ring per layer, read by counting) */
function shieldRings(ctx: CanvasRenderingContext2D, cx: number, cy: number, layers: number, tick: number): void {
  for (let i = 0; i < layers; i++) {
    const r = 18 + i * 3;
    const phase = (i & 1 ? -1 : 1) * (tick >> 1) + i * 4;
    ring(ctx, cx, cy, r + 1, 'rgba(11,42,74,0.85)', { dash: 10, gap: 4, phase });
    ring(ctx, cx, cy, r, i & 1 ? '#38bdf8' : '#7dd3fc', { dash: 10, gap: 4, phase });
  }
}

/**
 * In-world Iron Protocol feedback, drawn as integer pixel art so it sits naturally on Tank.exe sprites:
 * scrap coins, telegraphed blasts & lasers, player shield bubble, elite tags/HP, boss lock-on, base HP pips.
 */
export function renderRoguelikePlayfield(
  engine: GameEngine,
  ctx: CanvasRenderingContext2D,
  run: RunState,
  lang: Lang
): void {
  if (!run.active || run.phase !== 'in_battle') return;
  const tick = engine.tickCount;
  const blink = ((tick >> 2) & 1) === 1;

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // 1. Scrap coins: 8x8 sprite with a 1px bob; blink before despawning
  for (const c of run.coins) {
    const remaining = c.lifeMs - c.ageMs;
    if (remaining < 3000 && ((tick >> 1) & 1) === 1) continue;
    const bob = ((tick + c.id * 7) >> 3) & 1;
    pattern(ctx, COIN_ROWS, COIN_PALETTE, c.x + OX - 4, c.y + OY - 4 - bob);
    if (c.value >= 30) pattern(ctx, COIN_ROWS, COIN_PALETTE, c.x + OX - 1, c.y + OY - 7 - bob);
  }

  // 2. Telegraphed blasts: dithered danger disc + shrinking marching ring + center cross
  for (const bl of run.blasts) {
    const sx = bl.x + OX;
    const sy = bl.y + OY;
    const progress = 1 - Math.max(0, bl.timerMs / bl.maxTimerMs);
    const friendly = bl.team > 0;
    const hot = friendly ? (bl.kind === 'bombard' ? '#fbbf24' : '#7dd3fc') : '#ff4040';
    const dark = friendly ? (bl.kind === 'bombard' ? 'rgba(120,80,0,0.45)' : 'rgba(14,116,144,0.55)') : 'rgba(160,0,0,0.5)';
    ditherDisc(ctx, sx, sy, bl.radiusPx, dark, tick >> 2);
    ring(ctx, sx, sy, bl.radiusPx, hot, { dash: 3, gap: 2, phase: tick >> 1 });
    ring(ctx, sx, sy, Math.max(3, Math.round(bl.radiusPx * (1 - progress))), progress > 0.7 && blink ? '#ffffff' : hot);
    rect(ctx, sx - 3, sy, 7, 1, hot);
    rect(ctx, sx, sy - 3, 1, 7, hot);
  }

  // 2b. Unblockable enemy attacks (mortar impact zones, arc discharge range, phase blink destinations):
  //     red warning zones with a flashing danger mark, like Sekiro's red-glow perilous attacks
  for (const d of run.dangers ?? []) {
    const sx = d.x + OX;
    const sy = d.y + OY;
    const progress = 1 - Math.max(0, d.timerMs / d.maxTimerMs);
    const urgent = d.timerMs < 300;
    const fast = ((tick >> 1) & 1) === 1;
    if (d.kind === 'mortar') {
      ditherDisc(ctx, sx, sy, d.radiusPx, 'rgba(200,0,0,0.5)', tick >> 2);
      ring(ctx, sx, sy, d.radiusPx, urgent && fast ? '#ffffff' : '#ff3030', { dash: 3, gap: 2, phase: tick >> 1 });
      ring(ctx, sx, sy, Math.max(3, Math.round(d.radiusPx * (1 - progress))), '#ffb0b0');
      // Incoming shell shadow shrinking onto the target
      rect(ctx, sx - 1, sy - Math.round(30 * (1 - progress)) - 1, 3, 3, '#ffe0e0');
      dangerMark(ctx, sx, sy, urgent, fast);
    } else if (d.kind === 'arc') {
      ring(ctx, sx, sy, d.radiusPx, urgent && fast ? '#ffffff' : '#ff3030', { dash: 4, gap: 3, phase: -(tick >> 1) });
      ring(ctx, sx, sy, Math.max(4, Math.round(d.radiusPx * progress)), 'rgba(255,80,80,0.8)');
      dangerMark(ctx, sx + 24, sy - 8, urgent, fast);
    } else if (d.kind === 'phase') {
      brackets(ctx, sx - 18, sy - 18, 36, 36, urgent && fast ? '#ffffff' : '#ff3030', 6);
      dangerMark(ctx, sx, sy, urgent, fast);
    }
  }
  // Heavy enemy shells (survive one interception) and unblockable bolts glow red
  for (const bl of engine.bullets) {
    if (bl.dead || bl.team !== 0 || (!bl.guard && !bl.noIntercept)) continue;
    const bx = Math.round(bl.x + 8 + OX);
    const by = Math.round(bl.y + 8 + OY);
    ring(ctx, bx, by, 6, blink ? '#ffffff' : '#ff3030');
    ring(ctx, bx, by, 7, 'rgba(120,0,0,0.7)');
  }

  // Arc lightning FX (player = cyan, enemy = red)
  for (const fx of run.arcFx ?? []) {
    const col = fx.team > 0 ? '#a5f3fc' : '#fca5a5';
    for (let i = 0; i + 3 < fx.pts.length; i += 2) {
      const ax = fx.pts[i] + OX;
      const ay = fx.pts[i + 1] + OY;
      const bx = fx.pts[i + 2] + OX;
      const by = fx.pts[i + 3] + OY;
      const mx = Math.round((ax + bx) / 2 + (((tick + i) & 3) - 1.5) * 4);
      const my = Math.round((ay + by) / 2 - (((tick + i) & 3) - 1.5) * 4);
      line(ctx, ax, ay, mx, my, col, { size: 2 });
      line(ctx, mx, my, bx, by, col, { size: 2 });
      line(ctx, ax, ay, mx, my, '#ffffff');
      line(ctx, mx, my, bx, by, '#ffffff');
    }
  }

  // 3. Sniper lasers (boss railgun & veteran snipers): dashed red guide, solid red + white core just before firing
  for (const ls of run.lasers) {
    const sx = ls.x + OX;
    const sy = ls.y + OY;
    const ex = sx + DIR_DX[ls.dir] * 640;
    const ey = sy + DIR_DY[ls.dir] * 640;
    const urgent = ls.timerMs < 350;
    if (urgent) {
      line(ctx, sx, sy, ex, ey, '#ff4040', { size: 3 });
      line(ctx, sx, sy, ex, ey, blink ? '#ffffff' : '#ffd0d0', { size: 1 });
    } else {
      line(ctx, sx, sy, ex, ey, '#ff4040', { dash: 6, gap: 4, phase: -(tick >> 1) });
    }
    dangerMark(ctx, sx + 24, sy - 8, urgent, ((tick >> 1) & 1) === 1);
  }

  // 4. Players: shield bubble (native Tank_T style arcs), sniper lock, Moon-shield front plate
  for (const pt of engine.tanks) {
    if (!pt.isPlayer || pt.dead || pt.spawnAnimMs > 0) continue;
    const b = getPlayerBuild(run, pt.playerNum as 1 | 2);
    const cx = pt.x + 16 + OX;
    const cy = pt.y + 16 + OY;

    // Magazine under the hull: one pip per round; a yellow bar while the magazine reloads.
    // Tempest shows barrel heat instead; Falcon shows its charge.
    const cd = pt.fireCooldownMs;
    const peak = reloadPeak.get(pt) ?? 0;
    const gy = cy + 18 > 478 ? cy - 20 : cy + 18;
    if (b.chassisId === 'tempest') {
      const heat = (b.heat ?? 0) / HEAT_MAX;
      const locked = (b.overheatMs ?? 0) > 0;
      gauge(ctx, cx - 12, gy, 24, 2, locked ? 1 : heat, locked ? (blink ? '#ffffff' : '#ef4444') : heat > 0.7 ? '#f97316' : '#facc15', { frame: false, back: 'rgba(0,0,0,0.6)' });
    } else if (b.magReloading && cd > 0) {
      if (cd > peak) reloadPeak.set(pt, cd);
      const full = Math.max(cd, peak);
      gauge(ctx, cx - 12, gy, 24, 2, 1 - cd / full, '#fde047', { frame: false, back: 'rgba(0,0,0,0.6)' });
    } else {
      if (peak) reloadPeak.delete(pt);
      const size = computeEffectiveBuildStats(run, b, undefined, undefined, WeaponType.Normal).magSize;
      const ammo = Math.min(size, b.magAmmo ?? size);
      if (size > 1) {
        const step = size > 12 ? 1 : 2;
        const w = size * step - (step > 1 ? 1 : 0);
        const x0 = Math.round(cx - w / 2);
        rect(ctx, x0 - 1, gy - 1, w + 2, 4, 'rgba(0,0,0,0.6)');
        const frenzy = (b.frenzyMs ?? 0) > 0;
        for (let i = 0; i < size; i++) rect(ctx, x0 + i * step, gy, step > 1 ? 1 : 1, 2, i < ammo ? (frenzy ? '#f87171' : '#fde047') : '#3f3f46');
      }
    }
    if (b.chassisId === 'falcon' && (b.chargeMs ?? 0) > 0) {
      const f = Math.min(1, (b.chargeMs ?? 0) / CHARGE_MAX_MS);
      const full = (b.chargeMs ?? 0) >= CHARGE_MAX_MS;
      gauge(ctx, cx - 12, gy - 4, 24, 2, f, full ? (blink ? '#ffffff' : '#e2e8f0') : (b.chargeMs ?? 0) >= CHARGE_TAP_MS ? '#94a3b8' : '#475569', { frame: false, back: 'rgba(0,0,0,0.6)' });
      if (full) line(ctx, cx, cy, cx + DIR_DX[pt.dir] * 200, cy + DIR_DY[pt.dir] * 200, 'rgba(226,232,240,0.55)', { dash: 2, gap: 3, phase: -(tick >> 1) });
    }
    if (b.submerged) ring(ctx, cx, cy, 15, blink ? '#5eead4' : '#0d9488', { dash: 2, gap: 2, phase: tick });
    // Vanguard momentum pips
    if (b.chassisId === 'vanguard' && (b.momentum ?? 0) > 0 && (b.frenzyMs ?? 0) <= 0) {
      for (let i = 0; i < (b.momentum ?? 0); i++) rect(ctx, cx - 11 + i * 4, cy - 21, 3, 2, '#facc15');
    }
    // Bastion buffered damage counter
    const buffered = (b.pendingDamage ?? []).reduce((n, p) => n + Math.max(0, p.amount), 0);
    if (buffered > 0) label(ctx, `-${buffered}`, cx + 14, cy - 24, blink ? '#ffffff' : '#f87171', { size: 9, weight: 900 });
    // Warden fortress guard radius
    if (b.chassisId === 'warden') {
      const o = getWardenOrigin(engine, run, b);
      if (o) ring(ctx, o.x + OX, o.y + OY, WARDEN_GUARD_PX, 'rgba(96,165,250,0.35)', { dash: 2, gap: 6, phase: tick >> 2 });
    }

    // Timed mine-slow countdown bar (cyan/amber bar below reload bar while slowed)
    if (pt.slowed && (b.mineSlowMs ?? 0) > 0) {
      const maxMs = Math.max(b.mineSlowMaxMs ?? 10000, b.mineSlowMs ?? 1);
      const sy = gy + 3 > 478 ? gy - 3 : gy + 3;
      gauge(ctx, cx - 12, sy, 24, 2, (b.mineSlowMs ?? 0) / maxMs, '#38bdf8', { frame: false, back: 'rgba(0,0,0,0.65)' });
    }

    shieldRings(ctx, cx, cy, b.shield, tick);

    if (hasRelic(b, 'static_sniper') && b.stillTimerMs >= 1000) {
      brackets(ctx, cx - 20, cy - 20, 41, 41, blink ? '#ffffff' : GOLD.pale);
    }

    if (b.auxCores.includes(AuxItem.ShieldOfMoon) && pt.auxItem !== AuxItem.ShieldOfMoon) {
      const fx = cx + DIR_DX[pt.dir] * 18;
      const fy = cy + DIR_DY[pt.dir] * 18;
      const horiz = pt.dir === 0 || pt.dir === 2;
      rect(ctx, horiz ? fx - 12 : fx - 1, horiz ? fy - 1 : fy - 12, horiz ? 24 : 3, horiz ? 3 : 24, '#0b2a4a');
      rect(ctx, horiz ? fx - 11 : fx, horiz ? fy : fy - 11, horiz ? 22 : 1, horiz ? 1 : 22, '#e0f7ff');
    }
  }

  // 5. Base HP: native-style capsule pips above the eagle (hidden on no-flag / invulnerable nodes)
  const flagPermInvuln = run.battleNoFlag || engine.flag.invulnMs > 999999;
  if (!flagPermInvuln && engine.flag.alive) {
    const fx = engine.flag.x + OX;
    const fy = engine.flag.y + OY;
    const n = run.flagMaxHp;
    const pw = n * 6 + 3;
    const px = Math.round(fx + 16 - pw / 2);
    const py = fy - 13;
    rect(ctx, px - 1, py - 1, pw + 2, 13, GOLD.dark);
    box(ctx, px, py, pw, 11, GOLD.base);
    const low = run.flagHp <= 1;
    for (let i = 0; i < n; i++) {
      const filled = i < run.flagHp;
      const pal = filled
        ? low && blink
          ? { X: '#3c0a0a', W: '#ffd2d2', B: '#ef4444', D: '#991b1b' }
          : { X: GOLD.dark, W: '#fffad2', B: GOLD.hi, D: '#a8781e' }
        : SHIELD_PIP_EMPTY;
      pattern(ctx, SHIELD_PIP_ROWS, pal, px + 2 + i * 6, py + 1);
    }
    if (engine.flag.invulnMs > 0) {
      ring(ctx, fx + 16, fy + 16, 19, blink ? '#e0f7ff' : '#7dd3fc', { dash: 2, gap: 2, phase: tick });
    }
  }

  // 6. Elites: affix-colored lock brackets, pixel HP bar and short tags
  for (const em of run.elites) {
    const tank = engine.tanks.find((t) => t.id === em.tankId && !t.dead);
    if (!tank || tank.spawnAnimMs > 0) continue;
    const sx = Math.round(tank.x + OX);
    const sy = Math.round(tank.y + OY);
    const primary = ELITE_AFFIXES[em.affixes[0]];
    const pulse = blink ? 1 : 0;
    if (em.shield) shieldRings(ctx, sx + 16, sy + 16, em.shield.layers, tick);
    brackets(ctx, sx - 2 - pulse, sy - 2 - pulse, 36 + pulse * 2, 36 + pulse * 2, primary.color, 6);

    if (em.affixes.includes('commander')) {
      for (const ally of engine.tanks) {
        if (ally.isPlayer || ally.dead || ally.id === tank.id) continue;
        if (Math.hypot(ally.x - tank.x, ally.y - tank.y) <= 96) {
          line(ctx, sx + 16, sy + 16, ally.x + 16 + OX, ally.y + 16 + OY, '#4ade80', { dash: 2, gap: 3, phase: -(tick >> 1) });
        }
      }
    }

    const pct = Math.max(0, Math.min(1, tank.armor / Math.max(1, em.maxHp)));
    gauge(ctx, sx + 1, sy - 6, 30, 2, pct, primary.color, { frame: false });
    box(ctx, sx, sy - 7, 32, 4, '#000');
    const tag = em.affixes.map((a) => resolveLocalizedText(ELITE_AFFIXES[a].shortTag, lang)).join('·');
    label(ctx, tag, sx + 16, sy - 19, primary.color, { size: 9, align: 'center', weight: 900 });
  }

  // 6b. Veterans and weapon variants: small trait tags (tank shape already shows the weapon)
  if (run.foes) {
    for (const t of engine.tanks) {
      if (t.isPlayer || t.dead || t.spawnAnimMs > 0) continue;
      const f = run.foes[String(t.id)];
      if (!f) continue;
      const sx = Math.round(t.x + OX);
      const sy = Math.round(t.y + OY);
      if (f.traits.length > 0 && !run.elites.some((e) => e.tankId === t.id)) {
        const tag = f.traits.map((tr) => resolveLocalizedText(VETERAN_TRAITS[tr].shortTag, lang)).join('·');
        label(ctx, tag, sx + 16, sy - 11, VETERAN_TRAITS[f.traits[0]].color, { size: 8, align: 'center', weight: 900 });
      }
      if ((f.stunMs ?? 0) > 0) ring(ctx, sx + 16, sy + 16, 14, blink ? '#e0f7ff' : '#7dd3fc', { dash: 2, gap: 3, phase: tick });
      else if ((f.chill ?? 0) > 0) for (let i = 0; i < (f.chill ?? 0); i++) rect(ctx, sx + 10 + i * 4, sy + 34, 3, 2, '#7dd3fc');
    }
  }

  // 7. Bosses: twin tether, large lock brackets, pylons
  if (run.bosses.length > 0) {
    if (run.bosses.length === 2) {
      const t0 = engine.tanks.find((t) => t.id === run.bosses[0].tankId && !t.dead);
      const t1 = engine.tanks.find((t) => t.id === run.bosses[1].tankId && !t.dead);
      if (t0 && t1) {
        line(ctx, t0.x + 16 + OX, t0.y + 16 + OY, t1.x + 16 + OX, t1.y + 16 + OY, '#7dd3fc', { dash: 3, gap: 3, phase: -(tick >> 1) });
      }
    }

    const bossSpec = getBossBehavior(run.bosses[0].bossId).spec;
    for (const bm of run.bosses) {
      const tank = engine.tanks.find((t) => t.id === bm.tankId && !t.dead);
      if (tank) {
        const sx = Math.round(tank.x + OX);
        const sy = Math.round(tank.y + OY);
        const col = bm.enraged ? (blink ? '#ffffff' : '#ff4040') : bossSpec.accentColor;
        if (bm.shield) shieldRings(ctx, sx + 16, sy + 16, bm.shield.layers, tick);
        const o = 4 + (((tick >> 3) & 1) as number);
        brackets(ctx, sx - o, sy - o, 32 + o * 2, 32 + o * 2, '#000', 8);
        brackets(ctx, sx - o + 1, sy - o + 1, 30 + o * 2, 30 + o * 2, col, 7);
      }

      if (bm.generators) {
        for (const g of bm.generators) {
          if (!g.alive) continue;
          const gx = g.tx * TILE_SIZE + 8 + OX;
          const gy = g.ty * TILE_SIZE + 8 + OY;
          ring(ctx, gx, gy, 12, '#7dd3fc', { dash: 4, gap: 3, phase: tick >> 1 });
          ring(ctx, gx, gy, 13, '#0b2a4a');
          gauge(ctx, gx - 10, gy + 15, 20, 2, g.hp / Math.max(1, g.maxHp), '#7dd3fc', { frame: false });
          if (tank) {
            line(ctx, gx, gy, tank.x + 16 + OX, tank.y + 16 + OY, 'rgba(125,211,252,0.6)', { dash: 1, gap: 4, phase: -tick });
          }
        }
      }
      getBossBehavior(bm.bossId).renderOverlay?.(ctx, { engine, run }, bm, OX, OY, tick);
    }
  }
  getActiveVault(run)?.renderOverlay?.(ctx, engine, run, OX, OY, tick);

  ctx.restore();
}
