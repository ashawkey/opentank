import { CookieType, TILE_SIZE } from '../../../../data/constants';
import { getTankHitbox, rectsOverlap, TankEntity } from '../../../../engine/entities';
import type { GameEngine } from '../../../../engine/gameEngine';
import type { DelphiRng } from '../../../../engine/rng';
import { computeEffectiveBuildStats } from '../core/statPipeline';
import { addGold, canGainRelic, canUpgradeWeapon, getPlayerBuild, getWeaponLevel, grantRelicToBuild, maxAmmoFor, repairHull, upgradeWeapon } from '../state';
import type { RunState, VaultCrateKind, VaultRuntimeState, WeaponSlot } from '../types';
import { RELICS } from './relics';

/**
 * Vault treasure crates. Every crate is a MaxCaissonArmor cookie (enemies almost never pick it up)
 * whose engine cookie id is recorded in `run.vault.crates`; the overlay draws a per-kind badge and
 * `openVaultCrate` (called from the Roguelike cookie pickup handler) applies the crate's reward.
 */
export const CRATE_COOKIE = CookieType.MaxCaissonArmor;

/** A vault loot entry: a plain Roguelike cookie or a special crate */
export type VaultLoot = CookieType | VaultCrateKind;

export const CRATE_GOLD = 60;
export const CRATE_REPAIR = 2;
export const CURSED_CRATE_GOLD = 150;
/** Cap per crate kind in one vault (extra rolls become gold crates) */
const CRATE_CAPS: Partial<Record<VaultCrateKind, number>> = { relic: 2, cursed: 1, weapon: 2 };

export const CRATE_STYLE: Readonly<Record<VaultCrateKind, { color: string; rows: readonly string[] }>> = {
  gold: { color: '#facc15', rows: ['..XXX..', '.XCCCX.', 'XCWCCCX', 'XCCXCCX', 'XCCCCCX', '.XCCCX.', '..XXX..'] },
  repair: { color: '#4ade80', rows: ['..XXX..', '..XCX..', 'XXXCXXX', 'XCCCCCX', 'XXXCXXX', '..XCX..', '..XXX..'] },
  ammo: { color: '#fb923c', rows: ['...X...', '..XCX..', '..XCX..', '..XCX..', '..XCX..', '.XWWWX.', '.XXXXX.'] },
  weapon: { color: '#38bdf8', rows: ['...X...', '..XCX..', '.XCCCX.', 'XCCCCCX', 'XXXCXXX', '..XCX..', '..XXX..'] },
  relic: { color: '#c084fc', rows: ['...X...', '..XWX..', '.XWCCX.', 'XCCCCCX', '.XCCCX.', '..XCX..', '...X...'] },
  cursed: { color: '#ef4444', rows: ['.XXXXX.', 'XCCCCCX', 'XCXCXCX', 'XCCCCCX', '.XCCCX.', '.XCXCX.', '..XXX..'] },
};

/** Fresh per-battle vault state (every variant's populate starts with this) */
export function resetVaultState(run: RunState): VaultRuntimeState {
  run.vault = { crates: {}, vars: {} };
  return run.vault;
}

/** Draws `n` loot entries from a weighted table (crate kinds capped per vault) */
export function rollVaultLoot(rng: DelphiRng, table: readonly (readonly [VaultLoot, number])[], n: number): VaultLoot[] {
  const out: VaultLoot[] = [];
  let total = 0;
  for (const [, w] of table) total += w;
  for (let i = 0; i < n; i++) {
    let roll = rng.random(total);
    let pick: VaultLoot = table[table.length - 1][0];
    for (const [loot, w] of table) {
      roll -= w;
      if (roll < 0) {
        pick = loot;
        break;
      }
    }
    if (typeof pick === 'string') {
      const cap = CRATE_CAPS[pick];
      if (cap !== undefined && out.filter((l) => l === pick).length >= cap) pick = 'gold';
    }
    out.push(pick);
  }
  return out;
}

/** Spawns a long-lived cookie sitting still at a 2x2 spot (playable tile coords); returns its id or -1 */
export function placeVaultCookie(engine: GameEngine, px: number, py: number, cookie: CookieType, lifeMs: number): number {
  const before = engine.cookies.length;
  const x = (px + 1) * TILE_SIZE;
  const y = (py + 1) * TILE_SIZE;
  engine.spawnCookieAt(x, y, cookie, lifeMs);
  if (engine.cookies.length === before) return -1;
  const last = engine.cookies[engine.cookies.length - 1];
  last.targetX = x;
  last.targetY = y;
  return last.id;
}

/** Places one loot entry (cookie or crate) at a 2x2 spot (playable tile coords) */
export function placeVaultLoot(engine: GameEngine, run: RunState, px: number, py: number, loot: VaultLoot, lifeMs = 45000): void {
  if (typeof loot === 'number') {
    placeVaultCookie(engine, px, py, loot, lifeMs);
    return;
  }
  const id = placeVaultCookie(engine, px, py, CRATE_COOKIE, lifeMs);
  if (id >= 0 && run.vault) run.vault.crates[String(id)] = loot;
}

/** Drops crate entries whose cookie is gone (collected by an enemy or expired) */
export function pruneVaultCrates(engine: GameEngine, run: RunState): void {
  const crates = run.vault?.crates;
  if (!crates) return;
  for (const id of Object.keys(crates)) {
    if (!engine.cookies.some((c) => !c.dead && String(c.id) === id)) delete crates[id];
  }
}

function crateFloat(engine: GameEngine, tank: TankEntity, en: string, zh: string): void {
  engine.spawnFloatingText(en, tank.x - 16, tank.y - 14, 'Text', { kind: 'localized', en, zh });
}

/**
 * Applies a crate the player tank just collected (the cookie was marked dead right before the
 * pickup hook). Returns false when the cookie is not a tracked crate (plain vault cache).
 */
export function openVaultCrate(engine: GameEngine, run: RunState, tank: TankEntity): boolean {
  if (run.battleNodeType !== 'vault' || !run.vault || !tank.isPlayer) return false;
  const crates = run.vault.crates;
  const hit = getTankHitbox(tank);
  const cookie = engine.cookies.find(
    (c) => c.dead && c.lifeMs > -5000 && crates[String(c.id)] && rectsOverlap({ x: c.x, y: c.y, w: 32, h: 32 }, hit)
  );
  if (!cookie) return false;
  const kind = crates[String(cookie.id)];
  delete crates[String(cookie.id)];

  const build = getPlayerBuild(run, tank.playerNum as 1 | 2);
  const stats = computeEffectiveBuildStats(run, build, engine, tank);
  const giveGold = (base: number) => {
    const gained = Math.round(base * stats.goldMult);
    addGold(run, build.playerNum, gained);
    return gained;
  };
  /** Keeps the live tank in sync after a build change (relics may move Max Hull / Shield) */
  const syncTank = () => {
    tank.maxArmor = build.maxHull;
    tank.armor = Math.max(1, Math.min(build.maxHull, build.hull));
    build.hull = tank.armor;
    tank.specialAmmo = Math.min(tank.specialAmmo, maxAmmoFor(build.subWeapon, build));
  };
  build.hull = tank.armor;

  switch (kind) {
    case 'gold': {
      const g = giveGold(CRATE_GOLD);
      crateFloat(engine, tank, `GOLD CRATE +${g}G`, `金币箱 +${g}G`);
      break;
    }
    case 'repair': {
      const healed = repairHull(build, CRATE_REPAIR);
      syncTank();
      if (healed > 0) crateFloat(engine, tank, `REPAIR CRATE +${healed} HULL`, `维修箱 +${healed} 车体`);
      else {
        const g = giveGold(25);
        crateFloat(engine, tank, `REPAIR CRATE +${g}G`, `维修箱 +${g}G`);
      }
      break;
    }
    case 'ammo': {
      tank.specialAmmo = maxAmmoFor(build.subWeapon, build);
      build.specialAmmo = tank.specialAmmo;
      const g = giveGold(15);
      crateFloat(engine, tank, `AMMO CRATE FULL +${g}G`, `弹药箱 补满 +${g}G`);
      break;
    }
    case 'weapon': {
      const slots = (['main', 'sub'] as const).filter((s) => canUpgradeWeapon(build, s));
      const slot: WeaponSlot | null = slots.length === 0 ? null : slots.reduce((a, s) => (getWeaponLevel(build, s) < getWeaponLevel(build, a) ? s : a));
      if (slot && upgradeWeapon(build, slot)) {
        const lv = getWeaponLevel(build, slot);
        if (slot === 'sub') tank.powerLvl = build.subLevel;
        crateFloat(engine, tank, `${slot === 'main' ? 'MAIN' : 'SUB'} UPGRADE Lv${lv}!`, `${slot === 'main' ? '主炮' : '副武器'}升级 Lv${lv}！`);
      } else {
        const g = giveGold(CRATE_GOLD);
        crateFloat(engine, tank, `WEAPON CRATE +${g}G`, `武器箱 +${g}G`);
      }
      break;
    }
    case 'relic':
      run.bonusDrafts = (run.bonusDrafts ?? 0) + 1;
      crateFloat(engine, tank, 'RELIC CRATE! +1 DRAFT', '遗物箱！战后 +1 次遗物挑选');
      break;
    case 'cursed': {
      const g = giveGold(CURSED_CRATE_GOLD);
      const pool = RELICS.filter((r) => r.rarity === 'cursed' && canGainRelic(build, r.id));
      if (pool.length > 0) {
        const r = pool[engine.rng.random(pool.length)];
        grantRelicToBuild(build, r.id, true, run);
        syncTank();
        const name = typeof r.name === 'string' ? { en: r.name, zh: r.name } : r.name;
        crateFloat(engine, tank, `CURSED +${g}G ${name.en}`, `诅咒箱 +${g}G ${name.zh}`);
      } else {
        const extra = giveGold(50);
        crateFloat(engine, tank, `CURSED CRATE +${g + extra}G`, `诅咒箱 +${g + extra}G`);
      }
      break;
    }
  }
  engine.playSfx('GetCookie');
  return true;
}
