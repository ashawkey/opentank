import { AuxItem, CookieType, WEAPONS, WeaponType } from '../../../../data/constants';
import type { TankEntity } from '../../../../engine/entities';
import type { GameEngine } from '../../../../engine/gameEngine';
import type { DelphiRng } from '../../../../engine/rng';
import { FLAG_MODULES, RELICS, getRelicDef } from '../content/relics';
import { WEAPON_MODS, getWeaponModDef } from '../content/weaponMods';
import { computeEffectiveBuildStats } from '../core/statPipeline';
import {
  getInstalledMod,
  getPlayerBuild,
  grantRelicToBuild,
  hasRelic,
  installWeaponMod,
  syncBuildCapacities,
} from '../state';
import type {
  DraftOption,
  PlayerBuildState,
  Rarity,
  RelicDef,
  RunState,
  ShopStockItem,
  SynergyTag,
  WeaponModDef,
} from '../types';

function collectBuildTags(build: PlayerBuildState): Set<SynergyTag> {
  const tags = new Set<SynergyTag>();
  for (const rid of Object.keys(build.relics)) {
    const r = getRelicDef(rid);
    if (r) r.tags.forEach((t) => tags.add(t));
  }
  for (const m of [...build.normalMods, ...build.specialMods]) {
    const def = getWeaponModDef(m.id);
    if (def) def.tags.forEach((t) => tags.add(t));
  }
  if (build.specialWeapon === WeaponType.Rapid) tags.add('rapid');
  if (build.specialWeapon === WeaponType.Fire) tags.add('fire');
  if (build.specialWeapon === WeaponType.Armor) tags.add('ap');
  if (build.specialWeapon === WeaponType.Explose) tags.add('explose');
  if (build.specialWeapon === WeaponType.Mine) tags.add('mine');
  return tags;
}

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

export function getEligibleRelics(
  build: PlayerBuildState,
  rarities: readonly Rarity[]
): RelicDef[] {
  return RELICS.filter((r) => {
    if (!rarities.includes(r.rarity)) return false;
    const stacks = build.relics[r.id] ?? 0;
    if (r.maxStacks !== undefined && stacks >= r.maxStacks) return false;
    return true;
  });
}

export function getEligibleWeaponMods(build: PlayerBuildState): WeaponModDef[] {
  return WEAPON_MODS.filter((m) => {
    const inst = getInstalledMod(build, m.id);
    if (inst?.upgraded) return false; // Already maxed
    if (m.weaponFilter && !m.weaponFilter.includes(build.specialWeapon)) return false;
    return true;
  });
}

export function generateDraftOptions(
  run: RunState,
  isBoss: boolean,
  isElite: boolean,
  rng: DelphiRng
): DraftOption[] {
  const build = run.players['1'];
  const buildTags = collectBuildTags(build);
  const options: DraftOption[] = [];
  const usedIds = new Set<string>();

  if (isBoss) {
    // Boss reward: 3 Boss/Epic Relics
    const pool = getEligibleRelics(build, ['boss', 'epic']);
    for (let i = 0; i < 3 && pool.length > 0; i++) {
      const avail = pool.filter((r) => !usedIds.has(r.id));
      if (avail.length === 0) break;
      const weights = avail.map((r) => (r.rarity === 'boss' ? 40 : 18));
      const pick = pickWeighted(avail, weights, rng);
      usedIds.add(pick.id);
      options.push({
        uid: `draft_${run.nextLocalId++}`,
        kind: 'relic',
        refId: pick.id,
      });
    }
    return options;
  }

  // Standard / Elite reward: mix of Relics + Weapon Mods (+ occasional Special Weapon swap)
  const relicRarities: Rarity[] = isElite ? ['rare', 'epic'] : ['common', 'rare'];
  const relicPool = getEligibleRelics(build, relicRarities);
  const modPool = getEligibleWeaponMods(build);

  for (let i = 0; i < 3; i++) {
    // Slot 0 prefers Weapon Mod, Slot 1 prefers Relic (guaranteed Rare+ on Elite), Slot 2 mixed
    const wantMod =
      (i === 0 && modPool.length > 0) ||
      (i === 2 && !isElite && rng.random(100) < 48 && modPool.length > 0);

    if (wantMod) {
      const availMods = modPool.filter((m) => !usedIds.has(`mod:${m.id}`));
      if (availMods.length > 0) {
        const weights = availMods.map((m) => {
          const tagBonus = m.tags.some((t) => buildTags.has(t)) ? 14 : 0;
          return 12 + tagBonus;
        });
        const pick = pickWeighted(availMods, weights, rng);
        usedIds.add(`mod:${pick.id}`);
        options.push({
          uid: `draft_${run.nextLocalId++}`,
          kind: 'weapon_mod',
          refId: pick.id,
        });
        continue;
      }
    }

    const availRelics = relicPool.filter((r) => !usedIds.has(`rel:${r.id}`));
    if (availRelics.length > 0) {
      const weights = availRelics.map((r) => {
        const tagBonus = r.tags.some((t) => buildTags.has(t)) ? 12 : 0;
        const rarW = r.rarity === 'epic' ? 8 : r.rarity === 'rare' ? 14 : 20;
        return rarW + tagBonus;
      });
      const pick = pickWeighted(availRelics, weights, rng);
      usedIds.add(`rel:${pick.id}`);
      options.push({
        uid: `draft_${run.nextLocalId++}`,
        kind: 'relic',
        refId: pick.id,
      });
    } else {
      options.push({
        uid: `draft_${run.nextLocalId++}`,
        kind: 'gold_pack',
        refId: 'gold_pack',
        goldAmount: isElite ? 90 : 55,
      });
    }
  }

  return options;
}

export function generateShopStock(run: RunState, rng: DelphiRng): ShopStockItem[] {
  const build = run.players['1'];
  const priceMult = run.protocol >= 3 ? 1.2 : 1.0;
  const scalePrice = (base: number) => Math.round((base * priceMult) / 5) * 5;
  const stock: ShopStockItem[] = [];
  const used = new Set<string>();

  // 1. 2 Relics
  const relicPool = getEligibleRelics(build, ['common', 'rare', 'epic']);
  for (let i = 0; i < 2; i++) {
    const avail = relicPool.filter((r) => !used.has(r.id));
    if (avail.length === 0) break;
    const pick = avail[rng.random(avail.length)];
    used.add(pick.id);
    const base = pick.rarity === 'epic' ? 165 : pick.rarity === 'rare' ? 115 : 75;
    stock.push({
      uid: `shop_${run.nextLocalId++}`,
      kind: 'relic',
      refId: pick.id,
      price: scalePrice(base),
      sold: false,
    });
  }

  // 2. 2 Weapon Mods
  const modPool = getEligibleWeaponMods(build);
  for (let i = 0; i < 2; i++) {
    const avail = modPool.filter((m) => !used.has(m.id));
    if (avail.length === 0) break;
    const pick = avail[rng.random(avail.length)];
    used.add(pick.id);
    const base = pick.rarity === 'epic' ? 150 : pick.rarity === 'rare' ? 110 : 80;
    stock.push({
      uid: `shop_${run.nextLocalId++}`,
      kind: 'weapon_mod',
      refId: pick.id,
      price: scalePrice(base),
      sold: false,
    });
  }

  // 3. 1 Unowned Flag Fortress Module
  const unownedFlagMods = FLAG_MODULES.filter((fm) => !run.flagModules.includes(fm.id));
  if (unownedFlagMods.length > 0) {
    const fm = unownedFlagMods[rng.random(unownedFlagMods.length)];
    stock.push({
      uid: `shop_${run.nextLocalId++}`,
      kind: 'flag_module',
      refId: fm.id,
      price: scalePrice(fm.cost),
      sold: false,
    });
  }

  // 4. 1 Alternative Special Weapon Refit
  const altWeapons = [
    WeaponType.Rapid,
    WeaponType.Fire,
    WeaponType.Armor,
    WeaponType.Explose,
    WeaponType.Mine,
  ].filter((w) => w !== build.specialWeapon);
  const chosenW = altWeapons[rng.random(altWeapons.length)];
  stock.push({
    uid: `shop_${run.nextLocalId++}`,
    kind: 'weapon_switch',
    refId: `weapon_${chosenW}`,
    weaponType: chosenW,
    price: scalePrice(65),
    sold: false,
  });

  // 5. Emergency Armor Repair Pack
  stock.push({
    uid: `shop_${run.nextLocalId++}`,
    kind: 'repair',
    refId: 'repair_pack',
    price: scalePrice(50),
    sold: false,
  });

  return stock;
}

export function spawnScrapCoin(
  run: RunState,
  x: number,
  y: number,
  value: number
): void {
  run.coins.push({
    id: run.nextLocalId++,
    x,
    y,
    value,
    ageMs: 0,
    lifeMs: 14000,
  });
}

export function updateScrapCoins(engine: GameEngine, run: RunState, dt: number): void {
  const playerTanks = engine.tanks.filter((t) => t.isPlayer && !t.dead && t.spawnAnimMs <= 0);
  const dtSec = dt / 1000;

  for (let i = run.coins.length - 1; i >= 0; i--) {
    const coin = run.coins[i];
    coin.ageMs += dt;
    if (coin.ageMs >= coin.lifeMs) {
      // Auto-collect remaining coins softly if very old? No, let them expire to encourage active movement,
      // except during stage_out when all remaining coins magnetize to player!
      run.coins.splice(i, 1);
      continue;
    }

    let nearest: TankEntity | null = null;
    let bestDist = Infinity;
    let bestMagnet = 96;

    for (const pt of playerTanks) {
      const b = getPlayerBuild(run, pt.playerNum as 1 | 2);
      const stats = computeEffectiveBuildStats(run, b, engine, pt);
      const d = Math.hypot(pt.x + 16 - coin.x, pt.y + 16 - coin.y);
      if (d < bestDist) {
        bestDist = d;
        nearest = pt;
        bestMagnet = engine.state === 'stage_out' ? 999 : stats.magnetRadiusPx;
      }
    }

    if (nearest && bestDist <= bestMagnet) {
      const speed = engine.state === 'stage_out' ? 420 : 230;
      const dx = nearest.x + 16 - coin.x;
      const dy = nearest.y + 16 - coin.y;
      const len = Math.max(1, bestDist);
      coin.x += (dx / len) * speed * dtSec;
      coin.y += (dy / len) * speed * dtSec;

      if (bestDist <= 22) {
        const b = getPlayerBuild(run, nearest.playerNum as 1 | 2);
        const stats = computeEffectiveBuildStats(run, b, engine, nearest);
        const gained = Math.max(1, Math.round(coin.value * stats.goldMult));
        run.gold += gained;
        run.stats.goldEarned += gained;
        engine.spawnFloatingText(`+${gained}G`, coin.x - 10, coin.y - 10, 'Text2');
        engine.playSfx('GetCookie');
        run.coins.splice(i, 1);
      }
    }
  }
}

/**
 * Reworked tactical battlefield Cookie handler (both Player AND Enemy stealing!).
 * Preserves enemy cookie-stealing tension while removing unfair enemy Bomb insta-kill.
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

    switch (cookie) {
      case CookieType.Score200:
      case CookieType.Score500:
      case CookieType.Score1000:
      case CookieType.Score2000: {
        const base =
          cookie === CookieType.Score2000
            ? 80
            : cookie === CookieType.Score1000
              ? 50
              : cookie === CookieType.Score500
                ? 30
                : 20;
        const gained = Math.round(base * stats.goldMult);
        run.gold += gained;
        run.stats.goldEarned += gained;
        engine.spawnFloatingText(`+${gained}G`, tank.x, tank.y - 12, 'Text2');
        break;
      }
      case CookieType.ArmorUp:
      case CookieType.ExtraLife:
      case CookieType.LevelUp: {
        if (build.shield < build.maxShield) {
          build.shield = Math.min(build.maxShield, build.shield + 2);
          engine.spawnFloatingText('+2 SHIELD', tank.x, tank.y - 12, 'Text2', {
            kind: 'localized',
            en: '+2 SHIELD',
            zh: '+2 护盾',
          });
        } else {
          build.armor = Math.min(build.maxArmor, build.armor + 1);
          tank.armor = build.armor;
          engine.spawnFloatingText('+1 ARMOR', tank.x, tank.y - 12, 'Text2', {
            kind: 'localized',
            en: '+1 ARMOR',
            zh: '+1 装甲',
          });
        }
        break;
      }
      case CookieType.Helmet: {
        tank.invulnMs = Math.max(tank.invulnMs, 7500);
        build.shield = build.maxShield;
        engine.spawnFloatingText('AEGIS 7s', tank.x, tank.y - 12, 'Text2', {
          kind: 'localized',
          en: 'AEGIS 7s',
          zh: '无敌护盾 7秒',
        });
        break;
      }
      case CookieType.HoldEnemy: {
        engine.holdEnemyMs = Math.max(engine.holdEnemyMs, 10000);
        engine.spawnFloatingText('EMP FREEZE', tank.x, tank.y - 12, 'Text2', {
          kind: 'localized',
          en: 'EMP FREEZE',
          zh: '电磁冻结',
        });
        break;
      }
      case CookieType.Bomb: {
        // Deals heavy 5 damage to all active enemies (respects Boss HP instead of one-shotting Bosses!)
        for (const e of engine.tanks) {
          if (!e.isPlayer && !e.dead && e.spawnAnimMs <= 0) {
            engine.damageTank(e, 5, tank.team, tank.id, true);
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
          build.shield = build.maxShield;
          run.gold += 30;
          engine.spawnFloatingText('FULL SHIELD +30G', tank.x, tank.y - 12, 'Text2', {
            kind: 'localized',
            en: 'FULL SHIELD +30G',
            zh: '满护盾 +30G',
          });
        } else {
          engine.guardFlag(false);
          run.flagHp = Math.min(run.flagMaxHp, run.flagHp + 1);
          engine.spawnFloatingText('BASE FORTIFY', tank.x, tank.y - 12, 'Text2', {
            kind: 'localized',
            en: 'BASE FORTIFY',
            zh: '基地加固 +1',
          });
        }
        break;
      }
      case CookieType.MaxSpeedPower:
      case CookieType.MaxCaissonArmor: {
        build.shield = build.maxShield;
        build.overdrivePct = 100;
        const base = WEAPONS[build.specialWeapon].ammoBase;
        tank.specialAmmo = Math.min(base * 5, tank.specialAmmo + base * 2);
        build.specialAmmo = tank.specialAmmo;
        run.gold += 60;
        run.stats.goldEarned += 60;
        engine.spawnFloatingText('VAULT CACHE +60G', tank.x - 16, tank.y - 14, 'Text', {
          kind: 'localized',
          en: 'VAULT CACHE +60G',
          zh: '金库秘宝 +60G',
        });
        break;
      }
      default: {
        // Caisson / Weapon / Speed / Power cookies -> Special Ammo + Overdrive + Gold!
        const base = WEAPONS[build.specialWeapon].ammoBase;
        const refill = Math.max(4, Math.round(base * 0.45));
        tank.specialAmmo = Math.min(base * 5, tank.specialAmmo + refill);
        build.specialAmmo = tank.specialAmmo;
        build.overdrivePct = Math.min(100, build.overdrivePct + 25);
        const bonusGold = Math.round(15 * stats.goldMult);
        run.gold += bonusGold;
        run.stats.goldEarned += bonusGold;
        engine.spawnFloatingText(`+AMMO +${bonusGold}G`, tank.x, tank.y - 12, 'Text2', {
          kind: 'localized',
          en: `+AMMO +${bonusGold}G`,
          zh: `弹药补给 +${bonusGold}G`,
        });
        break;
      }
    }
    tank.invulnMs = Math.max(tank.invulnMs, 800);
    return true;
  }

  // ENEMY STEALING TACTICAL COOKIES (Fair & exciting, no instant-kill Bomb!)
  switch (cookie) {
    case CookieType.Bomb:
      // Enemy frenzy instead of unfair instant-kill
      for (const e of engine.tanks) {
        if (!e.isPlayer && !e.dead) {
          e.speedLvl = Math.min(4, e.speedLvl + 1);
        }
      }
      engine.spawnFloatingText('ENEMY FRENZY!', tank.x, tank.y - 12, 'Text2', {
        kind: 'localized',
        en: 'ENEMY FRENZY!',
        zh: '敌军狂暴!',
      });
      break;
    case CookieType.HoldEnemy:
      // Mild slow on player instead of full 10s freeze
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

export function resolveFieldEventChoice(
  run: RunState,
  eventId: string,
  choiceId: string,
  rng: DelphiRng
): { en: string; zh: string } {
  const b = run.players['1'];

  const grantRandomRelic = (rarities: readonly Rarity[]) => {
    const pool = getEligibleRelics(b, rarities);
    if (pool.length === 0) {
      run.gold += 80;
      return null;
    }
    const pick = pool[rng.random(pool.length)];
    grantRelicToBuild(b, pick.id, true, run);
    return pick;
  };

  switch (`${eventId}:${choiceId}`) {
    case 'abandoned_foundry:forge_risk': {
      b.armor = Math.max(1, b.armor - 2);
      const unupgraded = [
        ...b.normalMods.map((m, i) => ({ slot: 'normal' as const, i, m })),
        ...b.specialMods.map((m, i) => ({ slot: 'special' as const, i, m })),
      ].filter((x) => !x.m.upgraded);
      if (unupgraded.length > 0) {
        const pick = unupgraded[rng.random(unupgraded.length)];
        pick.m.upgraded = true;
        syncBuildCapacities(b, run);
        const def = getWeaponModDef(pick.m.id);
        return {
          en: `Overclocked ${def?.name ? (typeof def.name === 'string' ? def.name : def.name.en) : pick.m.id}+! (-2 Armor)`,
          zh: `成功超频锻造【${def?.name ? (typeof def.name === 'string' ? def.name : def.name.zh) : pick.m.id}+】！（损失 2 点装甲）`,
        };
      }
      const mods = getEligibleWeaponMods(b);
      if (mods.length > 0) {
        const m = mods[rng.random(mods.length)];
        installWeaponMod(b, m.id);
        return {
          en: `Forged new weapon mod! (-2 Armor)`,
          zh: `锻造获得新武器模组！（损失 2 点装甲）`,
        };
      }
      run.gold += 90;
      return { en: 'Salvaged +90G from the forge.', zh: '从锻炉回收了 +90 金币。' };
    }
    case 'abandoned_foundry:salvage_scrap':
      run.gold += 90;
      run.stats.goldEarned += 90;
      return { en: 'Collected +90 Scrap Gold.', zh: '回收了 +90 废铁金币。' };
    case 'abandoned_foundry:rest_bay':
      b.armor = Math.min(b.maxArmor, b.armor + 3);
      run.flagHp = Math.min(run.flagMaxHp, run.flagHp + 2);
      return { en: 'Repaired +3 Armor and +2 Flag HP.', zh: '修复了 3 点装甲与 2 点基地耐久。' };

    case 'smuggler_convoy:buy_mystery': {
      if (run.gold < 75) {
        return { en: 'Not enough Gold (need 75G). Moved on empty-handed.', zh: '金币不足 75G，只能空手离开。' };
      }
      run.gold -= 75;
      const r = grantRandomRelic(['rare', 'epic']);
      return r
        ? {
            en: `Acquired ${typeof r.name === 'string' ? r.name : r.name.en}!`,
            zh: `开箱获得遗物【${typeof r.name === 'string' ? r.name : r.name.zh}】！`,
          }
        : { en: 'Crate held +80G refund.', zh: '箱内返还了 +80 金币。' };
    }
    case 'smuggler_convoy:sell_armor':
      b.maxArmor = Math.max(3, b.maxArmor - 2);
      b.armor = Math.min(b.armor, b.maxArmor);
      run.gold += 160;
      run.stats.goldEarned += 160;
      return { en: 'Traded plating (-2 Max Armor) for +160G.', zh: '出售装甲板（上限 -2），获得 +160 金币。' };
    case 'smuggler_convoy:move_on': {
      const base = WEAPONS[b.specialWeapon].ammoBase;
      b.specialAmmo = base * 5;
      return { en: 'Special Weapon ammo refilled to maximum!', zh: '当前特武弹药已补满！' };
    }

    case 'cursed_monolith:embrace_curse': {
      const r = grantRandomRelic(['cursed']);
      run.gold += 120;
      run.stats.goldEarned += 120;
      return r
        ? {
            en: `Absorbed ${typeof r.name === 'string' ? r.name : r.name.en} and +120G!`,
            zh: `吸收了【${typeof r.name === 'string' ? r.name : r.name.zh}】并获得 +120G！`,
          }
        : { en: 'Gained +120G from the monolith.', zh: '从方尖碑获得了 +120G。' };
    }
    case 'cursed_monolith:tune_shield':
      grantRelicToBuild(b, 'capacitor_cell', true, run);
      return { en: 'Shield harmonics boosted (+2 Max Shield).', zh: '护盾共振完成（护盾上限 +2）。' };

    case 'field_medic_bunker:full_repair': {
      const heal = Math.max(2, Math.round(b.maxArmor * 0.5));
      b.armor = Math.min(b.maxArmor, b.armor + heal);
      run.flagHp = Math.min(run.flagMaxHp, run.flagHp + 3);
      return { en: `Repaired +${heal} Armor and +3 Flag HP.`, zh: `修复了 ${heal} 点装甲与 3 点基地耐久。` };
    }
    case 'field_medic_bunker:fortify_core':
      run.flagMaxHp += 3;
      run.flagHp = Math.min(run.flagMaxHp, run.flagHp + 3);
      return { en: 'Base Flag Max HP +3 (repaired +3).', zh: '基地耐久上限永久 +3 并回复 3 点！' };

    case 'ancient_armory:take_aux': {
      b.armor = Math.max(1, b.armor - 1);
      const auxRelics = ['aux_amphi', 'aux_antiskid', 'aux_moon_shield', 'aux_memory_sea'].filter(
        (id) => !hasRelic(b, id)
      );
      if (auxRelics.length > 0) {
        const pickId = auxRelics[rng.random(auxRelics.length)];
        grantRelicToBuild(b, pickId, true, run);
        const r = getRelicDef(pickId)!;
        return {
          en: `Installed ${typeof r.name === 'string' ? r.name : r.name.en}! (-1 Armor)`,
          zh: `提取并安装了【${typeof r.name === 'string' ? r.name : r.name.zh}】！（-1 装甲）`,
        };
      }
      run.gold += 100;
      return { en: 'All Aux Cores already owned — salvaged +100G!', zh: '已集齐全部四大核心，拆解获得 +100G！' };
    }
    case 'ancient_armory:take_mod': {
      const pool = getEligibleWeaponMods(b);
      if (pool.length > 0) {
        const pick = pool[rng.random(pool.length)];
        const res = installWeaponMod(b, pick.id);
        if (res.ok) {
          return {
            en: `Installed ${typeof pick.name === 'string' ? pick.name : pick.name.en}!`,
            zh: `装备了武器模组【${typeof pick.name === 'string' ? pick.name : pick.name.zh}】！`,
          };
        }
      }
      run.gold += 80;
      return { en: 'Slots full — salvaged mod for +80G.', zh: '模组槽已满，拆解换得 +80 金币。' };
    }

    case 'scrap_gambler:bet_gold': {
      if (run.gold < 60) {
        return { en: 'Need 60G to wager. The drone flies away.', zh: '金币不足 60G，无人机飞走了。' };
      }
      if (rng.random(2) === 0) {
        run.gold += 80; // net +80 (or +140 after -60)
        run.stats.goldEarned += 80;
        const r = grantRandomRelic(['common', 'rare']);
        return {
          en: `JACKPOT! Won +80 net Gold${r ? ` & ${typeof r.name === 'string' ? r.name : r.name.en}` : ''}!`,
          zh: `博弈大胜！净赚 +80G${r ? ` 并获得【${typeof r.name === 'string' ? r.name : r.name.zh}】` : ''}！`,
        };
      }
      run.gold -= 60;
      return { en: 'Bust! Lost 60 Scrap Gold.', zh: '手气不佳，损失了 60 金币。' };
    }
    case 'scrap_gambler:hack_drone':
      run.gold += 45;
      run.stats.goldEarned += 45;
      b.maxArmor += 1;
      b.armor = Math.min(b.maxArmor, b.armor + 1);
      return { en: 'Salvaged +45G and +1 Max Armor.', zh: '拆解获得 +45G 与装甲上限 +1。' };

    case 'orbital_relay:calibrate_optics':
      grantRelicToBuild(b, 'optical_sight', true, run);
      return { en: 'Installed Optical Rangefinder!', zh: '成功装配「光学测距仪」遗物！' };
    case 'orbital_relay:download_bounties':
      run.gold += 110;
      run.stats.goldEarned += 110;
      return { en: 'Downloaded bounty codes: +110G.', zh: '下载赏金指令：立即获得 +110G。' };

    case 'war_memorial:claim_relic': {
      const r = grantRandomRelic(['rare', 'epic']);
      return r
        ? {
            en: `Recovered ${typeof r.name === 'string' ? r.name : r.name.en}!`,
            zh: `回收了遗物【${typeof r.name === 'string' ? r.name : r.name.zh}】！`,
          }
        : { en: 'Recovered +80G.', zh: '回收了 +80G。' };
    }
    case 'war_memorial:salute_repair':
      b.maxArmor += 2;
      b.armor = Math.min(b.maxArmor, b.armor + 4);
      return { en: '+2 Max Armor and repaired +4 Armor.', zh: '装甲上限 +2 并修复 4 点装甲。' };

    case 'glacier_convoy:take_gyro':
      grantRelicToBuild(b, 'cryo_drift_gyro', true, run);
      return { en: 'Installed Glacier Drift Gyro!', zh: '成功装配「冰面漂移陀螺」遗物！' };
    case 'glacier_convoy:melt_crates': {
      run.gold += 85;
      run.stats.goldEarned += 85;
      const base = WEAPONS[b.specialWeapon].ammoBase;
      b.specialAmmo = base * 5;
      return { en: 'Gained +85G and refilled Special ammo!', zh: '获得 +85G 并补满特武弹药！' };
    }

    case 'minefield_contract:clear_mines': {
      const safe = b.auxCores.includes(AuxItem.AntiSkid) || hasRelic(b, 'aux_antiskid');
      if (!safe) b.armor = Math.max(1, b.armor - 1);
      run.gold += 135;
      run.stats.goldEarned += 135;
      return safe
        ? { en: 'AntiSkid Core made clearing effortless! +135G (0 damage).', zh: '防滑扫雷核心大显身手！无伤排雷获得 +135G。' }
        : { en: 'Cleared minefield: +135G (-1 Armor).', zh: '完成排雷悬赏：+135G（损失 1 点装甲）。' };
    }
    case 'minefield_contract:take_detonator':
      grantRelicToBuild(b, 'mine_magnetizer', true, run);
      return { en: 'Acquired Seismic Detonator!', zh: '获得遗物「震荡地雷增幅器」！' };

    case 'rogue_artillery_ai:splice_base':
      if (!run.flagModules.includes('flag_turret')) {
        run.flagModules.push('flag_turret');
        return { en: 'Base Flag Auto-Defense Turret online!', zh: '基地「自动防卫炮塔」已上线！' };
      }
      run.gold += 110;
      run.stats.goldEarned += 110;
      return { en: 'Turret already installed — salvaged AI for +110G.', zh: '已拥有基地炮塔，拆解 AI 核心获得 +110G。' };
    case 'rogue_artillery_ai:splice_cannon':
      grantRelicToBuild(b, 'kinetic_penetrator', true, run);
      return { en: 'Installed Kinetic Penetrator!', zh: '装配「动能贯穿弹芯」遗物！' };

    case 'ammunition_train:loot_warheads': {
      const spMods = getEligibleWeaponMods(b).filter((m) => m.slot === 'special');
      const base = WEAPONS[b.specialWeapon].ammoBase;
      b.specialAmmo = base * 5;
      if (spMods.length > 0) {
        const pick = spMods[rng.random(spMods.length)];
        const res = installWeaponMod(b, pick.id);
        if (res.ok) {
          return {
            en: `Installed ${typeof pick.name === 'string' ? pick.name : pick.name.en} & refilled ammo!`,
            zh: `装配特武模组【${typeof pick.name === 'string' ? pick.name : pick.name.zh}】并补满弹药！`,
          };
        }
      }
      run.gold += 75;
      return { en: 'Refilled ammo & salvaged +75G.', zh: '补满弹药并回收 +75G。' };
    }
    case 'ammunition_train:loot_fuel':
      grantRelicToBuild(b, 'wildfire_accelerant', true, run);
      run.gold += 60;
      run.stats.goldEarned += 60;
      return { en: 'Acquired Wildfire Accelerant & +60G!', zh: '获得「野火助燃剂」遗物与 +60G！' };

    case 'veteran_mechanic:tune_all': {
      if (run.gold < 80) {
        return { en: 'Not enough Gold (need 80G).', zh: '金币不足 80G。' };
      }
      run.gold -= 80;
      const unup = [...b.normalMods, ...b.specialMods].filter((m) => !m.upgraded);
      let count = 0;
      for (let i = 0; i < 2 && unup.length > 0; i++) {
        const idx = rng.random(unup.length);
        unup[idx].upgraded = true;
        unup.splice(idx, 1);
        count++;
      }
      syncBuildCapacities(b, run);
      if (count === 0) run.gold += 80;
      return {
        en: count > 0 ? `Master-forged ${count} Weapon Mod(s) to +!` : 'All mods already maxed! Refunded +80G.',
        zh: count > 0 ? `大师级锻造完成！成功强化 ${count} 个武器模组至 (+)！` : '所有模组已满级！（已退还 80G）',
      };
    }
    case 'veteran_mechanic:free_patch':
      b.armor = Math.min(b.maxArmor, b.armor + 4);
      run.flagHp = Math.min(run.flagMaxHp, run.flagHp + 3);
      return { en: 'Patched +4 Armor and +3 Base Flag HP.', zh: '免费修补了 4 点装甲与 3 点基地耐久。' };

    case 'armored_bank_vault:grab_voucher':
      grantRelicToBuild(b, 'tactical_blueprint', true, run);
      return { en: 'Claimed Quartermaster Voucher!', zh: '获得「军需官折扣券」遗物！' };
    case 'armored_bank_vault:grab_gold':
      run.gold += 140;
      run.stats.goldEarned += 140;
      return { en: 'Hauled away +140 Scrap Gold!', zh: '装满了一车 +140 废铁金币！' };

    case 'shield_laboratory:take_thorn':
      grantRelicToBuild(b, 'thorn_aegis', true, run);
      return { en: 'Integrated Thorn Aegis Matrix!', zh: '成功装载「荆棘护盾矩阵」！' };
    case 'shield_laboratory:take_dynamo':
      grantRelicToBuild(b, 'shield_regenerator', true, run);
      return { en: 'Acquired Aegis Dynamo!', zh: '获得「神盾发电机」遗物！' };

    default:
      return { en: 'Moved onward.', zh: '继续前进。' };
  }
}
