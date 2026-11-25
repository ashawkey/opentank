/** Shared offer-card builders for the reward / shop / depot screens (see runScreens.ts) */
import { CookieType } from '../../../../data/constants';
import { describeOffer } from '../systems/lootSystem';
import type { DraftOption, PlayerBuildState, ShopStockItem } from '../types';
import { RARITY_TONE, glyph, rarityLabel, sprite, weaponGlyphKey } from './pixelUi';

/** Frameless glyph key (RlGlyphs.png) for any draft or shop offer */
function offerGlyphKey(build: PlayerBuildState, kind: DraftOption['kind'] | ShopStockItem['kind'], refId: string): string {
  switch (kind) {
    case 'relic':
      return refId;
    case 'upgrade':
      return refId === 'main' ? weaponGlyphKey(build.mainGun) : weaponGlyphKey(build.subWeapon);
    case 'main_swap':
      return `gun_${refId}`;
    case 'sub_swap':
      return weaponGlyphKey(Number(refId));
    case 'repair_hull':
      return 'repair_hull';
    case 'repair_base':
      return 'flag_auto_iron';
    default:
      return `cookie_${CookieType.Score2000}`;
  }
}

export function offerIconHtml(build: PlayerBuildState, kind: DraftOption['kind'] | ShopStockItem['kind'], refId: string, scale: number): string {
  if (kind === 'repair_base') return sprite('Flag', 0, scale);
  return glyph(offerGlyphKey(build, kind, refId), scale);
}

export type OfferTone = 'silver' | 'blue' | 'gold' | 'red' | 'jade';

function offerTone(kind: DraftOption['kind'] | ShopStockItem['kind'], rarity?: string): OfferTone {
  if (rarity) return RARITY_TONE[rarity as keyof typeof RARITY_TONE];
  if (kind === 'upgrade') return 'gold';
  if (kind === 'repair_hull' || kind === 'repair_base') return 'jade';
  return 'silver';
}

/**
 * Offer card body. `showcase` = large reward card (icon on top, centered), otherwise compact shop card.
 */
export function offerCardHtml(
  build: PlayerBuildState,
  kind: DraftOption['kind'] | ShopStockItem['kind'],
  refId: string,
  lang: 'en' | 'zh',
  footer: string,
  goldAmount = 0,
  showcase = false
): { html: string; tone: OfferTone } {
  const d = describeOffer(build, kind, refId, lang, goldAmount);
  const tone = offerTone(kind, d.rarity);
  const tag = d.rarity ? `${rarityLabel(d.rarity, lang)} · ${d.tag}` : d.tag;
  const titleCls = tone === 'silver' ? '' : `c-${tone}`;
  const iconHtml = (scale: number) => offerIconHtml(build, kind, refId, scale);
  if (showcase) {
    return {
      tone,
      html: `
        <div style="display:flex;flex-direction:column;align-items:center;gap:4px;text-align:center;">
          <span class="rl-icon-well lg w-${tone}" style="width:56px;height:56px;">${iconHtml(2)}</span>
          <span class="rl-card-title ${titleCls}" style="font-size:13px;white-space:normal;">${d.title}</span>
          <span class="rl-tag g-${tone}" style="align-self:center;">${tag}</span>
        </div>
        <div class="rl-orange-bar"></div>
        <div class="rl-card-desc" style="text-align:center;font-size:11.5px;">${d.desc}</div>
        ${footer}
      `,
    };
  }
  return {
    tone,
    html: `
      <div class="rl-card-top">
        <span class="rl-icon-well w-${tone}">${iconHtml(1)}</span>
        <div class="rl-card-head">
          <span class="rl-card-title ${titleCls}">${d.title}</span>
          <span class="rl-tag g-${tone}">${tag}</span>
        </div>
      </div>
      <div class="rl-card-desc">${d.desc}</div>
      ${footer}
    `,
  };
}

export const EVENT_ART = ['SI01.jpg', 'SI02.jpg', 'SI03.jpg', 'SI05.jpg', 'SI06.jpg', 'SI07.jpg', 'SI08.jpg', 'SI09.jpg'];

