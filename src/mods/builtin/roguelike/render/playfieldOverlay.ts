import { DIR_DX, DIR_DY, Direction, TILE_SIZE } from '../../../../data/constants';
import type { GameEngine } from '../../../../engine/gameEngine';
import type { Lang } from '../../../../i18n';
import { resolveLocalizedText } from '../../../modHost';
import { hasActLaw } from '../content/actLaws';
import { ELITE_AFFIXES } from '../content/affixes';
import { getBossBehavior } from '../content/bosses';
import { markBossMines } from '../content/bosses/common';
import { getActiveVault, renderVaultCrates } from '../content/vaults';
import { VETERAN_TRAITS } from '../content/veterans';
import { WeaponType } from '../../../../data/constants';
import { computeEffectiveBuildStats } from '../core/statPipeline';
import { anyPlayerHasRelic, getPlayerBuild, getRelicStacks, hasRelic } from '../state';
import { SHIELD_REGEN_DELAY_MS, SHIELD_REGEN_STACK_MS } from '../systems/combatSystem';
import { computeLaserRay, ENEMY_LASER_COLOR, PLAYER_LASER_COLOR } from '../systems/laserSystem';
import { WARDEN_TAUNT_PX } from '../systems/playerPassives';
import { ARC_FX_MS, LASER_CHARGE_STEP_MS, PLAYER_CHILL_MS, getLaserMaxChargeMs } from '../systems/specialWeapons';
import type { RunState } from '../types';
import {
  BOMB_PALETTE,
  BOMB_ROWS,
  COIN_PALETTE,
  COIN_ROWS,
  GOLD,
  SHIELD_PIP_EMPTY,
  SHIELD_PIP_ROWS,
  axisBeam,
  box,
  chevron,
  chunkyRing,
  ditherDisc,
  ditherEllipse,
  gauge,
  label,
  line,
  pattern,
  rect,
  reticle,
  ring,
  ringPoint,
  thickBrackets,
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

/** Telegraph palettes: rim / timing ring color, pale highlight, dithered ground tint */
interface BlastPalette {
  hot: string;
  pale: string;
  ground: string;
}
const BLAST_RED: BlastPalette = { hot: '#ff3c3c', pale: '#ffc0c0', ground: 'rgba(200,0,0,0.6)' };
const BLAST_GOLD: BlastPalette = { hot: '#fbbf24', pale: '#fef08a', ground: 'rgba(160,110,0,0.55)' };
const BLAST_ICE: BlastPalette = { hot: '#7dd3fc', pale: '#e0f7ff', ground: 'rgba(14,116,144,0.6)' };

/**
 * Area strike telegraph: sparse dithered ground, chunky segmented rim that crawls, an outlined
 * timing ring closing in on the open reticle, and (when `bomb`) a falling bomb above its dithered shadow.
 */
function strikeZone(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  radius: number,
  timerMs: number,
  maxTimerMs: number,
  pal: BlastPalette,
  tick: number,
  bomb: boolean
): void {
  const left = Math.max(0, timerMs / Math.max(1, maxTimerMs));
  const urgent = timerMs < 300;
  const flash = urgent && ((tick >> 1) & 1) === 1;
  const hot = flash ? '#ffffff' : pal.hot;
  ditherDisc(ctx, sx, sy, radius, pal.ground, tick >> 2, !urgent);
  const segments = Math.max(8, Math.round(radius / 3) & ~1);
  chunkyRing(ctx, sx, sy, radius, hot, { segments, duty: 0.6, phase: (tick >> 2) / 4 });
  const inner = Math.round((radius - 3) * left);
  if (inner >= 6) chunkyRing(ctx, sx, sy, inner, flash ? '#ffffff' : pal.pale, { width: 1 });
  reticle(ctx, sx, sy, hot, urgent ? 1 : 3);
  if (bomb && left > 0.08) {
    // Shadow grows as the bomb drops from 40px above onto the reticle
    const fall = left * left;
    ditherEllipse(ctx, sx, sy + 1, 2 + Math.round(5 * (1 - fall)), 1 + Math.round(2 * (1 - fall)), 'rgba(0,0,0,0.75)');
    pattern(ctx, BOMB_ROWS, BOMB_PALETTE, sx - 3, sy - 12 - Math.round(40 * fall));
  }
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

  // 2. Telegraphed blasts, drawn like Tank.exe sprites: sparse dithered ground, chunky outlined
  //    segmented rim, a closing timing ring, an open reticle and a falling bomb with a growing shadow
  for (const bl of run.blasts) {
    const friendly = bl.team > 0;
    const pal = friendly ? (bl.kind === 'bombard' ? BLAST_GOLD : BLAST_ICE) : BLAST_RED;
    strikeZone(ctx, bl.x + OX, bl.y + OY, bl.radiusPx, bl.timerMs, bl.maxTimerMs, pal, tick, bl.kind !== 'volatile');
    if (bl.kind === 'volatile') dangerMark(ctx, bl.x + OX, bl.y + OY, bl.timerMs < 300, ((tick >> 1) & 1) === 1);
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
      strikeZone(ctx, sx, sy, d.radiusPx, d.timerMs, d.maxTimerMs, BLAST_RED, tick, true);
      dangerMark(ctx, sx + d.radiusPx - 4, sy - d.radiusPx + 4, urgent, fast);
    } else if (d.kind === 'arc') {
      const hot = urgent && fast ? '#ffffff' : BLAST_RED.hot;
      ditherDisc(ctx, sx, sy, d.radiusPx, BLAST_RED.ground, tick >> 2, true);
      chunkyRing(ctx, sx, sy, d.radiusPx, hot, { segments: 16, duty: 0.55, phase: -(tick >> 2) / 4 });
      // Charge ring grows out from the hull toward the rim, with spark ticks riding on it
      const r = Math.max(6, Math.round(d.radiusPx * progress));
      chunkyRing(ctx, sx, sy, r, BLAST_RED.pale, { width: 1, segments: 8, duty: 0.35, phase: (tick >> 1) / 8 });
      dangerMark(ctx, sx + 24, sy - 10, urgent, fast);
    } else if (d.kind === 'phase') {
      const o = urgent ? 0 : Math.round(6 * (1 - progress));
      thickBrackets(ctx, sx - 17 - o, sy - 17 - o, 34 + o * 2, 34 + o * 2, urgent && fast ? '#ffffff' : BLAST_RED.hot, 8);
      dangerMark(ctx, sx, sy, urgent, fast);
    }
  }
  // Heavy enemy shells (survive one interception) and unblockable bolts: a spinning chunky red halo
  for (const bl of engine.bullets) {
    if (bl.dead || bl.team !== 0 || (!bl.guard && !bl.noIntercept)) continue;
    const bx = Math.round(bl.x + 8 + OX);
    const by = Math.round(bl.y + 8 + OY);
    chunkyRing(ctx, bx, by, 7, blink ? '#ffffff' : BLAST_RED.hot, { segments: 4, duty: 0.6, phase: (tick >> 1) / 4 });
  }

  // Arc lightning FX (player = cyan, enemy = red)
  // Arc bolts: a jagged pixel lightning bolt (re-rolled every 2 ticks, render-only jitter) with a
  // cyan glow, white core and a spark burst on every tank it hit; fades over its lifetime
  for (const fx of run.arcFx ?? []) {
    const glow = fx.team > 0 ? '#22d3ee' : '#f87171';
    const pale = fx.team > 0 ? '#cffafe' : '#fecaca';
    const fresh = fx.ttlMs > ARC_FX_MS * 0.5;
    for (let i = 0; i + 3 < fx.pts.length; i += 2) {
      const ax = fx.pts[i] + OX;
      const ay = fx.pts[i + 1] + OY;
      const bx = fx.pts[i + 2] + OX;
      const by = fx.pts[i + 3] + OY;
      const len = Math.hypot(bx - ax, by - ay);
      const segs = Math.max(2, Math.round(len / 10));
      // Perpendicular unit vector for the zig-zag
      const nx = len > 0 ? -(by - ay) / len : 0;
      const ny = len > 0 ? (bx - ax) / len : 0;
      const pts: [number, number][] = [[ax, ay]];
      for (let k = 1; k < segs; k++) {
        const h = ((((tick >> 1) + i * 7 + k * 13) * 2654435761) >>> 0) % 9;
        const off = (h - 4) * 1.5;
        pts.push([ax + ((bx - ax) * k) / segs + nx * off, ay + ((by - ay) * k) / segs + ny * off]);
      }
      pts.push([bx, by]);
      for (let k = 0; k + 1 < pts.length; k++) line(ctx, pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1], glow, { size: 3 });
      for (let k = 0; k + 1 < pts.length; k++) line(ctx, pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1], fresh ? '#ffffff' : pale);
      // Impact sparks on the struck tank
      if (fresh) {
        for (let k = 0; k < 4; k++) {
          const a = (k * Math.PI) / 2 + (tick & 3) * 0.4;
          rect(ctx, bx + Math.cos(a) * 7 - 1, by + Math.sin(a) * 7 - 1, 2, 2, k & 1 ? glow : '#ffffff');
        }
      }
    }
  }

  // 3. Telegraphed lasers (snipers, Prism elites, bosses, future player lasers) + fired beam FX
  for (const ls of run.lasers) {
    const dir = ls.dir as Direction;
    const ray = computeLaserRay(engine, ls.x, ls.y, dir, ls.pierceWalls ?? true, ls.maxLengthPx);
    const sx = ray.x1 + OX + DIR_DX[dir] * 18;
    const sy = ray.y1 + OY + DIR_DY[dir] * 18;
    const beamLen = Math.max(0, ray.lengthPx - 18);
    const col = ls.color ?? ((ls.team ?? 0) > 0 ? PLAYER_LASER_COLOR : ENEMY_LASER_COLOR);
    const urgent = ls.timerMs < 350;
    if (urgent) {
      axisBeam(ctx, sx, sy, dir, beamLen, 6, col);
      axisBeam(ctx, sx, sy, dir, beamLen, 2, blink ? '#ffffff' : BLAST_RED.pale, { outline: null });
    } else {
      axisBeam(ctx, sx, sy, dir, beamLen, 2, col, { dash: 8, gap: 6, phase: tick >> 1 });
      // Muzzle chevron points down the lane
      chevron(ctx, sx + DIR_DX[dir] * 2, sy + DIR_DY[dir] * 2, dir, blink ? '#ffffff' : col);
    }
    if ((ls.team ?? 0) === 0) dangerMark(ctx, ls.x + OX + 24, ls.y + OY - 10, urgent, ((tick >> 1) & 1) === 1);
  }

  // 3b. Fired hitscan laser beams (bright white core + colored outer beam, tapering as TTL decays)
  if (run.beamFx) {
    for (const fx of run.beamFx) {
      const ratio = Math.max(0, fx.ttlMs / Math.max(1, fx.maxTtlMs));
      const len = Math.hypot(fx.x2 - fx.x1, fx.y2 - fx.y1);
      const outerW = Math.max(2, Math.round(fx.widthPx * (0.5 + 0.7 * ratio)));
      const innerW = Math.max(2, Math.round(outerW * 0.45));
      axisBeam(ctx, fx.x1 + OX, fx.y1 + OY, fx.dir as Direction, len, outerW, fx.color);
      axisBeam(ctx, fx.x1 + OX, fx.y1 + OY, fx.dir as Direction, len, innerW, '#ffffff', { outline: null });
    }
  }

  // 4. Players: shield bubble (native Tank_T style arcs), sniper lock
  for (const pt of engine.tanks) {
    if (!pt.isPlayer || pt.dead || pt.spawnAnimMs > 0) continue;
    const b = getPlayerBuild(run, pt.playerNum as 1 | 2);
    const cx = pt.x + 16 + OX;
    const cy = pt.y + 16 + OY;

    // Magazine under the hull: one pip per round; a yellow bar while the magazine reloads.
    const cd = pt.fireCooldownMs;
    const peak = reloadPeak.get(pt) ?? 0;
    const gy = cy + 18 > 478 ? cy - 20 : cy + 18;
    if (b.magReloading && cd > 0) {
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
        for (let i = 0; i < size; i++) rect(ctx, x0 + i * step, gy, 1, 2, i < ammo ? '#fde047' : '#3f3f46');
      }
    }
    // Warden taunt radius
    if (b.chassisId === 'warden') ring(ctx, cx, cy, WARDEN_TAUNT_PX, 'rgba(96,165,250,0.3)', { dash: 2, gap: 6, phase: tick >> 2 });

    // Chilled by an enemy Frost tank: frost crystals around the hull + a pale-blue countdown
    if ((b.chillMs ?? 0) > 0) {
      for (let k = 0; k < 4; k++) {
        const [fx, fy] = ringPoint(cx, cy, 17, k / 4 + tick / 96);
        rect(ctx, fx - 1, fy, 3, 1, '#e0f7ff');
        rect(ctx, fx, fy - 1, 1, 3, '#e0f7ff');
      }
      gauge(ctx, cx - 12, gy - 4, 24, 2, (b.chillMs ?? 0) / PLAYER_CHILL_MS, '#7dd3fc', { frame: false, back: 'rgba(0,0,0,0.6)' });
    }

    // Timed mine-slow countdown bar (cyan/amber bar below reload bar while slowed)
    if (pt.slowed && (b.mineSlowMs ?? 0) > 0) {
      const maxMs = Math.max(b.mineSlowMaxMs ?? 10000, b.mineSlowMs ?? 1);
      const sy = gy + 3 > 478 ? gy - 3 : gy + 3;
      gauge(ctx, cx - 12, sy, 24, 2, (b.mineSlowMs ?? 0) / maxMs, '#38bdf8', { frame: false, back: 'rgba(0,0,0,0.65)' });
    }

    shieldRings(ctx, cx, cy, b.shield, tick);

    // Aegis Dynamo stationary charge progress bar (shown while holding still to recharge a shield layer)
    const dynamo = getRelicStacks(b, 'shield_regenerator');
    if (dynamo > 0 && b.shield < b.maxShield && b.shieldRegenTimerMs > 0 && pt.speed === 0) {
      const needMs = SHIELD_REGEN_DELAY_MS - (dynamo - 1) * SHIELD_REGEN_STACK_MS;
      const sy = cy - 20 < 2 ? cy + 22 : cy - 20;
      gauge(ctx, cx - 12, sy, 24, 2, Math.min(1, b.shieldRegenTimerMs / Math.max(1, needMs)), '#38bdf8', {
        frame: false,
        back: 'rgba(0,0,0,0.65)',
      });
    }

    // Charge Laser (SUB_LASER) gauge + muzzle energy orb while holding fireSpecial
    if ((b.laserChargeMs ?? 0) > 0) {
      const chargeMs = b.laserChargeMs ?? 0;
      const maxMs = getLaserMaxChargeMs(b);
      const tiers = Math.floor(chargeMs / LASER_CHARGE_STEP_MS);
      const maxTiers = Math.max(1, Math.floor(maxMs / LASER_CHARGE_STEP_MS));
      const barCol = tiers >= maxTiers ? (blink ? '#ffffff' : '#c084fc') : tiers >= 1 ? '#38bdf8' : '#7dd3fc';
      const ly = cy - 20 < 2 ? cy + 22 : cy - 20;
      gauge(ctx, cx - 12, ly, 24, 3, Math.min(1, chargeMs / maxMs), barCol, {
        frame: true,
        back: 'rgba(0,0,0,0.75)',
      });
      for (let t = 1; t < maxTiers; t++) {
        const tx = Math.round(cx - 12 + (24 * t) / maxTiers);
        rect(ctx, tx, ly, 1, 3, '#0b0c10');
      }
      const mx = cx + DIR_DX[pt.dir] * 16;
      const my = cy + DIR_DY[pt.dir] * 16;
      const r = 2 + Math.min(3, tiers);
      rect(ctx, Math.round(mx - r), Math.round(my - r), r * 2, r * 2, barCol);
      rect(ctx, Math.round(mx - 1), Math.round(my - 1), 2, 2, '#ffffff');
    }

    if (hasRelic(b, 'static_sniper') && b.stillTimerMs >= 1000) {
      brackets(ctx, cx - 20, cy - 20, 41, 41, blink ? '#ffffff' : GOLD.pale);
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
    if (em.affixes.includes('cryo_aura')) {
      ring(ctx, sx + 16, sy + 16, 64, '#67e8f9', { dash: 4, gap: 4, phase: tick >> 1 });
    }
    if (em.affixes.includes('vanguard_link')) {
      for (const ally of engine.tanks) {
        if (ally.isPlayer || ally.dead || ally.id === tank.id || ally.spawnAnimMs > 0) continue;
        if (run.elites.some((e) => e.tankId === ally.id) || run.bosses.some((b) => b.tankId === ally.id)) continue;
        if (Math.hypot(ally.x - tank.x, ally.y - tank.y) <= 80) {
          line(ctx, sx + 16, sy + 16, ally.x + 16 + OX, ally.y + 16 + OY, '#86efac', { dash: 3, gap: 2, phase: tick >> 1 });
        }
      }
    }
    if ((em.overclockWarnMs ?? 0) > 0) {
      ring(ctx, sx + 16, sy + 16, 20 - ((tick >> 1) & 3), blink ? '#ffffff' : '#fb7185', { dash: 3, gap: 2, phase: tick });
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
      else if ((f.chill ?? 0) > 0) {
        // Chill pips: 1 for the Lv1 50% slow, 2 for the Lv2+ 80% slow
        for (let i = 0; i < ((f.chill ?? 0) >= 80 ? 2 : 1); i++) rect(ctx, sx + 12 + i * 5, sy + 34, 3, 2, '#7dd3fc');
      }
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
  // 7b. Minefield Protocol law: keep faded pre-laid / elite-dropped mines marked so the field stays readable
  if (hasActLaw(run, 'minefield_protocol')) markBossMines(ctx, engine, 0, OX, OY);
  getActiveVault(run)?.renderOverlay?.(ctx, engine, run, OX, OY, tick);
  if (run.battleNodeType === 'blitz') renderVaultCrates(ctx, engine, run, OX, OY, tick);

  ctx.restore();
}
