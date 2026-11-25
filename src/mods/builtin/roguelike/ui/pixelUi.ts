/**
 * HTML builders for the Iron Protocol pixel UI: native sprite-sheet icons and bitmap-font text
 * rendered as CSS background slices (all sheets ship with real alpha, so no chroma keying needed).
 */
import type { Lang } from '../../../../i18n';
import { RL_GLYPH, RL_GLYPHS_SHEET, RL_NODES_SHEET, RL_NODE_ICON, SUB_WEAPON_GLYPH } from '../render/iconAtlas';
import type { NodeType, Rarity } from '../types';

interface SheetGeom {
  url: string;
  w: number;
  h: number;
  cell: number;
  cellH?: number;
  cols: number;
}

const SHEETS = {
  Tank: { url: './assets/sprites/Tank.png', w: 896, h: 256, cell: 32, cols: 28 },
  Cookie: { url: './assets/sprites/Cookie.png', w: 800, h: 32, cell: 32, cols: 25 },
  Flag: { url: './assets/sprites/Flag.png', w: 256, h: 96, cell: 32, cols: 8 },
  Text: { url: './assets/sprites/Text.png', w: 192, h: 216, cell: 12, cellH: 24, cols: 16 },
  RlGlyphs: { url: './assets/sprites/RlGlyphs.png', w: RL_GLYPHS_SHEET.width, h: RL_GLYPHS_SHEET.height, cell: 22, cols: RL_GLYPHS_SHEET.cols },
  RlNodes: { url: './assets/sprites/RlNodes.png', w: RL_NODES_SHEET.width, h: RL_NODES_SHEET.height, cell: 20, cols: RL_NODES_SHEET.cols },
} as const satisfies Record<string, SheetGeom>;

export type PixelSheet = keyof typeof SHEETS;

/** One sprite cell at an integer scale (1 = native 32px; 0.5 = 16px). */
export function sprite(sheet: PixelSheet, index: number, scale = 1, extraClass = '', cells = 1): string {
  const g: SheetGeom = SHEETS[sheet];
  const ch = g.cellH ?? g.cell;
  const col = index % g.cols;
  const row = Math.floor(index / g.cols);
  const w = g.cell * cells * scale;
  const h = ch * scale;
  return `<i class="rl-sprite ${extraClass}" style="display:block;width:${w}px;height:${h}px;background:url('${g.url}') ${-col * g.cell * scale}px ${-row * ch * scale}px / ${g.w * scale}px ${g.h * scale}px no-repeat;"></i>`;
}

/** Two-cell wide Text.png HUD icon (heart, >>>, bullets, aux cores, weapons...) */
export function textIcon(startIdx: number, scale = 1, extraClass = ''): string {
  return sprite('Text', startIdx, scale, extraClass, 2);
}

const FONT_GEOM = {
  Text: { w: 12, h: 24, cols: 16, count: 144 },
  Text2: { w: 8, h: 16, cols: 32, count: 128 },
  Text3: { w: 18, h: 36, cols: 32, count: 128 },
} as const;

export type BitmapFont = keyof typeof FONT_GEOM;

/** Native bitmap-font text (ASCII only); falls back to a styled span for other characters. */
export function bmp(text: string, font: BitmapFont = 'Text2', extraClass = ''): string {
  if (!/^[\x20-\x7e]*$/.test(text)) {
    return `<span class="${extraClass}">${text}</span>`;
  }
  const g = FONT_GEOM[font];
  let html = `<span class="rl-bmp rl-bmp-${font} ${extraClass}" aria-label="${text.replace(/"/g, '&quot;')}">`;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const idx = code < g.count ? code : 32;
    html += `<i style="background-position:${-(idx % g.cols) * g.w}px ${-Math.floor(idx / g.cols) * g.h}px"></i>`;
  }
  return `${html}</span>`;
}

/** Capsule pips (hull / shield / base), e.g. pips(3, 5, 'hull') */
export function pips(filled: number, total: number, kind: 'hull' | 'shield' | 'red'): string {
  let html = '<span class="rl-pips">';
  const n = Math.max(0, total);
  const low = kind === 'hull' && filled <= Math.max(1, Math.floor(total / 3));
  for (let i = 0; i < n; i++) {
    const cls = i < filled ? (low ? 'red' : kind) : 'empty';
    html += `<i class="rl-pip ${cls}"></i>`;
  }
  return `${html}</span>`;
}

export function coin(): string {
  return '<i class="rl-coin"></i>';
}

/** Card/frame tone per rarity */
export const RARITY_TONE: Readonly<Record<Rarity, 'silver' | 'blue' | 'gold' | 'red'>> = {
  common: 'silver',
  rare: 'blue',
  boss: 'gold',
  cursed: 'red',
};

export function rarityLabel(r: Rarity, lang: Lang): string {
  const zh = { common: '普通', rare: '稀有', boss: '首领', cursed: '诅咒' } as const;
  const en = { common: 'COMMON', rare: 'RARE', boss: 'BOSS', cursed: 'CURSED' } as const;
  return lang === 'zh' ? zh[r] : en[r];
}

export function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/** Hand-drawn 22px glyph (relic id, `gun_<MainGunId>`) or native `cookie_<CookieType>` glyph, shown inside a pixel icon well */
export function glyph(key: string, scale = 1, extraClass = ''): string {
  return sprite('RlGlyphs', RL_GLYPH[key] ?? 0, scale, extraClass);
}

/** Glyph key for a main gun (`gun_<id>`) or a sub-weapon (WeaponType) */
export function weaponGlyphKey(w: string | number): string {
  return typeof w === 'number' ? SUB_WEAPON_GLYPH[w] ?? 'sub_rapid' : `gun_${w}`;
}

/** Hand-drawn sector-map node glyph (RlNodes.png, 20px, frameless) */
export function nodeSprite(type: NodeType, scale = 1, extraClass = ''): string {
  return sprite('RlNodes', RL_NODE_ICON[type] ?? 0, scale, extraClass);
}
