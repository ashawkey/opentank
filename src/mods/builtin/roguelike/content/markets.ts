import type { DelphiRng } from '../../../../engine/rng';
import type { LocalizedText } from '../../../modHost';
import type { MarketVariantId, RunState } from '../types';

/**
 * Black Market variants. Like vault variants, the variant is drawn with the sector map and stored in
 * the shop node's `envTag`, so the map tooltip shows it before the player commits to the route.
 * Stock per variant: systems/lootSystem.ts `generateShopStock`.
 */
export interface MarketVariantDef {
  id: MarketVariantId;
  name: LocalizedText;
  /** One-line description (map tooltip + shop header) */
  blurb: LocalizedText;
  /** Accent color for the shop header / map label */
  color: string;
  /** Relative draw weight */
  weight: number;
  /** Earliest Act this variant can appear in (default 1) */
  minAct?: number;
}

/** Append-only (draws index into the filtered list) */
export const MARKET_VARIANTS: readonly MarketVariantDef[] = [
  {
    id: 'black_market',
    name: { en: 'Black Market', zh: '战地黑市' },
    blurb: { en: 'Relics, a weapon refit and repairs.', zh: '出售遗物、武器改装与维修服务。' },
    color: '#e7a3fb',
    weight: 50,
  },
  {
    id: 'arms_dealer',
    name: { en: 'Arms Dealer', zh: '军火商' },
    blurb: { en: 'Weapon upgrades and refits only — no relics.', zh: '只卖武器升级与主副武器换装，没有遗物。' },
    color: '#f2bc3e',
    weight: 20,
  },
  {
    id: 'smuggler',
    name: { en: 'Smuggler', zh: '走私贩' },
    blurb: {
      en: 'Standard relics and repairs, plus one half-price cursed relic.',
      zh: '以常规遗物与维修为主，附带 1 件半价诅咒遗物。',
    },
    color: '#f87171',
    weight: 15,
  },
  {
    id: 'intel_post',
    name: { en: 'Intel Post', zh: '情报站' },
    blurb: { en: 'A few relics, and gold buys a redraw of the newest Act Law.', zh: '少量遗物；花金币可以重抽最新的一条战区法则。' },
    color: '#7dd3fc',
    weight: 15,
    // Act 1 has no Act Laws to redraw
    minAct: 2,
  },
];

export const MARKET_VARIANT_MAP: Readonly<Record<MarketVariantId, MarketVariantDef>> = Object.fromEntries(
  MARKET_VARIANTS.map((v) => [v.id, v])
) as Record<MarketVariantId, MarketVariantDef>;

export function getMarketVariant(id?: string | null): MarketVariantDef {
  return (id && MARKET_VARIANT_MAP[id as MarketVariantId]) || MARKET_VARIANT_MAP.black_market;
}

/** Variant of the shop node the run is currently on (Black Market for old saves / outside shops) */
export function getActiveMarket(run: RunState): MarketVariantDef {
  const node = run.sectorMap?.nodes.find((n) => n.id === run.currentNodeId);
  return getMarketVariant(node?.type === 'shop' ? node.envTag : null);
}

/** One weighted draw (exactly one rng call) */
export function drawMarketVariant(act: number, rng: DelphiRng): MarketVariantId {
  const pool = MARKET_VARIANTS.filter((v) => (v.minAct ?? 1) <= act);
  let total = 0;
  for (const v of pool) total += v.weight;
  let roll = rng.random(total);
  for (const v of pool) {
    roll -= v.weight;
    if (roll < 0) return v.id;
  }
  return pool[pool.length - 1].id;
}
