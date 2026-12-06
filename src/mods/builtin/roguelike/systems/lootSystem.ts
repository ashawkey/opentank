import { AuxItem, CookieType, WeaponType } from '../../../../data/constants';
import type { TankEntity } from '../../../../engine/entities';
import type { GameEngine } from '../../../../engine/gameEngine';
import type { DelphiRng } from '../../../../engine/rng';
import type { LocalizedText } from '../../../modHost';
import { getChassisDef } from '../content/chassis';
import { RELICS, getRelicDef, getRelicMaxStacks } from '../content/relics';
import {
  MAIN_GUNS,
  SUB_ARC,
  SUB_FROST,
  SUB_LASER,
  SUB_MORTAR,
  SUB_WEAPONS,
  getMainGunDef,
  getSubWeaponLevelText,
  subAmmoBase,
} from '../content/weapons';
import { hasLiveNullifyElite } from './foeSystem';
import { computeEffectiveBuildStats } from '../core/statPipeline';
import {
  addGold,
  ammoCookieRefillFor,
  canGainRelic,
  canSwapSubWeapon,
  canUpgradeWeapon,
  getPlayerBuild,
  getRelicStacks,
  getWeaponLevel,
  grantRelicToBuild,
  hasRelic,
  MAX_SHIELD_LAYERS,
  maxAmmoFor,
  repairHull,
  switchMainGun,
  switchSubWeapon,
  syncBuildCapacities,
  upgradeWeapon,
} from '../state';
import { getBossBehavior } from '../content/bosses';
import { FIELD_EVENT_MAP } from '../content/events';
import { CRATE_COOKIE, openVaultCrate } from '../content/vaultCrates';
import { hasActLaw } from '../content/actLaws';
import { ACT_LAW_MAP, rerollNewestActLaw } from '../content/actLaws';
import { getActiveMarket } from '../content/markets';
import type {
  DraftOption,
  EventCtx,
  EventOutcome,
  FieldEventChoice,
  MainGunId,
  OfferKind,
  PlayerBuildState,
  Rarity,
  RelicDef,
  RunState,
  ShopStockItem,
  WeaponSlot,
} from '../types';

const WEAPON_NAMES: Readonly<Record<number, LocalizedText>> = {
  [WeaponType.Rapid]: { en: 'Rapid Gun', zh: '连发炮' },
  [WeaponType.Fire]: { en: 'Fire Gun', zh: '火焰弹' },
  [WeaponType.Armor]: { en: 'AP Gun', zh: '穿甲炮' },
  [WeaponType.Explose]: { en: 'Explose Gun', zh: '爆破弹' },
  [WeaponType.Mine]: { en: 'Mine', zh: '战术地雷' },
  6: { en: 'Mortar', zh: '迫击炮' },
  7: { en: 'Arc Gun', zh: '电弧炮' },
  8: { en: 'Frost Gun', zh: '冰霜炮' },
};

export const SHOP_PRICES = {
  common: 140,
  rare: 200,
  upgrade: 160,
  swap: 100,
  repairHull: 80,
  repairBase: 70,
  rerollBase: 40,
  rerollStep: 20,
  /** Intel Post: redraw the newest Act Law */
  rerollLaw: 90,
  /** Smuggler: cursed relics cost this % of the common price */
  cursedPct: 75,
} as const;
export const SHOP_REPAIR_HULL_AMOUNT = 2;
export const DRAFT_SKIP_GOLD = 15;

function pickWeighted<T>(items: T[], weights: number[], rng: DelphiRng): T {
  let total = 0;
  for (const w of weights) total += Math.max(1, w);
  let roll = rng.random(Math.max(1, total));
  for (let i = 0; i < items.length; i++) {
    roll -= Math.max(1, weights[i]);
    if (roll < 0) return items[i];
  }
  return items[items.length - 1];
}

function nameOf(text: LocalizedText, lang: 'en' | 'zh'): string {
  return typeof text === 'string' ? text : text[lang];
}

/** Relics that only function once the build has a matching prerequisite source */
const SHIELD_TRIGGER_RELICS: ReadonlySet<string> = new Set([
  'capacitive_breech',
  'recoil_barrier',
  'shield_discharge',
  'shield_regenerator',
  'momentum_barrier',
]);
const MINE_PREREQ_RELICS: ReadonlySet<string> = new Set(['mine_satchel', 'minefield_dividend']);
const RICOCHET_PREREQ_RELICS: ReadonlySet<string> = new Set(['rubber_shells', 'ricochet_seeker', 'splinter_ricochet']);
const FIRE_PREREQ_RELICS: ReadonlySet<string> = new Set(['ember_tracks', 'scorch_marker', 'pyro_detonator']);
/** Relics that only work with one sub-weapon mounted */
const SUB_PREREQ_RELICS: Readonly<Record<string, number>> = {
  mortar_battery: SUB_MORTAR,
  mortar_concussion: SUB_MORTAR,
  mortar_phosphorus: SUB_MORTAR,
  arc_superconductor: SUB_ARC,
  arc_capacitor: SUB_ARC,
  arc_static_field: SUB_ARC,
  frost_biting_cold: SUB_FROST,
  frost_shatter: SUB_FROST,
  frost_prism: SUB_FROST,
  laser_overcharge_cap: SUB_LASER,
  laser_quick_charge: SUB_LASER,
  laser_focus_lens: SUB_LASER,
  laser_prism_split: SUB_LASER,
};

function hasMineSource(b: PlayerBuildState): boolean {
  return (
    b.subWeapon === WeaponType.Mine ||
    hasRelic(b, 'sig_queen_crown') ||
    b.chassisId === 'sapper' ||
    hasRelic(b, 'trail_dispenser') ||
    hasRelic(b, 'mine_magnetizer') ||
    hasRelic(b, 'boss_minelord')
  );
}

function hasRicochetSource(b: PlayerBuildState): boolean {
  return b.mainGun === 'ricochet' || hasRelic(b, 'ricochet_alloy') || hasRelic(b, 'boss_pinball');
}

function hasFireSource(b: PlayerBuildState): boolean {
  return (
    b.subWeapon === WeaponType.Fire ||
    b.chassisId === 'pyromancer' ||
    hasRelic(b, 'incendiary_tip') ||
    hasRelic(b, 'boss_afterburner') ||
    hasRelic(b, 'sig_inferno_core')
  );
}

/**
 * Relics this build can still gain (new, or another stack below maxStacks).
 * Filters out co-op relics in solo runs, capped shield relics, and archetype-dependent relics
 * whose prerequisite (Shield / Mine / Ricochet / Fire) the build does not yet have.
 */
export function getEligibleRelics(build: PlayerBuildState, rarities: readonly Rarity[], run?: RunState): RelicDef[] {
  const shieldCapped = build.maxShield >= MAX_SHIELD_LAYERS;
  const hasShield = build.maxShield > 0;
  const hasMines = hasMineSource(build);
  const hasRicochet = hasRicochetSource(build);
  const hasFire = hasFireSource(build);
  const coop = run?.playerCount === 2;
  const excluded = getChassisDef(build.chassisId).excludeRelics ?? [];
  return RELICS.filter(
    (r) =>
      rarities.includes(r.rarity) &&
      !r.eventOnly &&
      canGainRelic(build, r.id) &&
      !excluded.includes(r.id) &&
      (!SUB_PREREQ_RELICS[r.id] || SUB_PREREQ_RELICS[r.id] === build.subWeapon) &&
      !(shieldCapped && r.modifiers?.maxShieldFlat) &&
      (hasShield || !SHIELD_TRIGGER_RELICS.has(r.id)) &&
      (hasMines || !MINE_PREREQ_RELICS.has(r.id)) &&
      (hasRicochet || !RICOCHET_PREREQ_RELICS.has(r.id)) &&
      (hasFire || !FIRE_PREREQ_RELICS.has(r.id)) &&
      (coop || !r.tags?.includes('coop'))
  );
}

/** Archetype tags of a build: owned relics + chassis + `gun:<mainGun>` */
export function getBuildTags(build: PlayerBuildState): Set<string> {
  const tags = new Set<string>([`gun:${build.mainGun}`, ...(getChassisDef(build.chassisId).tags ?? [])]);
  if (build.subWeapon === SUB_LASER) tags.add('sub:laser');
  for (const id of Object.keys(build.relics)) for (const t of getRelicDef(id)?.tags ?? []) tags.add(t);
  return tags;
}

/** Synergy: relics sharing an archetype tag with the build get +50% offer weight */
export const SYNERGY_WEIGHT_PCT = 50;

/**
 * Base offer weight by rarity, +50% on a tag synergy, halved for a gun-specific relic whose gun is not
 * mounted, then halved for every stack already owned
 */
export function relicWeight(build: PlayerBuildState, r: RelicDef, buildTags: ReadonlySet<string> = getBuildTags(build)): number {
  let base = r.rarity === 'common' ? 70 : r.rarity === 'rare' ? 30 : 20;
  if (r.tags?.some((t) => buildTags.has(t))) base = Math.floor((base * (100 + SYNERGY_WEIGHT_PCT)) / 100);
  if (r.requiresGun && r.requiresGun !== build.mainGun) base >>= 1;
  return Math.max(1, base >> getRelicStacks(build, r.id));
}

function pickRelic(build: PlayerBuildState, rarities: readonly Rarity[], exclude: Set<string>, rng: DelphiRng, run?: RunState): RelicDef | null {
  const pool = getEligibleRelics(build, rarities, run).filter((r) => !exclude.has(r.id));
  if (pool.length === 0) return null;
  const tags = getBuildTags(build);
  const pick = pickWeighted(pool, pool.map((r) => relicWeight(build, r, tags)), rng);
  exclude.add(pick.id);
  return pick;
}

function pickUpgradeSlot(
  build: PlayerBuildState,
  rng: DelphiRng,
  exclude?: ReadonlySet<string>
): WeaponSlot | null {
  const slots = (['main', 'sub'] as const).filter((s) => canUpgradeWeapon(build, s));
  if (slots.length === 0) return null;
  const fresh = exclude && exclude.size > 0 ? slots.filter((s) => !exclude.has(s)) : slots;
  const pool = fresh.length > 0 ? fresh : slots;
  return pool[rng.random(pool.length)];
}

/**
 * Chance (%) that a normal battle reward / shop offers a weapon refit. Refits are build-defining early
 * and mostly dead picks once a build has committed, so they fade out with depth and weapon investment.
 */
export function getSwapOfferPct(run: RunState, build: PlayerBuildState, shop: boolean): number {
  let pct = shop ? 40 : run.act === 1 && run.stats.floorsCleared < 4 ? 35 : 15;
  if (build.mainLevel >= 2 && build.subLevel >= 2) pct = Math.floor(pct / 2);
  return pct;
}

function pickSwap(
  build: PlayerBuildState,
  rng: DelphiRng,
  excludeMain?: ReadonlySet<string>,
  excludeSub?: ReadonlySet<string>
): { kind: OfferKind; refId: string } {
  // Bandolier locks the sub-weapon mount: refits are main-gun only
  if (rng.random(2) === 0 || !canSwapSubWeapon(build)) {
    const all = MAIN_GUNS.filter((g) => g.id !== build.mainGun);
    const fresh = excludeMain && excludeMain.size > 0 ? all.filter((g) => !excludeMain.has(g.id)) : all;
    const guns = fresh.length > 0 ? fresh : all;
    return { kind: 'main_swap', refId: guns[rng.random(guns.length)].id };
  }
  const all = SUB_WEAPONS.filter((w) => w !== build.subWeapon);
  const fresh = excludeSub && excludeSub.size > 0 ? all.filter((w) => !excludeSub.has(String(w))) : all;
  const subs = fresh.length > 0 ? fresh : all;
  return { kind: 'sub_swap', refId: String(subs[rng.random(subs.length)]) };
}

/**
 * Post-battle reward (pick 1 of 3):
 * - Boss: 3 Boss relics (the defeated boss's signature relic is always one of them).
 * - Vault relic crate (bonus draft): 2 Rare + 1 Common/Rare relic.
 * - Elite: 1 weapon upgrade + 2 Rare relics.
 * - Normal: 3 relics (Common-weighted), one slot sometimes a weapon refit (getSwapOfferPct);
 *   a perfect battle guarantees 1 Rare.
 */
export function generateDraftOptions(
  run: RunState,
  isBoss: boolean,
  isElite: boolean,
  rng: DelphiRng,
  playerNum: 1 | 2 = 1,
  isCrate = false,
  excludeOffers?: readonly DraftOption[]
): DraftOption[] {
  const build = getPlayerBuild(run, playerNum);
  const options: DraftOption[] = [];
  const ownUsed = new Set<string>();
  const used = new Set<string>();
  const excludeMain = new Set<string>();
  const excludeSub = new Set<string>();
  const excludeUpgrades = new Set<string>();
  if (excludeOffers) {
    for (const o of excludeOffers) {
      if (o.kind === 'relic') used.add(o.refId);
      else if (o.kind === 'main_swap') excludeMain.add(o.refId);
      else if (o.kind === 'sub_swap') excludeSub.add(o.refId);
      else if (o.kind === 'upgrade') excludeUpgrades.add(o.refId);
    }
  }
  const uid = () => `draft_${run.nextLocalId++}`;
  const pushRelic = (rarities: readonly Rarity[]) => {
    const r =
      pickRelic(build, rarities, used, rng, run) ??
      pickRelic(build, rarities, ownUsed, rng, run) ??
      pickRelic(build, ['common', 'rare'], used, rng, run) ??
      pickRelic(build, ['common', 'rare'], ownUsed, rng, run);
    if (r) {
      used.add(r.id);
      ownUsed.add(r.id);
      options.push({ uid: uid(), kind: 'relic', refId: r.id });
    } else {
      options.push({ uid: uid(), kind: 'gold_pack', refId: 'gold_pack', goldAmount: 40 });
    }
  };

  if (isBoss) {
    // The defeated boss's signature relic (if any, and still gainable) is always one of the three
    const sig = getBossBehavior(run.battleBossId).rewardRelic;
    if (sig && canGainRelic(build, sig) && !used.has(sig)) {
      used.add(sig);
      ownUsed.add(sig);
      options.push({ uid: uid(), kind: 'relic', refId: sig });
    }
    while (options.length < 3) pushRelic(['boss']);
    return options;
  }

  if (isCrate) {
    pushRelic(['rare']);
    pushRelic(['rare']);
    pushRelic(['common', 'rare']);
    return options;
  }

  if (isElite) {
    const slot = pickUpgradeSlot(build, rng, excludeUpgrades);
    if (slot) options.push({ uid: uid(), kind: 'upgrade', refId: slot });
    else pushRelic(['rare']);
    pushRelic(['rare']);
    pushRelic(['rare']);
    return options;
  }

  if (rng.random(100) < getSwapOfferPct(run, build, false)) {
    options.push({ uid: uid(), ...pickSwap(build, rng, excludeMain, excludeSub) });
  }
  pushRelic(run.battlePerfect ? ['rare'] : ['common', 'rare']);
  while (options.length < 3) pushRelic(['common', 'rare']);
  return options;
}

export function getShopPriceMult(run: RunState, build: PlayerBuildState): number {
  return (
    (run.protocol >= 2 ? 1.2 : 1) *
    (hasRelic(build, 'kinetic_penetrator') ? 1.25 : 1) *
    (hasRelic(build, 'boss_golden_idol') ? 1.2 : 1) *
    (hasRelic(build, 'cursed_greed_magnet') ? 1.3 : 1) *
    (hasRelic(build, 'quartermaster_seal') ? 0.85 : 1)
  );
}

/** Black-market relic slots (the Scavenger chassis gets two extra) */
export function getShopRelicSlots(build: PlayerBuildState): number {
  return build.chassisId === 'scavenger' ? 5 : 3;
}

export function generateShopStock(run: RunState, rng: DelphiRng, playerNum: 1 | 2 = 1): ShopStockItem[] {
  const build = getPlayerBuild(run, playerNum);
  const mult = getShopPriceMult(run, build);
  const price = (base: number) => Math.round((base * mult) / 5) * 5;
  const stock: ShopStockItem[] = [];
  const used = new Set<string>();
  const uid = () => `shop_${run.nextLocalId++}`;

  const pushRelic = (rarities: readonly Rarity[], pct = 100): boolean => {
    const r = pickRelic(build, rarities, used, rng, run);
    if (!r) return false;
    const base = SHOP_PRICES[r.rarity === 'rare' ? 'rare' : 'common'];
    stock.push({ uid: uid(), kind: 'relic', refId: r.id, price: price((base * pct) / 100), sold: false });
    return true;
  };
  const pushServices = () => {
    if (build.chassisId !== 'revenant') {
      stock.push({ uid: uid(), kind: 'repair_hull', refId: 'repair_hull', price: price(SHOP_PRICES.repairHull), sold: false });
    }
    stock.push({ uid: uid(), kind: 'repair_base', refId: 'repair_base', price: price(SHOP_PRICES.repairBase), sold: false });
  };

  const extraSlots = build.chassisId === 'scavenger' ? 2 : 0;

  switch (getActiveMarket(run).id) {
    case 'arms_dealer': {
      // No relics: every possible upgrade plus 2 main-gun and 2 sub-weapon refits (+2 extra for Scavenger)
      for (const s of ['main', 'sub'] as const) {
        if (canUpgradeWeapon(build, s)) stock.push({ uid: uid(), kind: 'upgrade', refId: s, price: price(SHOP_PRICES.upgrade), sold: false });
      }
      const mainCount = 2 + (canSwapSubWeapon(build) ? (extraSlots > 0 ? 1 : 0) : extraSlots);
      const guns = pickDistinct(MAIN_GUNS.filter((g) => g.id !== build.mainGun).map((g) => g.id), mainCount, rng);
      for (const g of guns) stock.push({ uid: uid(), kind: 'main_swap', refId: g, price: price(SHOP_PRICES.swap), sold: false });
      if (canSwapSubWeapon(build)) {
        const subs = pickDistinct(SUB_WEAPONS.filter((w) => w !== build.subWeapon), 2 + (extraSlots > 0 ? 1 : 0), rng);
        for (const w of subs) stock.push({ uid: uid(), kind: 'sub_swap', refId: String(w), price: price(SHOP_PRICES.swap), sold: false });
      }
      pushServices();
      return stock;
    }
    case 'smuggler': {
      for (let i = 0; i < 3 + extraSlots; i++) pushRelic(['common', 'rare']);
      pushRelic(['cursed'], SHOP_PRICES.cursedPct);
      pushServices();
      return stock;
    }
    case 'intel_post': {
      for (let i = 0; i < 1 + extraSlots; i++) pushRelic(['common', 'rare']);
      pushRelic(['rare']);
      pushServices();
      const newest = run.actLaws?.[run.actLaws.length - 1];
      if (newest) stock.push({ uid: uid(), kind: 'reroll_law', refId: newest, price: price(SHOP_PRICES.rerollLaw), sold: false });
      return stock;
    }
    case 'black_market':
      break;
  }

  const relicSlots = getShopRelicSlots(build);
  for (let i = 0; i < relicSlots; i++) {
    if (!pushRelic(i === relicSlots - 1 ? ['rare'] : ['common', 'rare'])) break;
  }

  const slot = pickUpgradeSlot(build, rng);
  if (slot) stock.push({ uid: uid(), kind: 'upgrade', refId: slot, price: price(SHOP_PRICES.upgrade), sold: false });

  if (rng.random(100) < getSwapOfferPct(run, build, true)) {
    stock.push({ uid: uid(), ...pickSwap(build, rng), price: price(SHOP_PRICES.swap), sold: false });
  }

  pushServices();
  return stock;
}

const isShopServiceItem = (item: ShopStockItem): boolean =>
  item.kind === 'repair_hull' || item.kind === 'repair_base' || item.kind === 'reroll_law';

/** True if at least one non-service shelf item is still unsold and can be rerolled */
export function canRerollShopStock(stock: readonly ShopStockItem[] | null | undefined): boolean {
  return !!stock && stock.some((item) => !item.sold && !isShopServiceItem(item));
}

/**
 * Rerolls only the remaining unsold shelf items in `currentStock`.
 * Sold items stay sold (never restocked), and service slots keep their state.
 */
export function rerollShopStock(
  run: RunState,
  currentStock: readonly ShopStockItem[],
  rng: DelphiRng,
  playerNum: 1 | 2 = 1
): ShopStockItem[] {
  const build = getPlayerBuild(run, playerNum);
  const marketId = getActiveMarket(run).id;
  const mult = getShopPriceMult(run, build);
  const price = (base: number) => Math.round((base * mult) / 5) * 5;
  const uid = () => `shop_${run.nextLocalId++}`;

  const usedRelics = new Set<string>();
  const usedMainSwaps = new Set<string>();
  const usedSubSwaps = new Set<string>();

  // Identify the last non-cursed relic slot (guaranteed rare in black_market / intel_post)
  let lastNormalRelicIdx = -1;
  for (let i = 0; i < currentStock.length; i++) {
    const it = currentStock[i];
    if (it.kind === 'relic' && getRelicDef(it.refId)?.rarity !== 'cursed') lastNormalRelicIdx = i;
  }

  return currentStock.map((item, idx): ShopStockItem => {
    if (item.sold) return item;
    if (isShopServiceItem(item)) {
      const basePrice =
        item.kind === 'repair_hull'
          ? SHOP_PRICES.repairHull
          : item.kind === 'repair_base'
            ? SHOP_PRICES.repairBase
            : SHOP_PRICES.rerollLaw;
      return { ...item, price: price(basePrice) };
    }

    if (item.kind === 'relic') {
      const isCursed = getRelicDef(item.refId)?.rarity === 'cursed';
      const rarities: readonly Rarity[] = isCursed
        ? ['cursed']
        : (marketId === 'black_market' || marketId === 'intel_post') && idx === lastNormalRelicIdx
          ? ['rare']
          : ['common', 'rare'];
      const pct = isCursed ? SHOP_PRICES.cursedPct : 100;
      // Prefer a different relic than the one currently in this slot when alternatives exist
      const tryUsed = new Set(usedRelics);
      tryUsed.add(item.refId);
      let picked = pickRelic(build, rarities, tryUsed, rng, run);
      if (picked) {
        usedRelics.add(picked.id);
      } else {
        picked = pickRelic(build, rarities, usedRelics, rng, run);
      }
      if (!picked) return item;
      const base = SHOP_PRICES[picked.rarity === 'rare' ? 'rare' : 'common'];
      return { uid: uid(), kind: 'relic', refId: picked.id, price: price((base * pct) / 100), sold: false };
    }

    if (item.kind === 'upgrade') {
      if (marketId === 'arms_dealer') {
        return { ...item, price: price(SHOP_PRICES.upgrade) };
      }
      const slot = pickUpgradeSlot(build, rng);
      if (!slot) return { ...item, price: price(SHOP_PRICES.upgrade) };
      return { uid: uid(), kind: 'upgrade', refId: slot, price: price(SHOP_PRICES.upgrade), sold: false };
    }

    if (item.kind === 'main_swap' || item.kind === 'sub_swap') {
      if (marketId === 'black_market') {
        const swapped = pickSwap(build, rng);
        return { uid: uid(), ...swapped, price: price(SHOP_PRICES.swap), sold: false };
      }
      if (item.kind === 'main_swap') {
        const pool = MAIN_GUNS.filter((g) => g.id !== build.mainGun && !usedMainSwaps.has(g.id)).map((g) => g.id);
        const fresh = pool.filter((g) => g !== item.refId);
        const pick = pickDistinct(fresh.length > 0 ? fresh : pool, 1, rng)[0];
        if (!pick) return { ...item, price: price(SHOP_PRICES.swap) };
        usedMainSwaps.add(pick);
        return { uid: uid(), kind: 'main_swap', refId: pick, price: price(SHOP_PRICES.swap), sold: false };
      }
      if (canSwapSubWeapon(build)) {
        const pool = SUB_WEAPONS.filter((w) => w !== build.subWeapon && !usedSubSwaps.has(String(w))).map(String);
        const fresh = pool.filter((w) => w !== item.refId);
        const pick = pickDistinct(fresh.length > 0 ? fresh : pool, 1, rng)[0];
        if (pick) {
          usedSubSwaps.add(pick);
          return { uid: uid(), kind: 'sub_swap', refId: pick, price: price(SHOP_PRICES.swap), sold: false };
        }
      }
      return { ...item, price: price(SHOP_PRICES.swap) };
    }

    return item;
  });
}

/**
 * Applies a draft / shop offer to the build. Returns false if it cannot be applied.
 * 'reroll_law' needs `rng`.
 */
export function applyOffer(
  run: RunState,
  build: PlayerBuildState,
  kind: DraftOption['kind'] | ShopStockItem['kind'],
  refId: string,
  goldAmount = 0,
  rng?: DelphiRng
): boolean {
  switch (kind) {
    case 'relic':
      return grantRelicToBuild(build, refId, true, run);
    case 'upgrade':
      return upgradeWeapon(build, refId as WeaponSlot);
    case 'main_swap':
      switchMainGun(build, refId as MainGunId);
      run.stats.weaponSwaps = (run.stats.weaponSwaps ?? 0) + 1;
      return true;
    case 'sub_swap': {
      const ok = switchSubWeapon(build, Number(refId) as WeaponType);
      if (ok) run.stats.weaponSwaps = (run.stats.weaponSwaps ?? 0) + 1;
      return ok;
    }
    case 'repair_hull':
      if (build.chassisId === 'revenant') return false;
      return repairHull(build, SHOP_REPAIR_HULL_AMOUNT) > 0;
    case 'repair_base':
      if (run.flagHp >= run.flagMaxHp) return false;
      run.flagHp += 1;
      return true;
    case 'gold_pack':
      addGold(run, build.playerNum, goldAmount);
      return true;
    case 'reroll_law':
      return !!rng && rerollNewestActLaw(run, rng);
  }
  return false;
}

/** Formats a relic's effect at `stacks` (1 = base description; 2+ = exact combined effect at that stack count) */
export function describeRelicAtStack(def: RelicDef, stacks: number, lang: 'en' | 'zh'): string {
  const s = Math.max(1, stacks);
  if (s <= 1) return nameOf(def.description, lang);
  const zh = lang === 'zh';
  const ord = (n: number) => (n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);
  switch (def.id) {
    case 'reactive_armor':
      return zh ? `车体上限 +${s}。` : `Max Hull +${s}.`;
    case 'turbo_tracks':
      return zh ? `移动速度 +${20 * s}%。` : `Move speed +${20 * s}%.`;
    case 'high_velocity':
      return zh ? `炮弹飞行速度 +${30 * s}%。` : `Shell speed +${30 * s}%.`;
    case 'extended_barrel':
      return zh ? `主炮射程 +${35 * s}%，弹速 +${20 * s}%。` : `Main cannon range +${35 * s}% and shell speed +${20 * s}%.`;
    case 'quick_breech':
      return zh ? `主炮换弹时间 -${25 * s}%。` : `Main cannon magazine reload -${25 * s}%.`;
    case 'ammo_scavenger': {
      const lo = s === 2 ? 4 : 3;
      const hi = s === 2 ? 10 : 8;
      return zh
        ? `击杀会积累弹药：每 ${lo}~${hi} 次击杀回复 1 发副武器弹药（范围型副炮需求更高）。`
        : `Kills bank ammo: ${lo}-${hi} kills return 1 sub-weapon round, crowd-clearing subs need more.`;
    }
    case 'scrap_magnet':
      return zh ? `金币磁吸范围 +${100 * s}%。` : `Gold pickup radius +${100 * s}%.`;
    case 'repair_nanites':
      return zh ? `完美战斗（车体与基地无损）后修复 ${s} 点车体。` : `After a perfect battle, repair ${s} Hull.`;
    case 'tactical_blueprint':
      return zh ? `每次战后奖励可多刷新 ${s} 次。` : `+${s} rerolls on every battle reward.`;
    case 'bounty_ledger':
      return zh ? `红色坦克掉落 ${s + 1} 倍金币。` : `Red tanks drop ${s + 1}x Gold.`;
    case 'medic_beacon':
      return zh
        ? `敌军掉落黄心（+1 车体）的概率由 5% 提升至 ${5 + 5 * s}%。`
        : `Enemy Heart drop chance 5% → ${5 + 5 * s}%.`;
    case 'ricochet_alloy':
      return zh ? `主炮炮弹撞墙后多反弹 ${s} 次。` : `Main cannon shells bounce off walls ${s} more times.`;
    case 'extended_mag':
      return zh ? `副武器弹药上限 +${50 * s}%。` : `Sub-weapon max ammo +${50 * s}%.`;
    case 'scrap_crane':
      return zh ? `每场战斗胜利额外获得 ${15 * s} 金币。` : `Each won battle pays +${15 * s} Gold.`;
    case 'field_toolkit':
      return zh ? `修理厂维修额外修复 ${s} 点车体。` : `Depot repairs restore +${s} Hull.`;
    case 'pressure_chamber':
      return zh ? `每第 3 次主炮射击伤害 +${s}（可贯穿）。` : `Every 3rd main cannon shot deals +${s} damage (pierces).`;
    case 'hunter_protocol':
      return zh ? `对精英与首领的命中伤害 +${s}。` : `Hits on Elites and Bosses deal +${s} damage.`;
    case 'capacitor_cell':
      return zh ? `护盾上限 +${s}（每场战斗开始时充满）。` : `Max Shield +${s}.`;
    case 'shield_regenerator': {
      const sec = Math.max(2, 8 - 2 * (s - 1));
      return zh ? `静止且连续 ${sec} 秒未受伤时，恢复 1 层护盾。` : `After standing still ${sec}s without damage, recharge 1 Shield.`;
    }
    case 'cryo_capacitor':
      return zh ? `电磁冻结掉率翻倍，且冻结时间延长 ${3 * s} 秒。` : `EMP Freeze drops twice as often and lasts ${3 * s}s longer.`;
    case 'shockwave_amplifier':
      return zh
        ? `全屏震荡掉率翻倍，伤害 +${3 * s}（无视首领单次伤限）。`
        : `Shockwave drops twice as often and deals +${3 * s} damage (ignores the Boss cap).`;
    case 'aegis_extender':
      return zh ? `无敌头盔掉率翻倍，且无敌时间延长 ${3 * s} 秒。` : `Aegis drops twice as often and lasts ${3 * s}s longer.`;
    case 'shrapnel_pierce':
      return zh ? '副武器击杀时向四个方向射出 4 发破片。' : 'Sub-weapon kills fire 4 shrapnel shots in all directions.';
    case 'static_sniper':
      return zh ? `静止 1 秒后，下一次命中伤害 +${2 * s}。` : `After standing still 1s, your next hit deals +${2 * s} damage.`;
    case 'mine_magnetizer': {
      const every = Math.max(2, 5 - (s - 1));
      return zh ? `每第 ${every} 次击杀在残骸处留下一枚地雷。` : `Every ${ord(every)} kill leaves a mine on the wreck.`;
    }
    case 'salvage_plating':
      return zh ? `击杀精英时修复 ${s} 点车体。` : `Killing an Elite repairs ${s} Hull.`;
    case 'double_tap':
      return zh ? '每第 3 次主炮射击会在 0.12 秒后再追加一轮。' : 'Every 3rd main cannon shot fires again 0.12s later.';
    case 'sabot_rounds':
      return zh ? `主炮弹速 +${60 * s}%，射程 +${30 * s}%。` : `Main cannon shell speed +${60 * s}% and range +${30 * s}%.`;
    case 'aux_memory_sea':
      return zh ? `抵挡 ${s} 次致命伤害，随后此核心碎裂。` : `Survive ${s} fatal hits, then this core shatters.`;
    case 'extended_drum':
      return zh ? `主炮弹匣 +${2 * s} 发。` : `Main cannon magazine +${2 * s} rounds.`;
    case 'first_round':
      return zh ? `换弹后的第一发伤害 +${s}（可贯穿）。` : `The first round after a reload deals +${s} damage (pierces).`;
    case 'mine_satchel':
      return zh ? `副武器为战术地雷时，弹药上限 +${100 * s}%。` : `With Mines as your sub-weapon, max ammo +${100 * s}%.`;
    case 'coin_purse':
      return zh ? `金币收益 +${15 * s}%。` : `Gold +${15 * s}%.`;
    case 'sandbag_wall':
      return zh ? `基地耐久上限 +${s}。` : `Base max HP +${s}.`;
    case 'streak_banner':
      return zh ? `连杀计时延长 ${50 * s}%。` : `Your combo timer lasts ${50 * s}% longer.`;
    case 'spare_parts':
      return zh ? `拾取黄心时额外修复 ${s} 点车体。` : `Hearts repair +${s} more Hull.`;
    case 'twin_linkage':
      return zh ? `装备双联主炮时，主炮弹匣 +${s} 发。` : `With the Twin Cannon mounted, magazine +${s} rounds.`;
    case 'choke_bore':
      return zh ? `装备霰弹主炮时，主炮射程 +${35 * s}%。` : `With the Scatter Cannon, main cannon range +${35 * s}%.`;
    case 'cooling_jacket':
      return zh ? `装备转轮机炮时，弹速与射程 +${25 * s}%。` : `With the Gatling Cannon, shell speed and range +${25 * s}%.`;
    case 'buddy_beacon':
      return zh ? `队友每次击杀时，你获得 ${3 * s} 金币。` : `When your partner gets a kill, gain ${3 * s} Gold.`;
    case 'run_and_gun':
      return zh ? `移动中主炮射击间隔 -${20 * s}%。` : `While moving, fire interval -${20 * s}%.`;
    case 'shell_recycler':
      return zh
        ? `主炮射击会积累副武器弹药：每 6~12 发回复 ${s} 发（范围型副炮需求更高）。`
        : `Main cannon shots bank sub-weapon ammo: 6-12 shots return ${s} rounds, crowd-clearing subs need more.`;
    case 'field_medic_kit':
      return zh ? `每场战斗胜利后，队友修复 ${s} 点车体。` : `After each won battle, your partner repairs ${s} Hull.`;
    case 'courier_beacon':
      return zh ? `每次奇遇结算后获得 +${15 * s} 金币。` : `After each field event, gain +${15 * s} Gold.`;
    case 'field_rations':
      return zh ? `每次奇遇结算后修复 ${s} 点车体。` : `After each field event, repair ${s} Hull.`;
    default:
      return nameOf(def.description, lang);
  }
}

/** Human-readable title + one-line description for any offer */
export function describeOffer(
  build: PlayerBuildState,
  kind: DraftOption['kind'] | ShopStockItem['kind'],
  refId: string,
  lang: 'en' | 'zh',
  goldAmount = 0
): { title: string; desc: string; tag: string; rarity?: Rarity } {
  const zh = lang === 'zh';
  switch (kind) {
    case 'relic': {
      const def = getRelicDef(refId);
      const owned = getRelicStacks(build, refId);
      const next = owned + 1;
      const desc = def ? describeRelicAtStack(def, next, lang) : '';
      const baseTitle = def ? nameOf(def.name, lang) : refId;
      return {
        title: owned > 0 ? `${baseTitle} ×${next}` : baseTitle,
        desc,
        tag: zh ? '遗物' : 'RELIC',
        rarity: def?.rarity,
      };
    }
    case 'upgrade': {
      const slot = refId as WeaponSlot;
      const next = getWeaponLevel(build, slot) + 1;
      const weaponName = slot === 'main' ? nameOf(getMainGunDef(build.mainGun).name, lang) : nameOf(WEAPON_NAMES[build.subWeapon] ?? SUB_NAME_FALLBACK, lang);
      const lvText =
        slot === 'main'
          ? getMainGunDef(build.mainGun).levels[Math.min(2, next - 1)]
          : getSubWeaponLevelText(build.subWeapon, next);
      return {
        title: `${weaponName} → Lv${next}`,
        desc: nameOf(lvText, lang),
        tag: zh ? (slot === 'main' ? '主炮升级' : '副武器升级') : slot === 'main' ? 'MAIN UPGRADE' : 'SUB UPGRADE',
      };
    }
    case 'main_swap': {
      const def = getMainGunDef(refId as MainGunId);
      return {
        title: `${nameOf(def.name, lang)} Lv${build.mainLevel}`,
        desc: nameOf(def.levels[build.mainLevel - 1], lang),
        tag: zh ? '主炮换装' : 'MAIN REFIT',
      };
    }
    case 'sub_swap': {
      const w = Number(refId) as WeaponType;
      return {
        title: `${nameOf(WEAPON_NAMES[w] ?? SUB_NAME_FALLBACK, lang)} Lv${build.subLevel}`,
        desc: nameOf(getSubWeaponLevelText(w, build.subLevel), lang),
        tag: zh ? '副武器换装' : 'SUB REFIT',
      };
    }
    case 'repair_hull':
      return {
        title: zh ? '战地维修' : 'Field Repair',
        desc: zh ? `修复 ${SHOP_REPAIR_HULL_AMOUNT} 点车体。` : `Repair ${SHOP_REPAIR_HULL_AMOUNT} Hull.`,
        tag: zh ? '维修服务' : 'REPAIR',
      };
    case 'repair_base':
      return {
        title: zh ? '基地抢修' : 'Base Repair',
        desc: zh ? '修复 1 点基地耐久。' : 'Repair 1 Base HP.',
        tag: zh ? '维修服务' : 'REPAIR',
      };
    case 'gold_pack':
      return {
        title: `+${goldAmount}G`,
        desc: zh ? '领取一箱废铁金币。' : 'Claim a crate of Scrap Gold.',
        tag: zh ? '金币' : 'GOLD',
      };
    case 'reroll_law': {
      const law = ACT_LAW_MAP[refId as keyof typeof ACT_LAW_MAP];
      const name = law ? nameOf(law.name, lang) : refId;
      return {
        title: zh ? '重抽战区法则' : 'Redraw Act Law',
        desc: zh ? `把本战区的「${name}」换成另一条法则。` : `Replace this Act's ${name} with a different law.`,
        tag: zh ? '情报' : 'INTEL',
      };
    }
  }
  return { title: refId, desc: '', tag: '' };
}

export function spawnScrapCoin(run: RunState, x: number, y: number, value: number, owner: 0 | 1 | 2 = 0): void {
  run.coins.push({ id: run.nextLocalId++, owner, x, y, value, ageMs: 0, lifeMs: 14000 });
}

export function updateScrapCoins(engine: GameEngine, run: RunState, dt: number): void {
  const playerTanks = engine.tanks.filter((t) => t.isPlayer && !t.dead && t.spawnAnimMs <= 0);
  const dtSec = dt / 1000;

  for (let i = run.coins.length - 1; i >= 0; i--) {
    const coin = run.coins[i];
    coin.ageMs += dt;
    if (coin.ageMs >= coin.lifeMs) {
      run.coins.splice(i, 1);
      continue;
    }

    let nearest: TankEntity | null = null;
    let bestDist = Infinity;

    for (const pt of playerTanks) {
      if (coin.owner !== 0 && pt.playerNum !== coin.owner) continue;
      const b = getPlayerBuild(run, pt.playerNum as 1 | 2);
      const stats = computeEffectiveBuildStats(run, b, engine, pt);
      const d = Math.hypot(pt.x + 16 - coin.x, pt.y + 16 - coin.y);
      if (d <= stats.magnetRadiusPx && d < bestDist) {
        bestDist = d;
        nearest = pt;
      }
    }

    if (nearest) {
      const speed = 230;
      const dx = nearest.x + 16 - coin.x;
      const dy = nearest.y + 16 - coin.y;
      const len = Math.max(1, bestDist);
      coin.x += (dx / len) * speed * dtSec;
      coin.y += (dy / len) * speed * dtSec;

      if (bestDist <= 22) {
        const b = getPlayerBuild(run, nearest.playerNum as 1 | 2);
        const stats = computeEffectiveBuildStats(run, b, engine, nearest);
        const gained = Math.max(1, Math.round(coin.value * stats.goldMult));
        addGold(run, b.playerNum, gained);
        engine.spawnFloatingText(`+${gained}G`, coin.x - 10, coin.y - 10, 'Text2');
        engine.playSfx('GetCookie');
        run.coins.splice(i, 1);
      }
    }
  }
}

export const HEART_DROP_PCT = 5;
/** Medic Beacon: +5% Heart drop chance per stack */
export const HEART_DROP_RELIC_PCT = 5;
/** Hull repaired by a yellow Heart (enemy drop) / a hidden treasure cache */
export const HEART_HEAL = 1;
export const TREASURE_HEAL = 2;

export interface DropBoosts {
  /** Cryo Capacitor / Aegis Extender / Shockwave Amplifier: that cookie drops twice as often */
  cryo?: boolean;
  aegis?: boolean;
  shockwave?: boolean;
  /** No tactical cookie (Freeze / Aegis / Shockwave) may drop (kills during a Shockwave / EMP Freeze) */
  noTactical?: boolean;
}

/** Tactical cookies: the only drops that can snowball a fight */
export const TACTICAL_COOKIES: ReadonlySet<CookieType> = new Set([CookieType.HoldEnemy, CookieType.Helmet, CookieType.Bomb]);
/** Kills during a Shockwave / EMP Freeze cannot drop tactical cookies for this long (cuts drop chains) */
export const TACTICAL_LOCK_MS = 1500;

/**
 * Battlefield drop table: a rare yellow Heart (+1 Hull), otherwise gold, ammo and tactical tools.
 * Tactical tools total ~13% (was 22%); each matching relic doubles its own cookie's rate.
 */
export function rollRoguelikeDrop(rng: DelphiRng, heartPct = HEART_DROP_PCT, boosts?: DropBoosts): CookieType {
  if (rng.random(100) < heartPct) return CookieType.ArmorUp;
  const noTac = !!boosts?.noTactical;
  const wHold = noTac ? 0 : boosts?.cryo ? 12 : 6;
  const wHelm = noTac ? 0 : boosts?.aegis ? 10 : 5;
  const wBomb = noTac ? 0 : boosts?.shockwave ? 4 : 2;
  const wGuard = 6;
  const wCaisson = 22;
  const wGoldHi = 10;
  const wGoldLo = Math.max(10, 100 - (wHold + wHelm + wBomb + wGuard + wCaisson + wGoldHi));
  const total = wGoldLo + wGoldHi + wCaisson + wHold + wHelm + wGuard + wBomb;
  let r = rng.random(total);
  if ((r -= wGoldLo) < 0) return CookieType.Score500;
  if ((r -= wGoldHi) < 0) return CookieType.Score1000;
  if ((r -= wCaisson) < 0) return CookieType.Caisson;
  if ((r -= wHold) < 0) return CookieType.HoldEnemy;
  if ((r -= wHelm) < 0) return CookieType.Helmet;
  if ((r -= wGuard) < 0) return CookieType.FlagGuard;
  return CookieType.Bomb;
}

/**
 * Cookies that have a Roguelike pickup effect matching their icon. Every other cookie (vanilla
 * aux cores, Speed/Power Up from enemy hit-strips, weapon crates) is rewritten or removed on spawn.
 */
const ROGUELIKE_COOKIES: ReadonlySet<CookieType> = new Set([
  CookieType.Score200,
  CookieType.Score500,
  CookieType.Score1000,
  CookieType.Score2000,
  CookieType.ArmorUp,
  CookieType.Helmet,
  CookieType.FlagGuard,
  CookieType.HoldEnemy,
  CookieType.Bomb,
  CookieType.MaxSpeedPower,
  CookieType.MaxCaissonArmor,
  CookieType.Caisson,
]);

/** Maps any spawning cookie to a legal Roguelike cookie, or null to drop it */
export function sanitizeRoguelikeCookie(run: RunState, cookie: CookieType): CookieType | null {
  if (cookie >= CookieType.WeaponRapid && cookie <= CookieType.WeaponMine) return CookieType.Caisson;
  // No base to fortify on flagless nodes: pay out gold instead
  if (cookie === CookieType.FlagGuard && run.battleNoFlag) return CookieType.Score1000;
  return ROGUELIKE_COOKIES.has(cookie) ? cookie : null;
}

export const HELMET_MS = 8000;
export const HOLD_ENEMY_MS = 8000;
export const BOMB_DAMAGE = 4;
/** Aegis Extender / Cryo Capacitor: +3s per stack; Shockwave Amplifier: +3 damage per stack */
export const PICKUP_RELIC_BONUS_MS = 3000;
export const BOMB_RELIC_BONUS_DAMAGE = 3;

/** True while a Shockwave pickup is dealing damage (lets Shockwave Amplifier bypass Boss per-hit cap) */
export let isShockwaveDamageActive = false;

/**
 * Battlefield cookie handler (both Player AND Enemy pickups).
 * Only yellow Hearts and hidden treasure caches repair Hull: Hull is the run's key resource.
 */
export function handleRoguelikeCookiePickup(
  engine: GameEngine,
  run: RunState,
  tank: TankEntity,
  cookie: CookieType
): boolean {
  engine.playSfx('GetCookie');

  if (tank.isPlayer) {
    const build = getPlayerBuild(run, tank.playerNum as 1 | 2);
    const stats = computeEffectiveBuildStats(run, build, engine, tank);
    const giveGold = (base: number) => {
      const gained = Math.round(base * stats.goldMult);
      addGold(run, build.playerNum, gained);
      return gained;
    };
    const addAmmo = (amount: number) => {
      tank.specialAmmo = Math.min(maxAmmoFor(build.subWeapon, build), tank.specialAmmo + amount);
      build.specialAmmo = tank.specialAmmo;
    };
    const heal = (amount: number) => {
      build.hull = tank.armor;
      const healed = repairHull(build, amount);
      tank.armor = build.hull;
      return healed;
    };

    if (hasActLaw(run, 'supply_embargo')) {
      giveGold(4);
    }
    switch (cookie) {
      case CookieType.Score200:
      case CookieType.Score500:
      case CookieType.Score1000:
      case CookieType.Score2000: {
        const base =
          cookie === CookieType.Score2000 ? 20 : cookie === CookieType.Score1000 ? 12 : cookie === CookieType.Score500 ? 8 : 5;
        engine.spawnFloatingText(`+${giveGold(base)}G`, tank.x, tank.y - 12, 'Text2');
        break;
      }
      case CookieType.ArmorUp: {
        // Spare Parts Crate: +1 per stack; Rusted Hull (cursed) & live Nullify elites block Heart repairs
        const blocked = hasRelic(build, 'cursed_rusted_hull') || hasLiveNullifyElite(engine, run);
        const healed = blocked ? 0 : heal(HEART_HEAL + getRelicStacks(build, 'spare_parts'));
        if (healed > 0) {
          engine.spawnFloatingText(`+${healed} HULL`, tank.x, tank.y - 12, 'Text2', {
            kind: 'localized',
            en: `+${healed} HULL`,
            zh: `+${healed} 车体`,
          });
        } else {
          engine.spawnFloatingText(`+${giveGold(8)}G`, tank.x, tank.y - 12, 'Text2');
        }
        break;
      }
      case CookieType.Helmet: {
        const invulnMs = Math.round(
          (HELMET_MS + getRelicStacks(build, 'aegis_extender') * PICKUP_RELIC_BONUS_MS) * (hasActLaw(run, 'electronic_war') ? 0.5 : 1)
        );
        tank.invulnMs = Math.max(tank.invulnMs, invulnMs);
        const sec = invulnMs / 1000;
        engine.spawnFloatingText(`AEGIS ${sec}s`, tank.x, tank.y - 12, 'Text2', {
          kind: 'localized',
          en: `AEGIS ${sec}s`,
          zh: `无敌 ${sec}秒`,
        });
        break;
      }
      case CookieType.HoldEnemy: {
        const holdMs = Math.round(
          (HOLD_ENEMY_MS + getRelicStacks(build, 'cryo_capacitor') * PICKUP_RELIC_BONUS_MS) * (hasActLaw(run, 'electronic_war') ? 0.5 : 1)
        );
        engine.holdEnemyMs = Math.max(engine.holdEnemyMs, holdMs);
        run.tacticalLockMs = Math.max(run.tacticalLockMs ?? 0, holdMs + TACTICAL_LOCK_MS);
        const sec = holdMs / 1000;
        engine.spawnFloatingText(`EMP FREEZE ${sec}s`, tank.x, tank.y - 12, 'Text2', {
          kind: 'localized',
          en: `EMP FREEZE ${sec}s`,
          zh: `电磁冻结 ${sec}秒`,
        });
        break;
      }
      case CookieType.Bomb: {
        // Damage to all active enemies (Shockwave Amplifier bypasses Boss per-hit cap)
        const dmg = BOMB_DAMAGE + getRelicStacks(build, 'shockwave_amplifier') * BOMB_RELIC_BONUS_DAMAGE;
        // Kills by the Shockwave itself (and right after) cannot drop more tactical cookies: no bomb chains
        run.tacticalLockMs = Math.max(run.tacticalLockMs ?? 0, TACTICAL_LOCK_MS);
        isShockwaveDamageActive = true;
        try {
          for (const e of engine.tanks.slice()) {
            if (!e.isPlayer && !e.dead && e.spawnAnimMs <= 0) {
              // Elites take reduced shockwave damage
              const isElite = run.elites.some((em) => em.tankId === e.id);
              engine.damageTank(e, isElite ? Math.max(2, Math.ceil(dmg / 2)) : dmg, tank.team, tank.id, true);
            }
          }
        } finally {
          isShockwaveDamageActive = false;
        }
        for (const b of engine.bullets) {
          if (b.team === 0) b.dead = true;
        }
        engine.playSfx('ExploseMine1');
        engine.spawnFloatingText('SHOCKWAVE!', tank.x, tank.y - 14, 'Text', {
          kind: 'localized',
          en: 'SHOCKWAVE!',
          zh: '轨道震荡!',
        });
        break;
      }
      case CookieType.FlagGuard: {
        if (run.battleNoFlag) {
          engine.spawnFloatingText(`+${giveGold(15)}G`, tank.x, tank.y - 12, 'Text2');
        } else {
          engine.guardFlag(false);
          engine.spawnFloatingText('BASE FORTIFY', tank.x, tank.y - 12, 'Text2', {
            kind: 'localized',
            en: 'BASE FORTIFY',
            zh: '基地加固',
          });
        }
        break;
      }
      case CookieType.MaxSpeedPower:
      case CookieType.MaxCaissonArmor: {
        // Special vault crates (relic / cursed / weapon...) are tracked by cookie id
        if (cookie === CRATE_COOKIE && openVaultCrate(engine, run, tank)) break;
        // Virtual subs (Mortar / Arc / Frost) are not in the vanilla WEAPONS table
        addAmmo(subAmmoBase(build.subWeapon));
        const gained = giveGold(40);
        const healed = heal(TREASURE_HEAL);
        const en = healed > 0 ? `VAULT CACHE +${gained}G +${healed} HULL` : `VAULT CACHE +${gained}G`;
        const zh = healed > 0 ? `金库秘宝 +${gained}G +${healed}车体` : `金库秘宝 +${gained}G`;
        engine.spawnFloatingText(en, tank.x - 16, tank.y - 14, 'Text', { kind: 'localized', en, zh });
        break;
      }
      default: {
        // Caisson -> sub-weapon ammo (other cookies never spawn: see sanitizeRoguelikeCookie)
        const refill = ammoCookieRefillFor(build.subWeapon);
        addAmmo(refill);
        engine.spawnFloatingText(`+${refill} AMMO`, tank.x, tank.y - 12, 'Text2', {
          kind: 'localized',
          en: `+${refill} AMMO`,
          zh: `弹药 +${refill}`,
        });
        break;
      }
    }
    tank.invulnMs = Math.max(tank.invulnMs, 300);
    return true;
  }

  // ENEMY PICKUPS (fair but punishing: grab drops before they do!)
  switch (cookie) {
    case CookieType.Bomb:
      for (const e of engine.tanks) {
        if (!e.isPlayer && !e.dead) e.speedLvl = Math.min(4, e.speedLvl + 1);
      }
      engine.spawnFloatingText('ENEMY FRENZY!', tank.x, tank.y - 12, 'Text2', {
        kind: 'localized',
        en: 'ENEMY FRENZY!',
        zh: '敌军狂暴!',
      });
      break;
    case CookieType.HoldEnemy:
      engine.holdPlayerMs = Math.max(engine.holdPlayerMs, 2500);
      engine.spawnFloatingText('JAMMED 2.5s!', tank.x, tank.y - 12, 'Text2', {
        kind: 'localized',
        en: 'JAMMED 2.5s!',
        zh: '电磁干扰 2.5秒!',
      });
      break;
    case CookieType.Helmet:
      tank.auxItem = AuxItem.ShieldOfMoon;
      tank.invulnMs = Math.max(tank.invulnMs, 2000);
      engine.spawnFloatingText('ENEMY SHIELD!', tank.x, tank.y - 12, 'Text2', {
        kind: 'localized',
        en: 'ENEMY SHIELD!',
        zh: '敌军护盾!',
      });
      break;
    default:
      tank.armor = Math.min(tank.maxArmor + 3, tank.armor + 2);
      tank.isRed = true;
      engine.spawnFloatingText('ENEMY BUFFED!', tank.x, tank.y - 12, 'Text2', {
        kind: 'localized',
        en: 'ENEMY BUFFED!',
        zh: '敌军强化!',
      });
      break;
  }
  return true;
}

type Outcome = EventOutcome;

/** Max-Hull costs may not push a player below this many Max Hull */
export const MIN_MAX_HULL_AFTER_COST = 2;

/** Why an event choice is unavailable to this player, or null when it can be picked */
export function getEventChoiceBlock(b: PlayerBuildState, choice: FieldEventChoice, run?: RunState): Outcome | null {
  if (choice.maxHullCost && b.maxHull - choice.maxHullCost < MIN_MAX_HULL_AFTER_COST) {
    return { en: `Needs Max Hull ≥ ${choice.maxHullCost + MIN_MAX_HULL_AFTER_COST}.`, zh: `车体上限需 ≥ ${choice.maxHullCost + MIN_MAX_HULL_AFTER_COST}。` };
  }
  if (choice.grantsShield) {
    if (hasRelic(b, 'cursed_berserk_engine')) return { en: 'Shields are forbidden.', zh: '当前无法拥有护盾。' };
    if (b.maxShield >= MAX_SHIELD_LAYERS) return { en: `Shield already at ${MAX_SHIELD_LAYERS} layers.`, zh: `护盾已达 ${MAX_SHIELD_LAYERS} 层上限。` };
  }
  if (choice.requires && run) return choice.requires(b, run);
  return null;
}

/** Builds the helper context event choice resolvers use (see EventCtx) */
export function createEventCtx(run: RunState, rng: DelphiRng, playerNum: 1 | 2): EventCtx {
  const b = getPlayerBuild(run, playerNum);
  const gainGold = (n: number) => addGold(run, playerNum, n);
  const randomRelic = (rarities: readonly Rarity[], extraEn = '', extraZh = ''): Outcome => {
    const pool = getEligibleRelics(b, rarities, run);
    if (pool.length === 0) {
      gainGold(50);
      return { en: `Nothing left to find — +50G.${extraEn}`, zh: `一无所获，折算 +50G。${extraZh}` };
    }
    const tags = getBuildTags(b);
    return relicOutcome(pickWeighted(pool, pool.map((r) => relicWeight(b, r, tags)), rng).id, extraEn, extraZh);
  };
  /** Grants the relic (or another stack); a maxed unique relic becomes a random one of the same rarity */
  const relicOutcome = (id: string, extraEn = '', extraZh = ''): Outcome => {
    const def = getRelicDef(id)!;
    if (!grantRelicToBuild(b, id, true, run)) {
      const alt = randomRelic([def.rarity], extraEn, extraZh);
      return { en: `${nameOf(def.name, 'en')} is maxed — ${alt.en}`, zh: `【${nameOf(def.name, 'zh')}】已达上限，改为：${alt.zh}` };
    }
    const stacks = getRelicStacks(b, id);
    const stackEn = stacks > 1 ? ` (x${stacks})` : '';
    const stackZh = stacks > 1 ? `（${stacks} 层）` : '';
    return { en: `Gained ${nameOf(def.name, 'en')}${stackEn}!${extraEn}`, zh: `获得遗物【${nameOf(def.name, 'zh')}】${stackZh}！${extraZh}` };
  };
  const upgradeOutcome = (slot: WeaponSlot | null, extraEn = '', extraZh = ''): Outcome => {
    if (!slot || !upgradeWeapon(b, slot)) {
      gainGold(60);
      return { en: `Weapons already maxed — +60G.${extraEn}`, zh: `武器已满级，折算 +60G。${extraZh}` };
    }
    const lvl = getWeaponLevel(b, slot);
    return slot === 'main'
      ? { en: `Main cannon upgraded to Lv${lvl}!${extraEn}`, zh: `主炮升级至 Lv${lvl}！${extraZh}` }
      : { en: `Sub-weapon upgraded to Lv${lvl}!${extraEn}`, zh: `副武器升级至 Lv${lvl}！${extraZh}` };
  };
  return {
    run,
    build: b,
    playerNum,
    rng,
    gainGold,
    loseHull: (n) => {
      b.hull = Math.max(1, b.hull - n);
    },
    loseMaxHull: (n) => {
      b.hullMaxBonus -= n;
      syncBuildCapacities(b);
    },
    gainMaxHull: (n) => {
      b.hullMaxBonus += n;
      syncBuildCapacities(b);
      repairHull(b, n);
    },
    repair: (n) => repairHull(b, n),
    pay: (cost) => {
      if (b.gold < cost) return false;
      b.gold -= cost;
      return true;
    },
    noGold: (cost) => ({ en: `Not enough Gold (need ${cost}G).`, zh: `金币不足 ${cost}G。` }),
    randomRelic,
    relicOutcome,
    upgradeOutcome,
    lowestUpgradeSlot: () => {
      const slots = (['main', 'sub'] as const).filter((s) => canUpgradeWeapon(b, s));
      if (slots.length === 0) return null;
      return slots.reduce((a, s) => (getWeaponLevel(b, s) < getWeaponLevel(b, a) ? s : a));
    },
    refillAmmo: () => {
      b.specialAmmo = maxAmmoFor(b.subWeapon, b);
    },
    addShieldLayer: () => {
      b.shieldMaxBonus = (b.shieldMaxBonus ?? 0) + 1;
      syncBuildCapacities(b);
      b.shield = b.maxShield;
    },
    getFlag: (key) => run.eventFlags?.[key] ?? 0,
    setFlag: (key, value) => {
      run.eventFlags = { ...(run.eventFlags ?? {}), [key]: value };
    },
  };
}

/** Runs after any field-event choice: event-exclusive relics owned *before* the event trigger now. */
function applyPostEventRelics(run: RunState, playerNum: 1 | 2, before: ReadonlySet<string>): EventOutcome[] {
  const b = getPlayerBuild(run, playerNum);
  const out: EventOutcome[] = [];
  const beacon = before.has('courier_beacon') ? getRelicStacks(b, 'courier_beacon') : 0;
  if (beacon > 0) {
    const gold = 15 * beacon;
    addGold(run, playerNum, gold);
    out.push({ en: `Courier Beacon: +${gold}G.`, zh: `信使信标：+${gold}G。` });
  }
  const rations = before.has('field_rations') ? getRelicStacks(b, 'field_rations') : 0;
  if (rations > 0) {
    const healed = repairHull(b, rations);
    if (healed > 0) out.push({ en: `Field Rations: +${healed} Hull.`, zh: `野战口粮：修复 ${healed} 车体。` });
  }
  if (before.has('cursed_magpie_ledger') && hasRelic(b, 'cursed_magpie_ledger')) {
    b.hull = Math.max(1, b.hull - 1);
    out.push({ en: 'Magpie Ledger: -1 Hull.', zh: '贪财账本：-1 车体。' });
  }
  return out;
}

export function resolveFieldEventChoice(
  run: RunState,
  eventId: string,
  choiceId: string,
  rng: DelphiRng,
  playerNum: 1 | 2 = 1
): Outcome {
  const choice = FIELD_EVENT_MAP[eventId]?.choices.find((c) => c.id === choiceId);
  if (!choice) return { en: 'Moved onward.', zh: '继续前进。' };
  const before = new Set(Object.keys(getPlayerBuild(run, playerNum).relics));
  const base = choice.resolve(createEventCtx(run, rng, playerNum));
  const extra = applyPostEventRelics(run, playerNum, before);
  if (extra.length === 0) return base;
  return {
    en: `${base.en} ${extra.map((e) => e.en).join(' ')}`,
    zh: `${base.zh}${extra.map((e) => e.zh).join('')}`,
  };
}

/** Up to `count` distinct entries of `items`, in draw order (one rng call per pick) */
export function pickDistinct<T>(items: readonly T[], count: number, rng: DelphiRng): T[] {
  const pool = items.slice();
  const out: T[] = [];
  while (out.length < count && pool.length > 0) out.push(pool.splice(rng.random(pool.length), 1)[0]);
  return out;
}

/** describeOffer fallback for sub-weapons without an entry in WEAPON_NAMES (virtual subs 6..8) */
export const SUB_NAME_FALLBACK: LocalizedText = { en: 'Sub-weapon', zh: '副武器' };
