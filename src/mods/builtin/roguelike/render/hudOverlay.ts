import { AuxItem, SCREEN_WIDTH, WeaponType } from '../../../../data/constants';
import type { GameEngine } from '../../../../engine/gameEngine';
import type { Lang } from '../../../../i18n';
import type { Renderer } from '../../../../render/renderer';
import { resolveLocalizedText } from '../../../modHost';
import { ACT_LAW_MAP } from '../content/actLaws';
import { getBossSpec } from '../content/bosses';
import { RL_GLYPH, SUB_WEAPON_GLYPH } from './iconAtlas';
import { findSectorNode } from '../core/runDirector';
import { NODE_VISUALS } from './visualRegistry';
import {
  COIN_PALETTE,
  COIN_ROWS,
  GOLD,
  dither,
  gauge,
  label,
  pattern,
  rect,
} from './pixelDraw';
import type { PlayerBuildState, RunState } from '../types';

/**
 * Native Text.png armor capsules exactly like vanilla: 16 = full (2 Hull), 17 = half (1 Hull); missing Hull dimmed.
 * Shields are read from the blue rings around the tank, not from the HUD.
 */
function drawHull(ctx: CanvasRenderingContext2D, renderer: Renderer, b: PlayerBuildState, x: number, y: number, blink: boolean): number {
  const hull = Math.max(0, b.hull);
  const caps = Math.ceil(b.maxHull / 2);
  for (let i = 0; i < caps; i++) {
    const cap = Math.min(2, b.maxHull - i * 2);
    const have = Math.max(0, Math.min(cap, hull - i * 2));
    const cx = x + i * 12;
    if (have < cap) {
      ctx.save();
      ctx.globalAlpha *= 0.25;
      renderer.drawSprite('Text', cap === 2 ? 16 : 17, cx, y);
      ctx.restore();
    }
    if (have > 0) {
      ctx.save();
      if (hull <= 1 && blink) ctx.globalAlpha *= 0.4;
      renderer.drawSprite('Text', have === 2 ? 16 : 17, cx, y);
      ctx.restore();
    }
  }
  return x + caps * 12;
}

/** Bottom-corner player deck mirroring the vanilla HUD rows (y 418 / 446). */
function renderPlayerDeck(engine: GameEngine, ctx: CanvasRenderingContext2D, renderer: Renderer, b: PlayerBuildState, baseX: number, lang: Lang): void {
  const profile = engine.players[b.playerNum - 1];
  const alive = profile.joined && profile.lives > 0;
  const blink = (engine.tickCount >> 3) & 1 ? true : false;

  ctx.save();
  ctx.globalAlpha = alive ? 1 : 0.4;

  // Row 1: heart + hull capsules, then sub-weapon icon + ammo (Text.png digits)
  renderer.drawTextIcon(10, baseX, 418);
  const afterBars = drawHull(ctx, renderer, b, baseX + 24, 418, blink);

  {
    const ammoW = String(b.specialAmmo).length * 12;
    const wx = Math.min(Math.max(baseX + 72, afterBars + 4), SCREEN_WIDTH - 26 - ammoW);
    if (b.subWeapon >= WeaponType.Rapid && b.subWeapon <= WeaponType.Mine) renderer.drawTextIcon(128 + (b.subWeapon - 1) * 2, wx, 418);
    else renderer.drawSprite('RlGlyphs', RL_GLYPH[SUB_WEAPON_GLYPH[b.subWeapon] ?? 'sub_rapid'] ?? 0, wx, 419);
    renderer.drawBitmapText(String(b.specialAmmo), wx + 24, 418, 'Text', 1);
  }

  // Row 2: main / sub weapon icons with level gauges (native 0/1/2/MAX wedge glyphs) + aux cores
  renderer.drawSprite('RlGlyphs', RL_GLYPH[`gun_${b.mainGun}`] ?? 0, baseX, 449);
  renderer.drawTextIcon(Math.min(3, b.mainLevel) * 2, baseX + 22, 446);
  renderer.drawSprite('RlGlyphs', RL_GLYPH[SUB_WEAPON_GLYPH[b.subWeapon] ?? 'sub_rapid'] ?? 0, baseX + 48, 449);
  renderer.drawTextIcon(Math.min(3, b.subLevel) * 2, baseX + 70, 446);
  let ax = baseX + 98;
  for (const aux of b.auxCores) {
    if (aux === AuxItem.None || ax + 24 > SCREEN_WIDTH) continue;
    renderer.drawTextIcon(18 + (aux - 1) * 2, ax, 446);
    ax += 24;
  }

  // Tiny P1/P2 badge above the heart (keeps decks distinguishable in co-op)
  if (engine.twoPlayerMode || engine.players[1].joined) {
    label(ctx, `P${b.playerNum}`, baseX, 404, b.playerNum === 1 ? '#fde047' : '#7dd3fc', { size: 9 });
  }
  void lang;
  ctx.restore();
}

const CAPTION_FONT = '"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "Noto Sans SC", sans-serif';
const STAR_ROWS = ['...X...', '..XYX..', 'XXYYYXX', '.XYYYX.', '.XYXYX.', 'XYX.XYX', 'X.....X'] as const;
const RELIC_STEP = 23;
const MAX_RELICS_SHOWN = 6;

/** One player's relics as 22px glyphs, anchored to their HUD column */
function renderRelicStrip(ctx: CanvasRenderingContext2D, renderer: Renderer, b: PlayerBuildState, x: number, y: number, align: 'left' | 'right'): void {
  const ids = Object.keys(b.relics);
  if (ids.length === 0) return;
  const shown = ids.slice(0, MAX_RELICS_SHOWN);
  const w = shown.length * RELIC_STEP;
  const x0 = align === 'left' ? x : x - w;
  shown.forEach((rid, i) => {
    renderer.drawSprite('RlGlyphs', RL_GLYPH[rid] ?? 0, x0 + i * RELIC_STEP, y);
    const stacks = b.relics[rid];
    if (stacks > 1) label(ctx, `×${stacks}`, x0 + i * RELIC_STEP + 21, y + 13, GOLD.pale, { size: 8, align: 'right', weight: 900 });
  });
  if (ids.length > MAX_RELICS_SHOWN) {
    const more = `+${ids.length - MAX_RELICS_SHOWN}`;
    if (align === 'left') label(ctx, more, x0 + w + 1, y + 6, GOLD.pale, { size: 9 });
    else label(ctx, more, x0 - 3, y + 6, GOLD.pale, { size: 9, align: 'right' });
  }
}

function renderCombo(renderer: Renderer, engine: GameEngine, idx: 0 | 1, x: number, y: number, align: CanvasTextAlign, zh: boolean): void {
  const combos = engine.players[idx].combos;
  if (combos < 2) return;
  renderer.drawArcadeText(zh ? `${combos} 连杀` : `${combos} Combo`, x, y, 'Text2', 1, align);
}

/** Segmented boss bar framed with the StageScore bevel; one pip-row per boss for the twins. */
function renderBossBar(engine: GameEngine, ctx: CanvasRenderingContext2D, renderer: Renderer, run: RunState, lang: Lang): void {
  const spec = getBossSpec(run.bosses[0].bossId);
  const w = 240;
  const x = Math.floor((SCREEN_WIDTH - w) / 2);
  const name = resolveLocalizedText(spec.name, lang);
  const enraged = run.bosses.some((bm) => bm.enraged);

  // Dithered backing plate keeps the bar readable over any terrain
  const plateH = 20 + run.bosses.length * 11 + (run.bosses[0].generators?.some((g) => g.alive) ? 12 : 0);
  dither(ctx, x - 6, 3, w + 12, plateH, 'rgba(0,0,0,0.9)');
  rect(ctx, x - 6, 3 + plateH, w + 12, 1, GOLD.mid);

  // Name plate
  label(ctx, name, SCREEN_WIDTH / 2, 6, enraged && (engine.tickCount >> 2) & 1 ? '#ffffff' : spec.accentColor, { size: 11, align: 'center', weight: 900 });

  let y = 22;
  for (const bm of run.bosses) {
    const tank = engine.tanks.find((t) => t.id === bm.tankId && !t.dead);
    const hp = Math.max(0, tank?.armor ?? 0);
    const pct = hp / Math.max(1, bm.maxHp);
    gauge(ctx, x, y, w, 6, pct, bm.enraged ? '#f43f5e' : spec.accentColor, {
      segments: 10,
      highlight: 'rgba(255,255,255,0.55)',
    });
    // Phase notch at enrage threshold (50%)
    rect(ctx, x + Math.round(w / 2), y - 2, 1, 10, GOLD.pale);
    y += 11;
  }

  // Act 3 pylons remaining
  const gens = run.bosses[0].generators;
  if (gens) {
    const alive = gens.filter((g) => g.alive).length;
    if (alive > 0) {
      label(ctx, lang === 'zh' ? `能量塔 ×${alive}` : `PYLONS ×${alive}`, SCREEN_WIDTH / 2, y + 1, '#7dd3fc', { size: 9, align: 'center' });
    }
  }
  void renderer;
}

/**
 * Iron Protocol HUD (replaces the vanilla HUD via `beforeRenderHud` cancel) — same corner layout
 * and native Text.png glyphs as Tank.exe, with no translucent "web cards".
 */
export function renderRoguelikeHud(
  engine: GameEngine,
  ctx: CanvasRenderingContext2D,
  renderer: Renderer,
  run: RunState,
  lang: Lang
): void {
  if (!run.active || run.phase !== 'in_battle') return;

  const p1 = run.players['1'];
  const node = findSectorNode(run.sectorMap, run.currentNodeId);
  const nodeVis = node ? NODE_VISUALS[node.type] : NODE_VISUALS.skirmish;
  const floorNum = (node?.floor ?? 0) + 1;
  const zh = lang === 'zh';
  const nodeLabel = run.battleWasEventAmbush
    ? zh ? '奇遇伏击' : 'EVENT AMBUSH'
    : zh ? nodeVis.labelZh : nodeVis.labelEn.toUpperCase();

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // ---------- TOP-LEFT: P1 gold & sector caption (+ shared perfect-battle star) ----------
  pattern(ctx, COIN_ROWS, COIN_PALETTE, 12, 18, 1);
  renderer.drawBitmapText(String(p1.gold), 24, 10, 'Text', 1);
  const caption = zh ? `第${run.act}战区 · ${floorNum}层 · ${nodeLabel}` : `ACT ${run.act}-${floorNum} ${nodeLabel}`;
  label(ctx, caption, 12, 36, nodeVis.color, { size: 10 });
  if (run.battlePerfect) {
    ctx.save();
    ctx.font = `700 10px ${CAPTION_FONT}`;
    const sx = 12 + Math.ceil(ctx.measureText(caption).width) + 6;
    ctx.restore();
    pattern(ctx, STAR_ROWS, { X: GOLD.dark, Y: GOLD.pale }, sx, 38);
    label(ctx, zh ? '完美' : 'PERFECT', sx + 9, 36, GOLD.pale, { size: 10 });
  }

  // ---------- TOP-CENTER: boss bar / survival timer / enemy count ----------
  if (run.bosses.length > 0) {
    renderBossBar(engine, ctx, renderer, run, lang);
  } else if (run.battleNodeType === 'blitz' && run.battleSurvivalTargetMs > 0) {
    const rem = Math.max(0, Math.ceil((run.battleSurvivalTargetMs - run.battleSurvivalElapsedMs) / 1000));
    const pct = Math.min(1, run.battleSurvivalElapsedMs / Math.max(1, run.battleSurvivalTargetMs));
    const txt = String(rem).padStart(2, '0');
    renderer.drawBitmapText(txt, SCREEN_WIDTH / 2 - txt.length * 6, 6, 'Text', 1);
    gauge(ctx, SCREEN_WIDTH / 2 - 60, 34, 120, 3, 1 - pct, '#38bdf8', { highlight: '#e0f7ff' });
    const kills = run.battleBlitzKills ?? 0;
    const next = run.battleBlitzNextMilestone ?? 10;
    const killTxt = zh ? `歼敌 ${kills}/${next} · 宝箱` : `KILLS ${kills}/${next} · CRATE`;
    label(ctx, killTxt, SCREEN_WIDTH / 2, 40, '#fde047', { size: 9, align: 'center', weight: 900 });
  } else {
    const aliveEnemies = engine.tanks.filter((t) => !t.isPlayer && !t.dead).length;
    const totalLeft = engine.enemiesRemainingToSpawn + aliveEnemies;
    const enemyStr = zh ? `敌军 ${String(totalLeft).padStart(2, '0')}` : `Enemy ${String(totalLeft).padStart(2, '0')}`;
    renderer.drawArcadeText(enemyStr, SCREEN_WIDTH / 2, 10, 'Text2', 1, 'center');
  }

  // Freeze banners (native Text2 style)
  if (engine.holdEnemyMs > 0) {
    renderer.drawArcadeText(zh ? `敌军冻结 ${(engine.holdEnemyMs / 1000).toFixed(1)}` : `HOLD ${(engine.holdEnemyMs / 1000).toFixed(1)}`, SCREEN_WIDTH / 2, 50, 'Text2', 1, 'center');
  } else if (engine.holdPlayerMs > 0) {
    renderer.drawArcadeText(zh ? `系统干扰 ${(engine.holdPlayerMs / 1000).toFixed(1)}` : `JAMMED ${(engine.holdPlayerMs / 1000).toFixed(1)}`, SCREEN_WIDTH / 2, 50, 'Text2', 1, 'center');
  }

  // Act Laws in force (small colored chips under the top-center readout)
  const laws = run.actLaws ?? [];
  if (laws.length > 0) {
    ctx.save();
    ctx.font = `700 9px ${CAPTION_FONT}`;
    const names = laws.map((id) => resolveLocalizedText(ACT_LAW_MAP[id].name, lang));
    const widths = names.map((n) => Math.ceil(ctx.measureText(n).width) + 8);
    ctx.restore();
    let lx = Math.round(SCREEN_WIDTH / 2 - (widths.reduce((a, w) => a + w + 4, 0) - 4) / 2);
    const ly = run.bosses.length > 0 ? 60 : run.battleNodeType === 'blitz' ? 54 : 30;
    laws.forEach((id, i) => {
      const law = ACT_LAW_MAP[id];
      dither(ctx, lx, ly, widths[i], 12, 'rgba(0,0,0,0.85)');
      rect(ctx, lx, ly + 11, widths[i], 1, law.color);
      label(ctx, names[i], lx + 4, ly + 1, law.color, { size: 9 });
      lx += widths[i] + 4;
    });
  }

  // ---------- PLAYER COLUMNS (vanilla layout: P1 left, P2 right) ----------
  // Top: relic strip + combo under each player's column; bottom: status deck.
  const twoP = engine.twoPlayerMode || engine.players[1].joined;
  renderRelicStrip(ctx, renderer, p1, 12, 50, 'left');
  renderCombo(renderer, engine, 0, 12, 74, 'left', zh);
  renderPlayerDeck(engine, ctx, renderer, p1, 12, lang);
  if (twoP) {
    // P2 column mirrors P1: gold top-right, relics & combo underneath, deck bottom-right
    const p2 = run.players['2'];
    const gold = String(p2.gold);
    const gx = SCREEN_WIDTH - 12 - gold.length * 12;
    pattern(ctx, COIN_ROWS, COIN_PALETTE, gx - 12, 18, 1);
    renderer.drawBitmapText(gold, gx, 10, 'Text', 1);
    renderRelicStrip(ctx, renderer, p2, SCREEN_WIDTH - 12, 50, 'right');
    renderCombo(renderer, engine, 1, SCREEN_WIDTH - 12, 74, 'right', zh);
    renderPlayerDeck(engine, ctx, renderer, p2, 506, lang);
  }

  ctx.restore();
}
