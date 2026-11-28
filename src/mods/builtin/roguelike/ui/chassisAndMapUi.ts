/** Shared view helpers: status strip, relic rows/chips, sector-map drawing and the loadout inspector */
import type { Lang } from '../../../../i18n';
import { resolveLocalizedText } from '../../../modHost';
import { getChassisDef } from '../content/chassis';
import { getRelicDef } from '../content/relics';
import { getMainGunDef, getSubWeaponLevelText } from '../content/weapons';
import { CHASSIS_TANK_SPRITE_COL, getLocalizedWeaponName } from '../render/visualRegistry';
import { getMainMagStats, getMainRangeTiles, getMoveSpeedPct } from '../core/statPipeline';
import { getPlayerBuild } from '../state';
import type { PlayerBuildState, RelicDef, RunState } from '../types';
import { RARITY_TONE, bmp, coin, escapeAttr, glyph, pips, sprite, weaponGlyphKey } from './pixelUi';

export function mainGunLabel(b: PlayerBuildState, lang: Lang): string {
  return `${resolveLocalizedText(getMainGunDef(b.mainGun).name, lang)} Lv${b.mainLevel}`;
}

/** e.g. "弹匣 5 · 间隔 0.22s · 换弹 1.30s · 射程 24" — main-cannon magazine stats and range (tiles) incl. relics */
export function mainReloadLabel(run: RunState, b: PlayerBuildState, lang: Lang): string {
  const zh = lang === 'zh';
  const m = getMainMagStats(run, b);
  const sec = (ms: number) => `${(ms / 1000).toFixed(2)}s`;
  const range = `${zh ? '射程' : 'RANGE'} ${Math.round(getMainRangeTiles(run, b))}`;
  if (b.chassisId === 'tempest') return `${zh ? '射击间隔' : 'INTERVAL'} ${sec(m.fireIntervalMs)} · ${zh ? '过热锁定' : 'OVERHEAT'} ${sec(m.magReloadMs)} · ${range}`;
  const mag = m.magSize > 1 ? `${zh ? '弹匣' : 'MAG'} ${m.magSize} · ${zh ? '间隔' : 'INT'} ${sec(m.fireIntervalMs)} · ` : '';
  return `${mag}${zh ? '换弹' : 'RELOAD'} ${sec(m.magReloadMs)} · ${range}`;
}

/** e.g. "+35%" — permanent move speed from chassis + relics */
export function moveSpeedLabel(run: RunState, b: PlayerBuildState): string {
  const pct = getMoveSpeedPct(run, b);
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}

export function subWeaponLabel(b: PlayerBuildState, lang: Lang): string {
  return `${getLocalizedWeaponName(b.subWeapon, lang)} Lv${b.subLevel}`;
}

const RARITY_ROW: Readonly<Record<string, string>> = { common: '', rare: 'r-rare', boss: 'r-boss', cursed: 'r-cursed' };
const RARITY_NAME_COLOR: Readonly<Record<string, string>> = {
  common: '#f3e7c0',
  rare: '#7dd3fc',
  boss: '#fde047',
  cursed: '#fda4af',
};

/** "×2" corner badge on a relic icon well (nothing for a single copy) */
function stackBadge(stacks: number): string {
  return stacks > 1 ? `<span class="rl-stack-badge">×${stacks}</span>` : '';
}

/** Owned relics with their stack counts */
export function ownedRelics(b: PlayerBuildState): { def: RelicDef; stacks: number }[] {
  return Object.entries(b.relics)
    .map(([id, stacks]) => ({ def: getRelicDef(id), stacks }))
    .filter((r): r is { def: RelicDef; stacks: number } => Boolean(r.def));
}

/** Compact relic row: icon + name + one-line effect */
export function relicRowHtml(def: RelicDef, lang: Lang, locked = false, stacks = 1): string {
  const name = locked ? '???' : `${resolveLocalizedText(def.name, lang)}${stacks > 1 ? ` ×${stacks}` : ''}`;
  const desc = locked ? (lang === 'zh' ? '尚未发现' : 'Undiscovered') : resolveLocalizedText(def.description, lang);
  return `<div class="rl-row ${locked ? 'r-locked' : RARITY_ROW[def.rarity]}">
    <span class="rl-icon-well sm w-${locked ? 'silver' : RARITY_TONE[def.rarity]}" style="width:30px;height:30px;position:relative;">${glyph(def.id, 1, locked ? 'rl-sprite-mystery' : '')}${stackBadge(stacks)}</span>
    <div class="rl-row-text">
      <span class="rl-row-name" style="color:${locked ? '#7a7260' : RARITY_NAME_COLOR[def.rarity]}">${name}</span>
      <span class="rl-row-desc">${desc}</span>
    </div>
  </div>`;
}

/** Relic icon chip with hover tooltip (name + effect) */
export function relicChipHtml(def: RelicDef, lang: Lang, stacks = 1): string {
  const name = `${resolveLocalizedText(def.name, lang)}${stacks > 1 ? ` ×${stacks}` : ''}`;
  const tip = `${name}\n${resolveLocalizedText(def.description, lang)}`;
  return `<span class="rl-icon-well w-${RARITY_TONE[def.rarity]}" style="width:30px;height:30px;border-width:3px;position:relative;" data-tip="${escapeAttr(tip)}">${glyph(def.id, 1)}${stackBadge(stacks)}</span>`;
}

export function buildConsoleStatusHtml(run: RunState, lang: Lang, playerNum: 1 | 2 = 1): string {
  const b = getPlayerBuild(run, playerNum);
  const zh = lang === 'zh';
  const tag = run.playerCount === 2 ? `<span class="rl-pbadge p${playerNum}">P${playerNum}</span>` : '';
  return `
    <div class="rl-status-strip">
      ${tag}${sprite('Tank', CHASSIS_TANK_SPRITE_COL[b.chassisId] ?? 0, 0.75)}
      <span class="rl-stat"><span class="rl-stat-lbl">${zh ? '车体' : 'HULL'}</span>${pips(b.hull, b.maxHull, 'hull')}</span>
      ${b.maxShield > 0 ? `<span class="rl-stat"><span class="rl-stat-lbl">${zh ? '护盾' : 'SH'}</span>${pips(b.maxShield, b.maxShield, 'shield')}</span>` : ''}
      <span class="rl-stat-sep"></span>
      <span class="rl-stat">${sprite('Flag', 0, 0.5)}${pips(run.flagHp, run.flagMaxHp, 'hull')}</span>
      <span class="rl-stat-sep"></span>
      <span class="rl-stat">${coin()}<span style="color:#fde047;font-weight:900">${b.gold}</span></span>
      <span class="rl-stat-sep"></span>
      <span class="rl-stat">${glyph(`gun_${b.mainGun}`, 1)}<span>${bmp(`L${b.mainLevel}`, 'Text2')}</span></span>
      <span class="rl-stat">${glyph(weaponGlyphKey(b.subWeapon), 1)}<span>${bmp(`L${b.subLevel}`, 'Text2')}</span><span class="rl-stat-lbl">×${b.specialAmmo}</span></span>
    </div>
  `;
}

// ---------- Sector map ----------

export const MAP_W = 316; // inner width of the map viewport (CSS px on the 640x480 grid, minus scrollbar)
export const MAP_ROW = 50; // vertical spacing between floors (leaves a visible gap for route lines)
export const MAP_PAD_TOP = 26;
export const MAP_PAD_BOT = 18;
const MAP_LEFT = 24; // keeps the floor-label gutter clear

export function mapColX(c: number): number {
  return Math.round(MAP_LEFT + 20 + c * ((MAP_W - MAP_LEFT - 40) / 4));
}

/** Draws pixel-art route lines (1px dotted for unexplored, 2px solid for travelled / available). */
export function drawMapLines(cv: HTMLCanvasElement, run: RunState, floorY: (f: number) => number, selectable: Set<string>, tick: number): void {
  const ctx = cv.getContext('2d');
  const map = run.sectorMap;
  if (!ctx || !map) return;
  ctx.clearRect(0, 0, cv.width, cv.height);
  const byId = new Map(map.nodes.map((n) => [n.id, n]));
  const plot = (x0: number, y0: number, x1: number, y1: number, color: string, size: number, dash: number, gap: number, phase: number) => {
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    let i = phase;
    ctx.fillStyle = color;
    for (let g = 0; g < 1000; g++) {
      if (gap === 0 || i % (dash + gap) < dash) ctx.fillRect(x0 - (size >> 1), y0 - (size >> 1), size, size);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
      i++;
    }
  };
  for (const n of map.nodes) {
    for (const nid of n.nextIds) {
      const next = byId.get(nid);
      if (!next) continue;
      const x0 = mapColX(n.col);
      const y0 = floorY(n.floor);
      const x1 = mapColX(next.col);
      const y1 = floorY(next.floor);
      const available = n.id === run.lastCompletedNodeId && selectable.has(next.id);
      const travelled = n.visited && next.visited;
      if (travelled) {
        plot(x0 + 1, y0 + 1, x1 + 1, y1 + 1, '#000', 2, 0, 0, 0);
        plot(x0, y0, x1, y1, '#a3e635', 2, 0, 0, 0);
      } else if (available) {
        plot(x0 + 1, y0 + 1, x1 + 1, y1 + 1, '#000', 2, 0, 0, 0);
        plot(x0, y0, x1, y1, '#fde047', 2, 4, 3, -tick);
      } else {
        plot(x0, y0, x1, y1, '#6c5e3b', 1, 2, 3, 0);
      }
    }
  }
}

export function renderLoadoutInspector(container: HTMLElement, run: RunState, lang: Lang, twoPlayers: boolean): void {
  const zh = lang === 'zh';
  const players = twoPlayers ? [run.players['1'], run.players['2']] : [run.players['1']];

  container.innerHTML = players
    .map((b) => {
      const c = getChassisDef(b.chassisId);
      const gun = getMainGunDef(b.mainGun);
      const relics = ownedRelics(b);
      const weaponRow = (iconHtml: string, name: string, slot: string, desc: string) => `
        <div class="rl-row r-weapon">
          ${iconHtml}
          <div class="rl-row-text">
            <span class="rl-row-name" style="color:#fde047">${name} <span style="color:#b3a57a;font-size:9px">${slot}</span></span>
            <span class="rl-row-desc">${desc}</span>
          </div>
        </div>`;
      return `
        <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
          ${sprite('Tank', CHASSIS_TANK_SPRITE_COL[b.chassisId] ?? 0, 1)}
          <span class="rl-jade-title">P${b.playerNum} · ${resolveLocalizedText(c.name, lang)}</span>
          <span class="rl-stat" style="margin-left:auto;"><span class="rl-stat-lbl">${zh ? '车体' : 'HULL'}</span>${pips(b.hull, b.maxHull, 'hull')}</span>
          ${b.maxShield > 0 ? `<span class="rl-stat"><span class="rl-stat-lbl">${zh ? '护盾' : 'SH'}</span>${pips(b.maxShield, b.maxShield, 'shield')}</span>` : ''}
        </div>
        <div class="rl-row-list" style="margin-bottom:4px;">
          ${weaponRow(glyph(`gun_${b.mainGun}`, 1), mainGunLabel(b, lang), `${zh ? '主炮' : 'MAIN'} · ${mainReloadLabel(run, b, lang)}`, resolveLocalizedText(gun.levels[b.mainLevel - 1], lang))}
          ${weaponRow(glyph(weaponGlyphKey(b.subWeapon), 1), subWeaponLabel(b, lang), zh ? '副武器' : 'SUB', resolveLocalizedText(getSubWeaponLevelText(b.subWeapon, b.subLevel), lang))}
        </div>
        <div class="rl-orange-bar"></div>
        <div class="rl-dossier-sec-title"><span>${zh ? '遗物' : 'RELICS'}</span><span class="rl-head-badge">${relics.length}</span></div>
        <div class="rl-row-list">${relics.map((r) => relicRowHtml(r.def, lang, false, r.stacks)).join('') || `<div class="rl-empty-slot">${zh ? '暂无遗物' : 'NONE'}</div>`}</div>
      `;
    })
    .join('<div class="rl-orange-bar" style="margin:8px 0;"></div>');
}

