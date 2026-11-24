import { AuxItem, SCREEN_WIDTH, WeaponType } from '../../../../data/constants';
import type { GameEngine } from '../../../../engine/gameEngine';
import type { Lang } from '../../../../i18n';
import type { Renderer } from '../../../../render/renderer';
import { resolveLocalizedText } from '../../../modHost';
import { BOSS_SPECS } from '../content/affixes';
import { getChassisDef } from '../content/chassis';
import { getRelicDef } from '../content/relics';
import { findSectorNode } from '../core/runDirector';
import { CHASSIS_TANK_SPRITE_COL, NODE_VISUALS } from './visualRegistry';
import type { PlayerBuildState, RunState } from '../types';

const UI_FONT = '"Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif';
const MONO_FONT = '"Cascadia Mono", Consolas, monospace';

function drawGoldFrameCard(
  ctx: CanvasRenderingContext2D,
  renderer: Renderer,
  x: number,
  y: number,
  w: number,
  h: number,
  radius = 8,
  borderColor?: string
): void {
  ctx.save();
  renderer.drawRoundedRect(x, y, w, h, radius);
  const bg = ctx.createLinearGradient(x, y, x, y + h);
  bg.addColorStop(0, 'rgba(18, 23, 35, 0.86)');
  bg.addColorStop(1, 'rgba(10, 14, 22, 0.90)');
  ctx.fillStyle = bg;
  ctx.fill();

  if (borderColor) {
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  } else {
    const gold = ctx.createLinearGradient(x, y, x + w, y + h);
    gold.addColorStop(0, 'rgba(254, 240, 138, 0.78)');
    gold.addColorStop(0.5, 'rgba(212, 154, 42, 0.62)');
    gold.addColorStop(1, 'rgba(245, 208, 97, 0.78)');
    ctx.strokeStyle = gold;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  ctx.restore();
}

function renderPlayerDeck(
  engine: GameEngine,
  ctx: CanvasRenderingContext2D,
  renderer: Renderer,
  b: PlayerBuildState,
  x: number,
  y: number,
  lang: Lang
): void {
  const w = 236;
  const h = 54;
  const chassis = getChassisDef(b.chassisId);
  const profile = engine.players[b.playerNum - 1];
  const alive = profile.joined && profile.lives > 0;

  ctx.save();
  ctx.globalAlpha = alive ? 0.95 : 0.42;
  drawGoldFrameCard(ctx, renderer, x, y, w, h, 8);

  // Left: Real Tank.png Chassis Sprite (28x28) + P1/P2 tag
  const spriteCol = CHASSIS_TANK_SPRITE_COL[b.chassisId] ?? 0;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  renderer.drawSprite('Tank', spriteCol, x + 7, y + 7, 28, 28);
  ctx.restore();

  ctx.font = `800 9.5px ${MONO_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = chassis.accentColor;
  ctx.fillText(`P${b.playerNum}`, x + 21, y + 44);

  // Center-Left: Spacious Armor Bar (13px), Shield Bar (12px) & Labeled Overdrive Bar (10px)
  const barX = x + 40;
  const barW = 100;

  // Armor row (y + 6, h = 13)
  const armorPct = Math.max(0, Math.min(1, b.armor / Math.max(1, b.maxArmor)));
  ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
  ctx.fillRect(barX, y + 6, barW, 13);
  ctx.fillStyle = armorPct > 0.45 ? '#22c55e' : armorPct > 0.22 ? '#f59e0b' : '#ef4444';
  ctx.fillRect(barX + 1, y + 7, Math.round((barW - 2) * armorPct), 11);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 1;
  ctx.strokeRect(barX + 0.5, y + 6.5, barW - 1, 12);

  ctx.save();
  ctx.font = `800 10px ${UI_FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
  ctx.shadowBlur = 2;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(lang === 'zh' ? '甲' : 'HP', barX + 4, y + 13);
  ctx.font = `800 10px ${MONO_FONT}`;
  ctx.textAlign = 'right';
  ctx.fillText(`${Math.max(0, b.armor)}/${b.maxArmor}`, barX + barW - 4, y + 13);
  ctx.restore();

  // Shield row (y + 22, h = 12)
  const shieldPct = b.maxShield > 0 ? Math.max(0, Math.min(1, b.shield / b.maxShield)) : 0;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
  ctx.fillRect(barX, y + 22, barW, 12);
  if (shieldPct > 0) {
    ctx.fillStyle = '#0ea5e9';
    ctx.fillRect(barX + 1, y + 23, Math.round((barW - 2) * shieldPct), 10);
  }
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.25)';
  ctx.lineWidth = 1;
  ctx.strokeRect(barX + 0.5, y + 22.5, barW - 1, 11);

  ctx.save();
  ctx.font = `800 10px ${UI_FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
  ctx.shadowBlur = 2;
  ctx.fillStyle = '#e0f2fe';
  ctx.fillText(lang === 'zh' ? '盾' : 'SH', barX + 4, y + 28.5);
  ctx.font = `800 10px ${MONO_FONT}`;
  ctx.textAlign = 'right';
  ctx.fillText(`${b.shield}/${b.maxShield}`, barX + barW - 4, y + 28.5);
  ctx.restore();

  // Overdrive gauge strip (y + 37, h = 10) with metallic track + subtle label
  const odPct = Math.max(0, Math.min(1, b.overdrivePct / 100));
  ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
  ctx.fillRect(barX, y + 37, barW, 10);
  if (odPct > 0) {
    const odGrad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
    odGrad.addColorStop(0, '#f97316');
    odGrad.addColorStop(1, odPct >= 1 ? '#f43f5e' : '#facc15');
    ctx.fillStyle = odGrad;
    ctx.fillRect(barX + 1, y + 38, Math.round((barW - 2) * odPct), 8);
  }
  ctx.strokeStyle = odPct >= 1 ? 'rgba(251, 146, 60, 0.85)' : 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1;
  ctx.strokeRect(barX + 0.5, y + 37.5, barW - 1, 9);

  ctx.font = `700 8.5px ${MONO_FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = odPct >= 1 ? '#fff7ed' : '#94a3b8';
  ctx.fillText(lang === 'zh' ? '狂热' : 'OD', barX + 4, y + 42.5);
  ctx.textAlign = 'right';
  ctx.fillText(`${Math.round(b.overdrivePct)}%`, barX + barW - 4, y + 42.5);

  // Right side of deck: Native Special Weapon Sprite + Ammo + Stacked Aux Core Icons
  const rightX = x + 148;
  const hasAux = b.auxCores.length > 0;
  const weaponY = hasAux ? y + 6 : y + 16;
  if (b.specialWeapon >= WeaponType.Rapid && b.specialWeapon <= WeaponType.Mine) {
    const wIcon = 128 + (b.specialWeapon - 1) * 2;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    renderer.drawSprite('Text', wIcon, rightX, weaponY, 12, 21);
    renderer.drawSprite('Text', wIcon + 1, rightX + 12, weaponY, 12, 21);
    ctx.restore();

    ctx.font = `800 14px ${MONO_FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = b.specialAmmo > 0 ? '#fde047' : '#64748b';
    ctx.fillText(String(b.specialAmmo), rightX + 28, weaponY + 11);
  }

  // Stacked Aux Cores mini icons (up to 4 native icons from Text.png!)
  for (let i = 0; i < b.auxCores.length && i < 4; i++) {
    const aux = b.auxCores[i];
    if (aux === AuxItem.None) continue;
    const auxIdx = 18 + (aux - 1) * 2;
    const ax = rightX + i * 20;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    renderer.drawSprite('Text', auxIdx, ax, y + 31, 9, 16);
    renderer.drawSprite('Text', auxIdx + 1, ax + 9, y + 31, 9, 16);
    ctx.restore();
  }

  ctx.restore();
}

/**
 * Full custom Roguelike HUD (replaces vanilla HUD completely via `beforeRenderHud` cancel!).
 * Zero duplication between top and bottom corners, native StageScore gold-bevel styling & sprites.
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

  ctx.save();

  // ---------- 1. TOP-LEFT: Sector Location, Gold & Protocol Pill (No duplicate HP/Shield!) ----------
  drawGoldFrameCard(ctx, renderer, 8, 7, 198, 28, 7);
  ctx.font = `700 11px ${UI_FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fde047';
  const sectorLabel =
    lang === 'zh'
      ? `第${run.act}幕 F${floorNum}·${nodeVis.labelZh}`
      : `ACT${run.act} F${floorNum}·${nodeVis.labelEn}`;
  ctx.fillText(sectorLabel, 15, 21.5);

  ctx.font = `800 11.5px ${MONO_FONT}`;
  ctx.textAlign = 'right';
  ctx.fillStyle = '#fbbf24';
  ctx.fillText(`${run.gold}G`, 199, 21.5);

  // ---------- 2. TOP-CENTER: Boss Health Bar / Survival Timer / Enemy Counter ----------
  if (run.bosses.length > 0) {
    let totalHp = 0;
    let totalMax = 0;
    const bossSpec = BOSS_SPECS[run.bosses[0].bossId];
    for (const bm of run.bosses) {
      totalMax += bm.maxHp;
      const tank = engine.tanks.find((t) => t.id === bm.tankId && !t.dead);
      if (tank) totalHp += Math.max(0, tank.armor);
    }
    const barW = 246;
    const bx = Math.floor((SCREEN_WIDTH - barW) / 2);
    drawGoldFrameCard(ctx, renderer, bx - 6, 6, barW + 12, 30, 7, bossSpec.accentColor);

    ctx.font = `800 10.5px ${UI_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = bossSpec.accentColor;
    ctx.fillText(
      `${resolveLocalizedText(bossSpec.name, lang)}  ${totalHp}/${totalMax}`,
      SCREEN_WIDTH / 2,
      15
    );

    const pct = Math.max(0, Math.min(1, totalHp / Math.max(1, totalMax)));
    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.fillRect(bx, 23, barW, 8);
    ctx.fillStyle = bossSpec.accentColor;
    ctx.fillRect(bx + 1, 24, Math.round((barW - 2) * pct), 6);
  } else if (run.battleNodeType === 'blitz' && run.battleSurvivalTargetMs > 0) {
    const remSec = Math.max(0, (run.battleSurvivalTargetMs - run.battleSurvivalElapsedMs) / 1000);
    const pct = Math.min(1, run.battleSurvivalElapsedMs / Math.max(1, run.battleSurvivalTargetMs));
    const bw = 200;
    const bx = Math.floor((SCREEN_WIDTH - bw) / 2);
    drawGoldFrameCard(ctx, renderer, bx - 6, 6, bw + 12, 28, 7, '#38bdf8');
    ctx.font = `800 11px ${UI_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#7dd3fc';
    ctx.fillText(
      lang === 'zh' ? `⏱ 突围倒计时 ${remSec.toFixed(1)}s` : `⏱ SURVIVE ${remSec.toFixed(1)}s`,
      SCREEN_WIDTH / 2,
      16
    );
    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.fillRect(bx, 25, bw, 5);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(bx + 1, 26, Math.round((bw - 2) * pct), 3);
  } else {
    const aliveEnemies = engine.tanks.filter((t) => !t.isPlayer && !t.dead).length;
    const totalLeft = engine.enemiesRemainingToSpawn + aliveEnemies;
    const bw = 116;
    const bx = Math.floor((SCREEN_WIDTH - bw) / 2);
    drawGoldFrameCard(ctx, renderer, bx, 7, bw, 26, 7);
    ctx.font = `800 11.5px ${UI_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(
      lang === 'zh' ? `剩余敌军 ${String(totalLeft).padStart(2, '0')}` : `ENEMIES ${String(totalLeft).padStart(2, '0')}`,
      SCREEN_WIDTH / 2,
      20.5
    );
  }

  // Global freeze banners (Hold Enemy / Hold Player)
  if (engine.holdEnemyMs > 0) {
    const text =
      lang === 'zh'
        ? `电磁冻结敌军 ${(engine.holdEnemyMs / 1000).toFixed(1)}s`
        : `EMP FREEZE ${(engine.holdEnemyMs / 1000).toFixed(1)}s`;
    renderer.drawArcadeText(text, SCREEN_WIDTH / 2, 40, 'Text2', 1, 'center');
  } else if (engine.holdPlayerMs > 0) {
    const text =
      lang === 'zh'
        ? `系统干扰 ${(engine.holdPlayerMs / 1000).toFixed(1)}s`
        : `JAMMED ${(engine.holdPlayerMs / 1000).toFixed(1)}s`;
    renderer.drawArcadeText(text, SCREEN_WIDTH / 2, 40, 'Text2', 1, 'center');
  }

  // ---------- 3. TOP-RIGHT: Active Combo & Collected Relic Cookie Icons ----------
  const relicIds = Object.keys(p1.relics).filter((id) => (p1.relics[id] ?? 0) > 0);
  if (relicIds.length > 0) {
    const shown = relicIds.slice(0, 6);
    const extra = relicIds.length - shown.length;
    const rw = shown.length * 20 + (extra > 0 ? 28 : 10);
    const rx = SCREEN_WIDTH - rw - 8;
    drawGoldFrameCard(ctx, renderer, rx, 7, rw, 26, 7);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    shown.forEach((rid, idx) => {
      const def = getRelicDef(rid);
      const iconIdx = def?.cookieIcon ?? 3;
      renderer.drawSprite('Cookie', iconIdx, rx + 5 + idx * 20, 11, 18, 18);
    });
    ctx.restore();
    if (extra > 0) {
      ctx.font = `700 10px ${MONO_FONT}`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fde047';
      ctx.fillText(`+${extra}`, rx + rw - 5, 20.5);
    }
  }

  const p1Profile = engine.players[0];
  if (p1Profile.combos >= 2) {
    const comboText = lang === 'zh' ? `${p1Profile.combos} 连杀!` : `${p1Profile.combos} COMBO!`;
    renderer.drawArcadeText(comboText, SCREEN_WIDTH - 12, 38, 'Text2', 1, 'right');
  }

  // ---------- 4. BOTTOM-LEFT: Dedicated P1 Tank Status Deck ----------
  renderPlayerDeck(engine, ctx, renderer, p1, 8, 420, lang);

  // ---------- 5. BOTTOM-RIGHT: Dedicated P2 Deck (in 2P) OR Compact Mod-Slot Badge (in 1P) ----------
  if (engine.twoPlayerMode || engine.players[1].joined) {
    renderPlayerDeck(engine, ctx, renderer, run.players['2'], SCREEN_WIDTH - 244, 420, lang);
  } else {
    const mw = 152;
    const mx = SCREEN_WIDTH - mw - 8;
    drawGoldFrameCard(ctx, renderer, mx, 446, mw, 28, 7);
    ctx.font = `700 11px ${UI_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#e2e8f0';
    const modTxt =
      lang === 'zh'
        ? `主炮 ${p1.normalMods.length}/${p1.normalSlotsMax} · 特武 ${p1.specialMods.length}/${p1.specialSlotsMax}`
        : `NRM ${p1.normalMods.length}/${p1.normalSlotsMax} · SPC ${p1.specialMods.length}/${p1.specialSlotsMax}`;
    ctx.fillText(modTxt, mx + mw / 2, 460.5);
  }

  ctx.restore();
}
