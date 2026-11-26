import { AuxItem, CookieType, WEAPONS, WeaponType } from '../../../../data/constants';
import type { TankEntity } from '../../../../engine/entities';
import type { GameEngine } from '../../../../engine/gameEngine';
import type { DelphiRng } from '../../../../engine/rng';
import type { LocalizedText } from '../../../modHost';
import { RELICS, getRelicDef, getRelicMaxStacks } from '../content/relics';
import {
  MAIN_GUNS,
  SUB_WEAPONS,
  getMainGunDef,
  getSubWeaponLevelText,
} from '../content/weapons';
import { computeEffectiveBuildStats } from '../core/statPipeline';
import {
  addGold,
  canGainRelic,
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
import type {
  DraftOption,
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

/** Relics this build can still gain (new, or another stack below maxStacks) */
export function getEligibleRelics(build: PlayerBuildState, rarities: readonly Rarity[]): RelicDef[] {
  // Shield relics are pointless once the shield layer cap is reached
  const shieldCapped = build.maxShield >= MAX_SHIELD_LAYERS;
  return RELICS.filter(
    (r) => rarities.includes(r.rarity) && canGainRelic(build, r.id) && !(shieldCapped && r.modifiers?.maxShieldFlat)
  );
}

/** Base offer weight by rarity, halved for every stack already owned */
function relicWeight(build: PlayerBuildState, r: RelicDef): number {
  const base = r.rarity === 'common' ? 70 : r.rarity === 'rare' ? 30 : 20;
  return Math.max(1, base >> getRelicStacks(build, r.id));
}

function pickRelic(build: PlayerBuildState, rarities: readonly Rarity[], exclude: Set<string>, rng: DelphiRng): RelicDef | null {
  const pool = getEligibleRelics(build, rarities).filter((r) => !exclude.has(r.id));
  if (pool.length === 0) return null;
  const pick = pickWeighted(pool, pool.map((r) => relicWeight(build, r)), rng);
  exclude.add(pick.id);
  return pick;
}

function pickUpgradeSlot(build: PlayerBuildState, rng: DelphiRng): WeaponSlot | null {
  const slots = (['main', 'sub'] as const).filter((s) => canUpgradeWeapon(build, s));
  if (slots.length === 0) return null;
  return slots[rng.random(slots.length)];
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

function pickSwap(build: PlayerBuildState, rng: DelphiRng): { kind: OfferKind; refId: string } {
  if (rng.random(2) === 0) {
    const guns = MAIN_GUNS.filter((g) => g.id !== build.mainGun);
    return { kind: 'main_swap', refId: guns[rng.random(guns.length)].id };
  }
  const subs = SUB_WEAPONS.filter((w) => w !== build.subWeapon);
  return { kind: 'sub_swap', refId: String(subs[rng.random(subs.length)]) };
}

/**
 * Post-battle reward (pick 1 of 3):
 * - Boss: 3 Boss relics.
 * - Elite: 1 weapon upgrade + 2 Rare relics.
 * - Normal: 3 relics (Common-weighted), one slot sometimes a weapon refit (getSwapOfferPct);
 *   a perfect battle guarantees 1 Rare.
 */
export function generateDraftOptions(
  run: RunState,
  isBoss: boolean,
  isElite: boolean,
  rng: DelphiRng,
  playerNum: 1 | 2 = 1
): DraftOption[] {
  const build = getPlayerBuild(run, playerNum);
  const options: DraftOption[] = [];
  const used = new Set<string>();
  const uid = () => `draft_${run.nextLocalId++}`;
  const pushRelic = (rarities: readonly Rarity[]) => {
    const r = pickRelic(build, rarities, used, rng) ?? pickRelic(build, ['common', 'rare'], used, rng);
    if (r) options.push({ uid: uid(), kind: 'relic', refId: r.id });
    else options.push({ uid: uid(), kind: 'gold_pack', refId: 'gold_pack', goldAmount: 40 });
  };

  if (isBoss) {
    for (let i = 0; i < 3; i++) pushRelic(['boss']);
    return options;
  }

  if (isElite) {
    const slot = pickUpgradeSlot(build, rng);
    if (slot) options.push({ uid: uid(), kind: 'upgrade', refId: slot });
    else pushRelic(['rare']);
    pushRelic(['rare']);
    pushRelic(['rare']);
    return options;
  }

  if (rng.random(100) < getSwapOfferPct(run, build, false)) options.push({ uid: uid(), ...pickSwap(build, rng) });
  pushRelic(run.battlePerfect ? ['rare'] : ['common', 'rare']);
  while (options.length < 3) pushRelic(['common', 'rare']);
  return options;
}

export function getShopPriceMult(run: RunState, build: PlayerBuildState): number {
  return (run.protocol >= 3 ? 1.2 : 1) * (hasRelic(build, 'kinetic_penetrator') ? 1.25 : 1);
}

export function generateShopStock(run: RunState, rng: DelphiRng, playerNum: 1 | 2 = 1): ShopStockItem[] {
  const build = getPlayerBuild(run, playerNum);
  const mult = getShopPriceMult(run, build);
  const price = (base: number) => Math.round((base * mult) / 5) * 5;
  const stock: ShopStockItem[] = [];
  const used = new Set<string>();
  const uid = () => `shop_${run.nextLocalId++}`;

  for (let i = 0; i < 3; i++) {
    const r = pickRelic(build, i === 2 ? ['rare'] : ['common', 'rare'], used, rng);
    if (!r) break;
    stock.push({ uid: uid(), kind: 'relic', refId: r.id, price: price(SHOP_PRICES[r.rarity === 'rare' ? 'rare' : 'common']), sold: false });
  }

  const slot = pickUpgradeSlot(build, rng);
  if (slot) stock.push({ uid: uid(), kind: 'upgrade', refId: slot, price: price(SHOP_PRICES.upgrade), sold: false });

  if (rng.random(100) < getSwapOfferPct(run, build, true)) {
    stock.push({ uid: uid(), ...pickSwap(build, rng), price: price(SHOP_PRICES.swap), sold: false });
  }

  stock.push({ uid: uid(), kind: 'repair_hull', refId: 'repair_hull', price: price(SHOP_PRICES.repairHull), sold: false });
  stock.push({ uid: uid(), kind: 'repair_base', refId: 'repair_base', price: price(SHOP_PRICES.repairBase), sold: false });
  return stock;
}

/** Applies a draft / shop offer to the build. Returns false if it cannot be applied. */
export function applyOffer(run: RunState, build: PlayerBuildState, kind: DraftOption['kind'] | ShopStockItem['kind'], refId: string, goldAmount = 0): boolean {
  switch (kind) {
    case 'relic':
      return grantRelicToBuild(build, refId, true, run);
    case 'upgrade':
      return upgradeWeapon(build, refId as WeaponSlot);
    case 'main_swap':
      switchMainGun(build, refId as MainGunId);
      return true;
    case 'sub_swap':
      switchSubWeapon(build, Number(refId) as WeaponType);
      return true;
    case 'repair_hull':
      return repairHull(build, SHOP_REPAIR_HULL_AMOUNT) > 0;
    case 'repair_base':
      if (run.flagHp >= run.flagMaxHp) return false;
      run.flagHp += 1;
      return true;
    case 'gold_pack':
      addGold(run, build.playerNum, goldAmount);
      return true;
  }
  return false;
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
      const max = def ? getRelicMaxStacks(def) : 1;
      let desc = def ? nameOf(def.description, lang) : '';
      if (def && max > 1) {
        const stackNote = owned > 0 ? (zh ? `已有 ${owned} 层 → ${owned + 1}/${max} 层` : `Owned ${owned} → ${owned + 1}/${max}`) : zh ? `可叠加 ${max} 层` : `Stacks up to ${max}`;
        const extra = def.stackDesc ? `${zh ? '，' : ': '}${nameOf(def.stackDesc, lang)}` : '';
        desc += zh ? `（${stackNote}${extra}）` : ` (${stackNote}${extra})`;
      }
      return {
        title: def ? nameOf(def.name, lang) : refId,
        desc,
        tag: zh ? '遗物' : 'RELIC',
        rarity: def?.rarity,
      };
    }
    case 'upgrade': {
      const slot = refId as WeaponSlot;
      const next = getWeaponLevel(build, slot) + 1;
      const weaponName = slot === 'main' ? nameOf(getMainGunDef(build.mainGun).name, lang) : nameOf(WEAPON_NAMES[build.subWeapon], lang);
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
        title: `${nameOf(WEAPON_NAMES[w], lang)} Lv${build.subLevel}`,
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
    let bestMagnet = 96;

    for (const pt of playerTanks) {
      if (coin.owner !== 0 && pt.playerNum !== coin.owner) continue;
      const b = getPlayerBuild(run, pt.playerNum as 1 | 2);
      const stats = computeEffectiveBuildStats(run, b, engine, pt);
      const d = Math.hypot(pt.x + 16 - coin.x, pt.y + 16 - coin.y);
      if (d < bestDist) {
        bestDist = d;
        nearest = pt;
        bestMagnet = stats.magnetRadiusPx;
      }
    }

    if (nearest && bestDist <= bestMagnet) {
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

/** Battlefield drop table: a rare yellow Heart (+1 Hull), otherwise gold, ammo and tactical tools. */
export function rollRoguelikeDrop(rng: DelphiRng, heartPct = HEART_DROP_PCT): CookieType {
  if (rng.random(100) < heartPct) return CookieType.ArmorUp;
  const r = rng.random(100);
  if (r < 40) return CookieType.Score500;
  if (r < 50) return CookieType.Score1000;
  if (r < 72) return CookieType.Caisson;
  if (r < 82) return CookieType.HoldEnemy;
  if (r < 90) return CookieType.Helmet;
  if (r < 96) return CookieType.FlagGuard;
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

export const HELMET_MS = 10000;
export const HOLD_ENEMY_MS = 10000;
export const BOMB_DAMAGE = 5;
/** Aegis Extender / Cryo Capacitor: +5s per stack; Shockwave Amplifier: +5 damage per stack */
export const PICKUP_RELIC_BONUS_MS = 5000;
export const BOMB_RELIC_BONUS_DAMAGE = 5;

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
        const healed = heal(HEART_HEAL);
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
        const invulnMs = HELMET_MS + getRelicStacks(build, 'aegis_extender') * PICKUP_RELIC_BONUS_MS;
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
        const holdMs = HOLD_ENEMY_MS + getRelicStacks(build, 'cryo_capacitor') * PICKUP_RELIC_BONUS_MS;
        engine.holdEnemyMs = Math.max(engine.holdEnemyMs, holdMs);
        const sec = holdMs / 1000;
        engine.spawnFloatingText(`EMP FREEZE ${sec}s`, tank.x, tank.y - 12, 'Text2', {
          kind: 'localized',
          en: `EMP FREEZE ${sec}s`,
          zh: `电磁冻结 ${sec}秒`,
        });
        break;
      }
      case CookieType.Bomb: {
        // Damage to all active enemies (Bosses take it as normal capped damage)
        const dmg = BOMB_DAMAGE + getRelicStacks(build, 'shockwave_amplifier') * BOMB_RELIC_BONUS_DAMAGE;
        for (const e of engine.tanks) {
          if (!e.isPlayer && !e.dead && e.spawnAnimMs <= 0) {
            engine.damageTank(e, dmg, tank.team, tank.id, true);
          }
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
        addAmmo(WEAPONS[build.subWeapon].ammoBase);
        const gained = giveGold(40);
        const healed = heal(TREASURE_HEAL);
        const en = healed > 0 ? `VAULT CACHE +${gained}G +${healed} HULL` : `VAULT CACHE +${gained}G`;
        const zh = healed > 0 ? `金库秘宝 +${gained}G +${healed}车体` : `金库秘宝 +${gained}G`;
        engine.spawnFloatingText(en, tank.x - 16, tank.y - 14, 'Text', { kind: 'localized', en, zh });
        break;
      }
      default: {
        // Caisson -> sub-weapon ammo (other cookies never spawn: see sanitizeRoguelikeCookie)
        const refill = Math.max(4, Math.round(WEAPONS[build.subWeapon].ammoBase * 0.4));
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

type Outcome = { en: string; zh: string };

/** Max-Hull costs may not push a player below this many Max Hull */
export const MIN_MAX_HULL_AFTER_COST = 2;

/** Why an event choice is unavailable to this player, or null when it can be picked */
export function getEventChoiceBlock(b: PlayerBuildState, choice: FieldEventChoice): Outcome | null {
  if (choice.maxHullCost && b.maxHull - choice.maxHullCost < MIN_MAX_HULL_AFTER_COST) {
    return { en: `Needs Max Hull ≥ ${choice.maxHullCost + MIN_MAX_HULL_AFTER_COST}.`, zh: `车体上限需 ≥ ${choice.maxHullCost + MIN_MAX_HULL_AFTER_COST}。` };
  }
  if (choice.grantsShield) {
    if (hasRelic(b, 'cursed_berserk_engine')) return { en: 'Shields are forbidden.', zh: '当前无法拥有护盾。' };
    if (b.maxShield >= MAX_SHIELD_LAYERS) return { en: `Shield already at ${MAX_SHIELD_LAYERS} layers.`, zh: `护盾已达 ${MAX_SHIELD_LAYERS} 层上限。` };
  }
  return null;
}

export function resolveFieldEventChoice(
  run: RunState,
  eventId: string,
  choiceId: string,
  rng: DelphiRng,
  playerNum: 1 | 2 = 1
): Outcome {
  const b = getPlayerBuild(run, playerNum);
  const gainGold = (n: number) => addGold(run, playerNum, n);
  const loseHull = (n: number) => {
    b.hull = Math.max(1, b.hull - n);
  };
  const loseMaxHull = (n: number) => {
    b.hullMaxBonus -= n;
    syncBuildCapacities(b);
  };
  const randomRelic = (rarities: readonly Rarity[], extraEn = '', extraZh = ''): Outcome => {
    const pool = getEligibleRelics(b, rarities);
    if (pool.length === 0) {
      gainGold(50);
      return { en: `Nothing left to find — +50G.${extraEn}`, zh: `一无所获，折算 +50G。${extraZh}` };
    }
    return relicOutcome(pickWeighted(pool, pool.map((r) => relicWeight(b, r)), rng).id, extraEn, extraZh);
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
  const lowestUpgradeSlot = (): WeaponSlot | null => {
    const slots = (['main', 'sub'] as const).filter((s) => canUpgradeWeapon(b, s));
    if (slots.length === 0) return null;
    return slots.reduce((a, s) => (getWeaponLevel(b, s) < getWeaponLevel(b, a) ? s : a));
  };
  const refillAmmo = () => {
    b.specialAmmo = maxAmmoFor(b.subWeapon, b);
  };
  const pay = (cost: number): boolean => {
    if (b.gold < cost) return false;
    b.gold -= cost;
    return true;
  };
  const noGold = (cost: number): Outcome => ({ en: `Not enough Gold (need ${cost}G).`, zh: `金币不足 ${cost}G。` });

  if (choiceId === 'leave') return { en: 'Left empty-handed and moved on.', zh: '一无所取，继续前进。' };

  switch (`${eventId}:${choiceId}`) {
    case 'abandoned_foundry:forge_risk':
      loseHull(1);
      return upgradeOutcome(lowestUpgradeSlot(), ' (-1 Hull)', '（-1 车体）');
    case 'abandoned_foundry:salvage_scrap':
      gainGold(40);
      return { en: 'Collected +40G.', zh: '回收了 +40G。' };
    case 'abandoned_foundry:rest_bay':
      repairHull(b, 1);
      return { en: 'Repaired 1 Hull.', zh: '修复了 1 点车体。' };

    case 'smuggler_convoy:buy_mystery':
      if (!pay(80)) return noGold(80);
      return randomRelic(['rare']);
    case 'smuggler_convoy:sell_armor':
      loseMaxHull(1);
      gainGold(90);
      return { en: 'Sold plating: Max Hull -1, +90G.', zh: '出售装甲板：车体上限 -1，+90G。' };
    case 'smuggler_convoy:move_on':
      refillAmmo();
      return { en: 'Sub-weapon ammo refilled.', zh: '副武器弹药已补满。' };

    case 'cursed_monolith:embrace_curse':
      gainGold(60);
      return randomRelic(['cursed'], ' (+60G)', '（+60G）');
    case 'cursed_monolith:tune_shield':
      loseHull(2);
      return relicOutcome('capacitor_cell', ' (-2 Hull)', '（-2 车体）');

    case 'field_medic_bunker:full_repair':
      if (!pay(50)) return noGold(50);
      repairHull(b, 3);
      return { en: 'Paid 50G: repaired 3 Hull.', zh: '支付 50G：修复 3 点车体。' };
    case 'field_medic_bunker:fortify_core':
      run.flagHp = Math.min(run.flagMaxHp, run.flagHp + 1);
      return { en: 'Repaired 1 Base HP.', zh: '修复了 1 点基地耐久。' };

    case 'ancient_armory:take_aux': {
      const aux = ['aux_amphi', 'aux_antiskid', 'aux_moon_shield'].filter((id) => !hasRelic(b, id));
      loseHull(1);
      if (aux.length === 0) {
        gainGold(50);
        return { en: 'All cores owned — +50G (-1 Hull).', zh: '已拥有全部核心，折算 +50G（-1 车体）。' };
      }
      return relicOutcome(aux[rng.random(aux.length)], ' (-1 Hull)', '（-1 车体）');
    }
    case 'ancient_armory:take_mod':
      loseHull(1);
      return upgradeOutcome(canUpgradeWeapon(b, 'main') ? 'main' : null, ' (-1 Hull)', '（-1 车体）');

    case 'scrap_gambler:bet_gold':
      if (!pay(50)) return noGold(50);
      if (rng.random(2) === 0) {
        gainGold(100);
        return randomRelic(['common'], ' Won +100G!', '赢得 +100G！');
      }
      return { en: 'Bust! Lost 50G.', zh: '手气不佳，损失 50G。' };
    case 'scrap_gambler:hack_drone':
      gainGold(30);
      return { en: 'Salvaged +30G.', zh: '拆解获得 +30G。' };

    case 'orbital_relay:calibrate_optics':
      return relicOutcome('high_velocity');
    case 'orbital_relay:download_bounties':
      gainGold(60);
      return { en: 'Bounty codes: +60G.', zh: '下载悬赏：+60G。' };

    case 'war_memorial:claim_relic':
      loseMaxHull(1);
      return randomRelic(['rare'], ' (Max Hull -1)', '（车体上限 -1）');
    case 'war_memorial:salute_repair':
      repairHull(b, 1);
      return { en: 'Repaired 1 Hull.', zh: '修复了 1 点车体。' };

    case 'glacier_convoy:take_gyro':
      return relicOutcome('aux_antiskid');
    case 'glacier_convoy:melt_crates':
      gainGold(40);
      refillAmmo();
      return { en: '+40G and ammo refilled.', zh: '+40G 并补满弹药。' };

    case 'minefield_contract:clear_mines': {
      const safe = b.auxCores.includes(AuxItem.AntiSkid);
      if (!safe) loseHull(1);
      gainGold(80);
      return safe
        ? { en: 'AntiSkid made it easy: +80G.', zh: '防滑扫雷核心轻松排雷：+80G。' }
        : { en: 'Cleared the minefield: +80G (-1 Hull).', zh: '完成排雷：+80G（-1 车体）。' };
    }
    case 'minefield_contract:take_detonator':
      return relicOutcome('mine_magnetizer');

    case 'rogue_artillery_ai:splice_base':
      return relicOutcome('flag_auto_iron');
    case 'rogue_artillery_ai:splice_cannon':
      loseMaxHull(1);
      return upgradeOutcome(canUpgradeWeapon(b, 'main') ? 'main' : null, ' (Max Hull -1)', '（车体上限 -1）');

    case 'ammunition_train:loot_warheads': {
      const out = upgradeOutcome(canUpgradeWeapon(b, 'sub') ? 'sub' : null);
      refillAmmo();
      return { en: `${out.en} Ammo refilled.`, zh: `${out.zh}弹药已补满。` };
    }
    case 'ammunition_train:loot_fuel':
      gainGold(30);
      return relicOutcome('incendiary_tip', ' (+30G)', '（+30G）');

    case 'veteran_mechanic:tune_all':
      if (!pay(100)) return noGold(100);
      return upgradeOutcome(lowestUpgradeSlot());
    case 'veteran_mechanic:free_patch':
      repairHull(b, 1);
      return { en: 'Patched 1 Hull.', zh: '修补了 1 点车体。' };

    case 'armored_bank_vault:grab_voucher':
      return relicOutcome('tactical_blueprint');
    case 'armored_bank_vault:grab_gold':
      gainGold(80);
      return { en: 'Hauled away +80G.', zh: '搬走了 +80G。' };

    case 'shield_laboratory:install_emitter':
      loseMaxHull(2);
      b.shieldMaxBonus = (b.shieldMaxBonus ?? 0) + 1;
      syncBuildCapacities(b);
      b.shield = b.maxShield;
      return {
        en: `Shield emitter installed: ${b.maxShield} Shield layer(s) (Max Hull -2).`,
        zh: `护盾发生器已加装：护盾 ${b.maxShield} 层（车体上限 -2）。`,
      };
    case 'shield_laboratory:take_dynamo':
      return relicOutcome('shield_regenerator');

    default:
      return { en: 'Moved onward.', zh: '继续前进。' };
  }
}
