import { describe, expect, it } from 'vitest';
import { WeaponType } from '../../data/constants';
import { DelphiRng } from '../../engine/rng';
import { ACT_LAWS } from '../builtin/roguelike/content/actLaws';
import { CHASSIS_LIST } from '../builtin/roguelike/content/chassis';
import { MARKET_VARIANTS, drawMarketVariant, getActiveMarket } from '../builtin/roguelike/content/markets';
import { RELICS, getRelicDef } from '../builtin/roguelike/content/relics';
import { SUB_MORTAR, subAmmoBase } from '../builtin/roguelike/content/weapons';
import { advanceToNextAct, generateSectorMap } from '../builtin/roguelike/core/runDirector';
import { createFreshRunState, grantRelicToBuild, maxAmmoFor } from '../builtin/roguelike/state';
import {
  DEPOT_BASE_REPAIR,
  DEPOT_CHOICES,
  DEPOT_SUPPLY_GOLD,
  applyDepotChoice,
  describeDepotChoice,
  getDepotChoices,
  getDepotRepairAmount,
} from '../builtin/roguelike/systems/depotSystem';
import {
  SHOP_PRICES,
  applyOffer,
  canRerollShopStock,
  describeOffer,
  generateDraftOptions,
  generateShopStock,
  getShopPriceMult,
  rerollShopStock,
} from '../builtin/roguelike/systems/lootSystem';
import { canSwapSub } from '../builtin/roguelike/content/events/helpers';
import type { MarketVariantId, RunState } from '../builtin/roguelike/types';

/** Puts the run on a shop node of the given market variant */
function atMarket(run: RunState, variant: MarketVariantId): RunState {
  run.sectorMap = {
    act: run.act,
    floors: 12,
    nodes: [{ id: 'shop', act: run.act, floor: 3, col: 2, type: 'shop', nextIds: [], visited: false, envTag: variant }],
  };
  run.currentNodeId = 'shop';
  return run;
}

function maxedRun(): RunState {
  const run = createFreshRunState('vanguard', 0);
  const b = run.players['1'];
  b.mainLevel = 3;
  b.subLevel = 3;
  b.hull = b.maxHull;
  b.specialAmmo = maxAmmoFor(b.subWeapon as WeaponType, b);
  run.flagHp = run.flagMaxHp;
  return run;
}

describe('Repair Depot (campfire style)', () => {
  it('usually offers the six simple actions; a fully maxed build still gets Resupply', () => {
    const run = maxedRun();
    expect(getDepotChoices(run, 1)).toEqual(['supply']);
    const b = run.players['1'];
    b.specialAmmo = 0;
    const gold = b.gold;
    expect(applyDepotChoice(run, 1, 'supply', new DelphiRng(1))).toBe(true);
    expect(b.gold).toBe(gold + DEPOT_SUPPLY_GOLD);
    expect(b.specialAmmo).toBe(0); // Resupply is gold only; ammo has its own card

    // Random builds: never empty, always in table order, always includes supply
    const rng = new DelphiRng(77);
    for (let i = 0; i < 300; i++) {
      const chassis = CHASSIS_LIST[rng.random(CHASSIS_LIST.length)].id;
      const r = createFreshRunState(chassis, rng.random(11));
      const rb = r.players['1'];
      rb.mainLevel = 1 + rng.random(3);
      rb.subLevel = 1 + rng.random(3);
      for (let k = rng.random(6); k > 0; k--) grantRelicToBuild(rb, RELICS[rng.random(RELICS.length)].id, true, r);
      rb.hull = 1 + rng.random(rb.maxHull);
      rb.specialAmmo = rng.random(maxAmmoFor(rb.subWeapon as WeaponType, rb) + 1);
      r.flagHp = 1 + rng.random(r.flagMaxHp);
      const choices = getDepotChoices(r, 1);
      expect(choices.length).toBeGreaterThanOrEqual(1);
      expect(choices).toContain('supply');
      expect(choices).toEqual(DEPOT_CHOICES.filter((c) => choices.includes(c)));
      for (const c of choices) {
        const d = describeDepotChoice(r, 1, c, 'zh');
        expect(d.title.length).toBeGreaterThan(0);
        expect(describeDepotChoice(r, 1, c, 'en').desc.length).toBeGreaterThan(0);
      }
      // Every listed choice applies; unlisted ones are refused
      for (const c of DEPOT_CHOICES) {
        const copy = JSON.parse(JSON.stringify(r)) as RunState;
        expect(applyDepotChoice(copy, 1, c, new DelphiRng(i))).toBe(choices.includes(c));
      }
    }
  });

  it('applies each choice correctly', () => {
    const rng = new DelphiRng(3);
    // heal: flat repair, no ammo refill
    let run = createFreshRunState('vanguard', 0);
    let b = run.players['1'];
    b.hull = 1;
    b.specialAmmo = 0;
    expect(getDepotChoices(run, 1)).toContain('heal');
    applyDepotChoice(run, 1, 'heal', rng);
    expect(b.hull).toBe(Math.min(b.maxHull, 1 + getDepotRepairAmount(run, 1)));
    expect(b.specialAmmo).toBe(0);
    // no heal with Chrono-Trigger Core
    grantRelicToBuild(b, 'boss_hyper_overclock', true, run);
    b.hull = 1;
    expect(getDepotChoices(run, 1)).not.toContain('heal');

    // upgrades: main / sub +1, hidden at Lv3
    run = createFreshRunState('vanguard', 0);
    b = run.players['1'];
    expect(applyDepotChoice(run, 1, 'main', rng)).toBe(true);
    expect(b.mainLevel).toBe(2);
    expect(applyDepotChoice(run, 1, 'sub', rng)).toBe(true);
    expect(b.subLevel).toBe(2);
    b.mainLevel = 3;
    b.subLevel = 3;
    expect(getDepotChoices(run, 1)).not.toContain('main');
    expect(getDepotChoices(run, 1)).not.toContain('sub');

    // refill: full sub-weapon ammo, hidden once full
    b.specialAmmo = 0;
    expect(getDepotChoices(run, 1)).toContain('refill');
    expect(applyDepotChoice(run, 1, 'refill', rng)).toBe(true);
    expect(b.specialAmmo).toBe(maxAmmoFor(b.subWeapon as WeaponType, b));
    expect(getDepotChoices(run, 1)).not.toContain('refill');

    // base: +2, clamped to max
    const beforeBase = Math.max(0, run.flagMaxHp - DEPOT_BASE_REPAIR - 1);
    run.flagHp = beforeBase;
    expect(applyDepotChoice(run, 1, 'base', rng)).toBe(true);
    expect(run.flagHp).toBe(Math.min(run.flagMaxHp, beforeBase + DEPOT_BASE_REPAIR));
    run.flagHp = run.flagMaxHp - 1;
    expect(applyDepotChoice(run, 1, 'base', rng)).toBe(true);
    expect(run.flagHp).toBe(run.flagMaxHp);
    expect(getDepotChoices(run, 1)).not.toContain('base');

    // supply: +80 Gold only
    b.specialAmmo = 0;
    const gold = b.gold;
    expect(applyDepotChoice(run, 1, 'supply', rng)).toBe(true);
    expect(b.gold).toBe(gold + DEPOT_SUPPLY_GOLD);
    expect(b.specialAmmo).toBe(0);
  });
});

describe('Black Market variants', () => {
  it('draws variants deterministically with Intel Post only from Act 2', () => {
    const rng = new DelphiRng(9);
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) expect(drawMarketVariant(1, rng)).not.toBe('intel_post');
    for (let i = 0; i < 400; i++) seen.add(drawMarketVariant(2, rng));
    expect([...seen].sort()).toEqual(MARKET_VARIANTS.map((v) => v.id).sort());
    expect(getActiveMarket(createFreshRunState('vanguard', 0)).id).toBe('black_market');
  });

  it('generates valid, deterministic stock for every variant', () => {
    for (const v of MARKET_VARIANTS) {
      for (let seed = 0; seed < 40; seed++) {
        const mk = () => {
          const run = atMarket(createFreshRunState('sapper', seed % 5), v.id);
          run.act = 2;
          run.actLaws = ['steel_tide'];
          grantRelicToBuild(run.players['1'], 'spare_parts', true, run);
          grantRelicToBuild(run.players['1'], 'coin_purse', true, run);
          return run;
        };
        const a = mk();
        const b = mk();
        const stock = generateShopStock(a, new DelphiRng(seed));
        expect(generateShopStock(b, new DelphiRng(seed))).toEqual(stock);
        expect(new Set(stock.map((s) => s.uid)).size).toBe(stock.length);
        expect(stock.every((s) => s.price > 0 && !s.sold)).toBe(true);
        expect(stock.filter((s) => s.kind === 'repair_hull' || s.kind === 'repair_base').length).toBe(2);
        for (const s of stock) {
          expect(describeOffer(a.players['1'], s.kind, s.refId, 'zh').title.length).toBeGreaterThan(0);
        }
        const relics = stock.filter((s) => s.kind === 'relic').map((s) => getRelicDef(s.refId)!);
        const build = a.players['1'];
        if (v.id === 'black_market') {
          expect(relics.length).toBe(3);
          expect(relics.every((r) => r.rarity !== 'cursed')).toBe(true);
        } else if (v.id === 'arms_dealer') {
          expect(relics.length).toBe(0);
          expect(stock.filter((s) => s.kind === 'upgrade').map((s) => s.refId)).toEqual(['main', 'sub']);
          const mains = stock.filter((s) => s.kind === 'main_swap').map((s) => s.refId);
          const subs = stock.filter((s) => s.kind === 'sub_swap').map((s) => s.refId);
          expect(new Set(mains).size).toBe(2);
          expect(new Set(subs).size).toBe(2);
          expect(mains).not.toContain(build.mainGun);
          expect(subs).not.toContain(String(build.subWeapon));
        } else if (v.id === 'smuggler') {
          expect(relics.filter((r) => r.rarity === 'cursed').length).toBe(1);
          expect(relics.filter((r) => r.rarity === 'common' || r.rarity === 'rare').length).toBe(3);
          expect(stock.length).toBe(6);
          for (const s of stock.filter((s) => s.kind === 'relic' && getRelicDef(s.refId)!.rarity === 'cursed')) {
            expect(s.price).toBe(Math.round((SHOP_PRICES.common * 0.75 * getShopPriceMult(a, build)) / 5) * 5);
          }
        } else {
          expect(relics.length).toBe(2);
          expect(relics.some((r) => r.rarity === 'rare')).toBe(true);
          expect(stock.filter((s) => s.kind === 'reroll_law').length).toBe(1);
        }
      }
    }
    // Intel Post without laws: no reroll offer
    const noLaw = atMarket(createFreshRunState('vanguard', 0), 'intel_post');
    expect(generateShopStock(noLaw, new DelphiRng(1)).some((s) => s.kind === 'reroll_law')).toBe(false);
  });

  it('Intel Post rerolls the newest Act Law', () => {
    const intel = atMarket(createFreshRunState('vanguard', 0), 'intel_post');
    intel.actLaws = [ACT_LAWS[0].id];
    expect(applyOffer(intel, intel.players['1'], 'reroll_law', ACT_LAWS[0].id)).toBe(false); // needs rng
    expect(applyOffer(intel, intel.players['1'], 'reroll_law', ACT_LAWS[0].id, 0, new DelphiRng(2))).toBe(true);
    expect(intel.actLaws).toHaveLength(1);
    expect(intel.actLaws![0]).not.toBe(ACT_LAWS[0].id);
  });

  it('rerollShopStock only refreshes remaining unsold shelf items and never restocks sold slots', () => {
    const run = atMarket(createFreshRunState('vanguard', 0), 'black_market');
    const stock = generateShopStock(run, new DelphiRng(11));
    expect(canRerollShopStock(stock)).toBe(true);

    // Buy the first relic and field repair
    const boughtRelic = stock.find((s) => s.kind === 'relic')!;
    const boughtRepair = stock.find((s) => s.kind === 'repair_hull')!;
    boughtRelic.sold = true;
    boughtRepair.sold = true;

    const rerolled = rerollShopStock(run, stock, new DelphiRng(29));
    expect(rerolled).toHaveLength(stock.length);
    // Sold slots remain sold with identical uid/refId
    const keptRelic = rerolled.find((s) => s.uid === boughtRelic.uid)!;
    const keptRepair = rerolled.find((s) => s.uid === boughtRepair.uid)!;
    expect(keptRelic.sold).toBe(true);
    expect(keptRelic.refId).toBe(boughtRelic.refId);
    expect(keptRepair.sold).toBe(true);

    // Remaining unsold relics are freshly rolled and distinct
    const unsoldRelics = rerolled.filter((s) => s.kind === 'relic' && !s.sold);
    expect(unsoldRelics).toHaveLength(2);
    expect(new Set(unsoldRelics.map((s) => s.refId)).size).toBe(2);
    // Unsold repair_base stays unsold
    expect(rerolled.find((s) => s.kind === 'repair_base')!.sold).toBe(false);

    // Once all non-service shelf items are sold, reroll is unavailable even if services remain
    for (const s of rerolled) {
      if (s.kind !== 'repair_hull' && s.kind !== 'repair_base' && s.kind !== 'reroll_law') s.sold = true;
    }
    expect(canRerollShopStock(rerolled)).toBe(false);
  });
});

describe('Sub-weapon refits', () => {
  it('a refit comes with the new gun base load, and never takes carried ammo away', () => {
    const run = createFreshRunState('vanguard', 0);
    const b = run.players['1'];

    // Dry refit: the new sub arrives with its own base ammo
    b.specialAmmo = 0;
    expect(applyOffer(run, b, 'sub_swap', String(SUB_MORTAR))).toBe(true);
    expect(b.subWeapon).toBe(SUB_MORTAR);
    expect(b.specialAmmo).toBe(subAmmoBase(SUB_MORTAR));

    // Surplus is kept: refitting never loses rounds you already carry
    b.specialAmmo = subAmmoBase(SUB_MORTAR) + 6;
    applyOffer(run, b, 'sub_swap', String(WeaponType.Armor));
    expect(b.subWeapon).toBe(WeaponType.Armor);
    expect(b.specialAmmo).toBe(subAmmoBase(SUB_MORTAR) + 6);
  });

  it('Bandolier is a boss relic that locks the sub-weapon mount', () => {
    const run = createFreshRunState('vanguard', 0);
    const b = run.players['1'];
    expect(getRelicDef('bandolier')?.rarity).toBe('boss');
    expect(canSwapSub(b, run)).toBeNull(); // unlocked without the relic

    // Sanity: the same draft seeds do offer sub refits to an unlocked build
    const draftsSub = () =>
      Array.from({ length: 80 }, (_, i) => generateDraftOptions(run, false, false, new DelphiRng(900 + i))).some((opts) =>
        opts.some((o) => o.kind === 'sub_swap')
      );
    expect(draftsSub()).toBe(true);

    grantRelicToBuild(b, 'bandolier');
    expect(canSwapSub(b, run)).not.toBeNull();

    const before = b.subWeapon;
    const ammo = b.specialAmmo;
    expect(applyOffer(run, b, 'sub_swap', String(SUB_MORTAR))).toBe(false);
    expect(b.subWeapon).toBe(before);
    expect(b.specialAmmo).toBe(ammo);

    // No sub refits from drafts or the Arms Dealer any more (main-gun refits still show up)
    expect(draftsSub()).toBe(false);
    for (let i = 0; i < 20; i++) {
      const stock = generateShopStock(atMarket(run, 'arms_dealer'), new DelphiRng(70 + i));
      expect(stock.some((s) => s.kind === 'sub_swap')).toBe(false);
      expect(stock.filter((s) => s.kind === 'main_swap')).toHaveLength(2);
    }
  });
});

describe('Sector map node distribution', () => {
  it('enforces Slay-the-Spire ratios, no consecutive utility/elite nodes, sibling diversity, and market variants', () => {
    let depots = 0;
    let shops = 0;
    let combats = 0;
    let events = 0;
    let nonBossTotal = 0;
    const isUtility = (t: string) => t === 'shop' || t === 'depot';
    const isCombat = (t: string) => t === 'skirmish' || t === 'blitz' || t === 'elite' || t === 'vault';
    const N = 200;
    for (let i = 0; i < N; i++) {
      const map = generateSectorMap(1 + (i % 3), i % 4, new DelphiRng(500 + i * 31));
      const byId = new Map(map.nodes.map((n) => [n.id, n]));
      let mapShops = 0;
      let mapElites = 0;
      for (const n of map.nodes) {
        if (n.type !== 'boss') nonBossTotal++;
        if (n.type === 'depot') depots++;
        if (n.type === 'shop') {
          shops++;
          mapShops++;
          expect(MARKET_VARIANTS.map((v) => v.id)).toContain(n.envTag);
        }
        if (n.type === 'elite') mapElites++;
        if (isCombat(n.type)) combats++;
        if (n.type === 'event') events++;
        if (n.floor === 5) expect(n.type).toBe('vault');
        if (n.floor === 10) expect(n.type).toBe('depot');
        if (n.floor === 9) {
          expect(n.type).not.toBe('depot');
          expect(n.type).not.toBe('shop');
        }
        const seenChildSpecial = new Set<string>();
        for (const nid of n.nextIds) {
          const next = byId.get(nid)!;
          // No consecutive utility nodes (shop/depot -> shop/depot) or consecutive elites
          if (isUtility(n.type)) expect(isUtility(next.type), `${n.type} -> ${next.type}`).toBe(false);
          if (n.type === 'elite') expect(next.type).not.toBe('elite');
          // No two children of the same parent share a special type
          if (next.type === 'shop' || next.type === 'depot' || next.type === 'elite' || next.type === 'blitz') {
            if (next.floor !== 10) {
              expect(seenChildSpecial.has(next.type), `duplicate sibling ${next.type}`).toBe(false);
              seenChildSpecial.add(next.type);
            }
          }
        }
      }
      expect(mapShops).toBeGreaterThanOrEqual(1);
      expect(mapElites).toBeGreaterThanOrEqual(1);
    }
    // Balanced Slay-the-Spire style distribution: combat ~60%, events ~22%+, shops/depots well-paced
    expect(combats / nonBossTotal).toBeGreaterThanOrEqual(0.55);
    expect(combats / nonBossTotal).toBeLessThanOrEqual(0.65);
    expect(events / nonBossTotal).toBeGreaterThanOrEqual(0.2);
    expect(shops / N).toBeGreaterThanOrEqual(2.0);
    expect(shops / N).toBeLessThanOrEqual(3.5);
    expect(depots / N).toBeLessThanOrEqual(5.5);
  });

  it('draws Act Laws when advancing to the next Act', () => {
    const run = createFreshRunState('vanguard', 0);
    run.sectorMap = generateSectorMap(1, 0, new DelphiRng(1));
    expect(run.actLaws ?? []).toHaveLength(0);
    advanceToNextAct(run, new DelphiRng(5));
    expect(run.actLaws).toHaveLength(1);
    const first = run.actLaws![0];
    advanceToNextAct(run, new DelphiRng(6));
    expect(run.actLaws).toHaveLength(2);
    expect(run.actLaws![0]).toBe(first);
  });

  it('stackable relic descriptions show only the resulting effect after selection without stacking notes', () => {
    const run = createFreshRunState('vanguard', 0);
    const b = run.players['1'];

    // Unowned: shows 1-stack effect only, no "可叠加" / "Stacks up to" / "每层" boilerplate
    const firstZh = describeOffer(b, 'relic', 'first_round', 'zh');
    expect(firstZh.desc).toBe('换弹后的第一发伤害 +1（可贯穿）。');
    expect(firstZh.desc).not.toContain('可叠加');
    expect(firstZh.desc).not.toContain('每层');

    // Owned 1 stack: shows the resulting 2-stack effect directly
    b.relics['first_round'] = 1;
    const secondZh = describeOffer(b, 'relic', 'first_round', 'zh');
    expect(secondZh.title).toContain('×2');
    expect(secondZh.desc).toBe('换弹后的第一发伤害 +2（可贯穿）。');
    expect(secondZh.desc).not.toContain('已有');
    expect(secondZh.desc).not.toContain('每层');

    const dtFirst = describeOffer(b, 'relic', 'double_tap', 'zh');
    expect(dtFirst.desc).toContain('第 4 次');
    b.relics['double_tap'] = 1;
    const dtSecond = describeOffer(b, 'relic', 'double_tap', 'zh');
    expect(dtSecond.desc).toContain('第 3 次');
    expect(dtSecond.desc).not.toContain('满层');
  });
});
