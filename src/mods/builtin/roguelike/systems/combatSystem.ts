import {
  CookieType,
  DIFFICULTIES,
  DIR_DX,
  DIR_DY,
  Direction,
  MAP_COLS,
  MAP_ROWS,
  TILE_SIZE,
  WEAPONS,
  WeaponType,
} from '../../../../data/constants';
import { createEnemyTank, MineEntity, TankEntity } from '../../../../engine/entities';
import type { GameEngine } from '../../../../engine/gameEngine';
import { hasActLaw } from '../content/actLaws';
import { actPoolOf, getBossBehavior } from '../content/bosses';
import { blockAt, blockBehind, canPlaceMineAt, placeMine, spawnFireBlock, spawnFireCross } from '../content/bosses/common';
import { getActiveVault } from '../content/vaults';
import { CRATE_COOKIE, pruneVaultCrates, resetVaultState } from '../content/vaultCrates';
import { BOSS_SUMMON_INTERVAL_MS, getNearestPlayer } from './aiUtil';
import { resolveLocalizedText } from '../../../modHost';
import { MAIN_GUNS, SUB_WEAPONS, getMainGunDef, getMainGunProfile, getMuzzleSway, ammoPrinterTicks, shellRecyclerShots, subAmmoBase, subCarrierWeapon } from '../content/weapons';
import { getLocalizedWeaponName } from '../render/visualRegistry';
import { computeEffectiveBuildStats, isNearFire } from '../core/statPipeline';
import {
  addGold,
  ammoCookieRefillFor,
  anyPlayerHasRelic,
  canSwapSubWeapon,
  getActivePlayerBuilds,
  getDisplayAuxCore,
  getPlayerBuild,
  getRelicStacks,
  hasRelic,
  maxAmmoFor,
  repairHull,
  switchMainGun,
  syncBuildCapacities,
} from '../state';
import type { EliteAffixId, EnemyShield, PendingVolley, PlayerBuildState, RunState, VaultCrateKind } from '../types';
import { spawnScrapCoin, updateScrapCoins } from './lootSystem';
import { applyBattleStartLaws, hasLiveNullifyElite, onEnemyKilled, rollEliteAffixes, spawnScout, updateFoes } from './foeSystem';
import { grantSubAmmoOnKill, refillMagazine, resetBattlePassives, returnOneRound, updatePlayerPassives } from './playerPassives';
import { chillFoe, frostShellLevel, getFoe, handlePlayerVirtualSub, onFrostShellKill } from './specialWeapons';
import { isStrike, pushStrike, resolveStrike, trackStrike } from './strikes';
import { updateLasers } from './laserSystem';

/** Gold economy (scrap coins dropped on kill) */
export const GOLD_PER_KILL = { normal: 4, red: 12, elite: 30, boss: 60 } as const;
export const GOLD_PER_BATTLE_CLEAR = 20;
export const GOLD_PERFECT_BONUS = 20;
/** Scrap Crane: extra battle-clear Gold per stack */
export const SCRAP_CRANE_GOLD = 15;
/** Aegis Dynamo: ms without damage before 1 shield recharges */
export const SHIELD_REGEN_DELAY_MS = 8000;
export const SHIELD_REGEN_STACK_MS = 2000;
/** Any single hit on a player deals at most this much (boss lasers / AP shells hit for 2) */
export const PLAYER_MAX_DAMAGE_PER_HIT = 2;
/** Bosses take at most this much per hit so burst weapons can't skip the fight */
export const BOSS_MAX_DAMAGE_PER_HIT = 5;
/** Co-op (2P) difficulty scaling: bosses have 2x HP, elites have 1.5x HP */
export const COOP_BOSS_HP_MULT = 2;
export const COOP_ELITE_HP_MULT = 1.5;
/** Brief invulnerability after losing Hull / after the Shield breaks */
export const HULL_HIT_INVULN_MS = 750;
export const SHIELD_BREAK_INVULN_MS = 1000;
export const SHIELD_ABSORB_INVULN_MS = 750;
export const PLAYER_HIT_FLASH_MS = 250;
/** Enemy shields (Aegis elites, some bosses): ms without damage before one layer regrows */
export const ENEMY_SHIELD_REGEN_MS = { elite: 5000, boss: 8500 } as const;

function findEnemyShield(run: RunState, tankId: number): EnemyShield | undefined {
  return run.elites.find((e) => e.tankId === tankId)?.shield ?? run.bosses.find((b) => b.tankId === tankId)?.shield;
}

/** True while a mine blast is being applied: a ground hazard, so enemy shield layers only stop shots */
let mineBlastActive = false;
/** Tick when a player mine triggered on an enemy (for mine-kill unlock tracking) */
let lastPlayerMineTick = -1;

/** Enemy shield layers left on a tank (0 when it has none) */
export function enemyShieldLayers(run: RunState, tankId: number): number {
  return findEnemyShield(run, tankId)?.layers ?? 0;
}

/**
 * Center damage the engine explosion of a `level` mine deals (createExplosion: power 250 + 25*level).
 * Lv1/Lv2 = 3, Lv3 = 4.
 */
export function mineBlastDamage(level: number): number {
  const lvl = Math.max(0, Math.min(3, level));
  return Math.max(1, Math.round(((250 + lvl * 25) * 1000) / 100000 + 0.25));
}

let frostShatterActive = false;

/** Applies mine blast damage that the engine explosion would skip (boss phase invulnerability / shield layers) */
export function applyMineBlast(
  engine: GameEngine,
  tank: TankEntity,
  damage: number,
  team: number,
  ownerId: number
): void {
  mineBlastActive = true;
  try {
    engine.damageTank(tank, damage, team, ownerId, true);
  } finally {
    mineBlastActive = false;
  }
}

/** Enemy shield takes the whole hit (returns true) and every hit resets its regen timer */
export function absorbEnemyShieldHit(engine: GameEngine, run: RunState, tank: TankEntity): boolean {
  if (mineBlastActive) return false; // ground blasts bypass the shield bubble
  const sh = findEnemyShield(run, tank.id);
  if (!sh) return false;
  sh.regenMs = 0;
  if (sh.layers <= 0) return false;
  sh.layers -= 1;
  engine.playSfx('HitTank2');
  if (sh.layers === 0) {
    engine.spawnFloatingText('SHIELD DOWN', tank.x - 8, tank.y - 12, 'Text2', {
      kind: 'localized',
      en: 'SHIELD DOWN',
      zh: '护盾击破',
    });
  }
  return true;
}

function updateEnemyShields(engine: GameEngine, run: RunState, dt: number): void {
  if (engine.state !== 'playing') return;
  const speedMult = hasActLaw(run, 'reactive_plating') ? 0.7 : 1;
  const regen = (sh: EnemyShield | undefined, delayMs: number, tankId: number) => {
    if (!sh || sh.layers >= sh.max) return;
    sh.regenMs += dt;
    if (sh.regenMs < delayMs * speedMult) return;
    sh.regenMs = 0;
    sh.layers += 1;
    const tank = engine.tanks.find((t) => t.id === tankId && !t.dead);
    if (tank) {
      engine.spawnFloatingText('+1 SHIELD', tank.x, tank.y - 10, 'Text2', { kind: 'localized', en: '+1 SHIELD', zh: '+1 护盾' });
    }
  };
  for (const em of run.elites) regen(em.shield, ENEMY_SHIELD_REGEN_MS.elite, em.tankId);
  for (const bm of run.bosses) {
    // Hive Carrier manages its own hatch-driven shield regeneration timer
    if (bm.bossId === 'hive_carrier') continue;
    regen(bm.shield, ENEMY_SHIELD_REGEN_MS.boss, bm.tankId);
  }
}

function buildForPlayerTank(run: RunState, tank: TankEntity): PlayerBuildState {
  return getPlayerBuild(run, tank.playerNum as 1 | 2);
}

function spawnPlayerMine(engine: GameEngine, run: RunState, team: number, ownerId: number, px: number, py: number, level: number): void {
  const tx = Math.max(2, Math.min(MAP_COLS - 3, Math.round(px / TILE_SIZE)));
  const ty = Math.max(2, Math.min(MAP_ROWS - 3, Math.round(py / TILE_SIZE)));
  if (engine.mines.some((m) => !m.dead && m.tileX === tx && m.tileY === ty)) return;
  engine.mines.push({
    id: run.nextLocalId++ + 600000,
    tileX: tx,
    tileY: ty,
    x: tx * TILE_SIZE + 8,
    y: ty * TILE_SIZE + 8,
    team,
    ownerId,
    level,
    life: 3,
    armMs: 300,
    alpha: 1,
    animPhase: 0,
    dead: false,
  });
}

/** Timed mine-slow duration by mine level (L1=10s, L2=15s, L3=20s) */
export const MINE_SLOW_DURATION_MS: Readonly<Record<number, number>> = {
  1: 10000,
  2: 15000,
  3: 20000,
};

export function getMineSlowDurationMs(mineLevel: number): number {
  const lv = Math.max(1, Math.min(3, Math.round(mineLevel)));
  return MINE_SLOW_DURATION_MS[lv] ?? 10000;
}

/** Converts vanilla permanent mine-slow on players into a timed debuff (L1=10s, L2=15s, L3=20s),
 *  and lets player mines blast bosses even when the engine explosion would skip them. */
export function handleRoguelikeMineTrigger(engine: GameEngine, run: RunState, mine: MineEntity, tank: TankEntity): void {
  if (mine.team > 0 && !tank.isPlayer) {
    lastPlayerMineTick = engine.tickCount;
  }
  if (mine.team > 0 && !tank.isPlayer && run.bosses.some((bm) => bm.tankId === tank.id)) {
    // A blast is a ground hazard, not a shot: a phase-invulnerable boss takes it, and enemy shield
    // layers (which only stop shots) do not absorb it. When neither applies the engine blast lands.
    if (tank.invulnMs > 0 || enemyShieldLayers(run, tank.id) > 0) {
      applyMineBlast(engine, tank, mineBlastDamage(mine.level), mine.team, mine.ownerId);
    }
  }
  if (!tank.isPlayer || !tank.slowed) return;
  const b = buildForPlayerTank(run, tank);
  const dur = getMineSlowDurationMs(mine.level);
  if (dur > (b.mineSlowMs ?? 0)) {
    b.mineSlowMs = dur;
    b.mineSlowMaxMs = dur;
  }
  const secs = Math.round(dur / 1000);
  engine.spawnFloatingText(`SLOWED ${secs}S`, tank.x - 10, tank.y - 12, 'Text2', {
    kind: 'localized',
    en: `SLOWED ${secs}s`,
    zh: `缓速 ${secs}秒`,
  });
}

/** Dynamic kill target per treasure crate in Timed Annihilation (blitz), scaling by Act, player count, and Protocol */
export function getBlitzKillStep(act: number, playerCount: 1 | 2, protocol = 0): number {
  const actClamped = Math.max(1, act);
  const baseSolo = actClamped <= 3 ? 6 + actClamped * 4 : 18 + (actClamped - 3) * 3;
  const protoBonus = Math.floor(Math.max(0, protocol) / 3);
  const solo = baseSolo + protoBonus;
  return playerCount === 2 ? Math.round(solo * 1.5) : solo;
}

const BLITZ_CRATE_LIFE_MS = 25000;

function rollBlitzCrateKind(engine: GameEngine): VaultCrateKind {
  const r = engine.rng.random(100);
  if (r < 45) return 'gold';
  if (r < 75) return 'relic';
  return 'repair';
}

function spawnBlitzMilestoneCrate(engine: GameEngine, run: RunState, originX: number, originY: number): void {
  if (!run.vault) resetVaultState(run);
  const kind = rollBlitzCrateKind(engine);
  const before = engine.cookies.length;
  engine.spawnCookieAt(originX, originY, CRATE_COOKIE, BLITZ_CRATE_LIFE_MS);
  if (engine.cookies.length > before) {
    const last = engine.cookies[engine.cookies.length - 1];
    last.hideSprite = true;
    run.vault!.crates[String(last.id)] = kind;
    engine.playSfx('GetCookie');
    const en = kind === 'relic' ? 'RELIC CRATE DROP!' : kind === 'repair' ? 'REPAIR CRATE DROP!' : 'GOLD CRATE DROP!';
    const zh = kind === 'relic' ? '遗物宝箱空投！' : kind === 'repair' ? '维修宝箱空投！' : '金币宝箱空投！';
    engine.spawnFloatingText(en, originX - 24, originY - 14, 'Text', { kind: 'localized', en, zh });
  }
}

/** Called from afterStageLoad to initialize battle runtime state, Elites, Vault treasures, and Act Bosses */
export function initRoguelikeBattleField(engine: GameEngine, run: RunState): void {
  run.coins = [];
  hunterFieldCache.delete(engine);
  run.elites = [];
  run.bosses = [];
  run.blasts = [];
  run.lasers = [];
  run.volleys = [];
  run.ricochetCounts = {};
  run.foes = {};
  run.dangers = [];
  run.arcFx = [];
  run.beamFx = [];
  run.lawTimerMs = undefined;
  run.flagAutoGuardUsed = false;
  run.battleSurvivalElapsedMs = 0;
  run.battlePerfect = true;

  const isBlitz = run.battleNodeType === 'blitz';
  const isBoss = run.battleNodeType === 'boss';
  const isElite = run.battleNodeType === 'elite';
  const isVault = run.battleNodeType === 'vault';

  if (run.battleWasEventAmbush) {
    engine.playSfx('SignIn');
    engine.spawnFloatingText('ELITE AMBUSH!', 260, 180, 'Text', {
      kind: 'localized',
      en: 'ELITE AMBUSH!',
      zh: '遭遇精英伏击！',
    });
  }

  run.battleNoFlag = isBlitz || isBoss;
  run.battleSurvivalTargetMs = isBlitz ? 45000 : 0;
  if (isBlitz) {
    const twoP: 1 | 2 = run.playerCount === 2 || engine.twoPlayerMode || engine.players[1]?.joined ? 2 : 1;
    run.battleBlitzKills = 0;
    run.battleBlitzNextMilestone = getBlitzKillStep(run.act, twoP, run.protocol);
    resetVaultState(run);
  } else {
    run.battleBlitzKills = undefined;
    run.battleBlitzNextMilestone = undefined;
  }

  // Flagless nodes (Blitz / Boss) remove the base entirely; otherwise only a short opening grace period
  if (run.battleNoFlag) engine.removeFlag();
  else engine.flag.invulnMs = 6000;
  // Gold replaces the vanilla score economy (no score popups, StageScore bonus or score 1UPs)
  engine.scoringEnabled = false;

  // Configure active players for single-life Roguelike combat
  engine.creditsLeft = 0;
  for (const p of engine.players) {
    if (!p.joined) continue;
    p.lives = 1;
    const b = getPlayerBuild(run, p.playerNum);
    syncBuildCapacities(b);
    b.shield = b.maxShield;
    b.shieldRegenTimerMs = 0;
    b.stillTimerMs = 0;
    b.distMovedPx = 0;
    b.speedBurstMs = hasRelic(b, 'nitro_canister') ? NITRO_BURST_MS : 0;
    b.mineTrailPx = 0;
    b.restlessMs = 0;
    b.mineSlowMs = 0;
    b.mineSlowMaxMs = 0;

    // Chameleon-X passive: shift Main Gun & Sub-Weapon before each battle (keeping levels) and refill sub ammo
    let shiftedNotice = false;
    if (b.chassisId === 'chameleon') {
      const mainPool = MAIN_GUNS.filter((g) => g.id !== b.mainGun);
      if (mainPool.length > 0) switchMainGun(b, mainPool[engine.rng.random(mainPool.length)].id);
      if (canSwapSubWeapon(b)) {
        const subPool = SUB_WEAPONS.filter((w) => w !== b.subWeapon);
        if (subPool.length > 0) b.subWeapon = subPool[engine.rng.random(subPool.length)];
      }
      b.specialAmmo = Math.max(b.specialAmmo, subAmmoBase(b.subWeapon));
      shiftedNotice = true;
    }

    // Sub-weapon ammo is a run resource: it carries over exactly between battles, with no free top-up.
    // Crates / refits are the way back to ammo; Bandolier is the only relic that still hands out a crate at battle start.
    b.specialAmmo = Math.min(maxAmmoFor(b.subWeapon, b), b.specialAmmo);
    const bandolierStacks = getRelicStacks(b, 'bandolier');
    if (bandolierStacks > 0) {
      b.specialAmmo = Math.min(
        maxAmmoFor(b.subWeapon, b),
        b.specialAmmo + ammoCookieRefillFor(b.subWeapon) * bandolierStacks
      );
    }

    const tank = engine.tanks.find((t) => t.isPlayer && t.playerNum === p.playerNum && !t.dead);
    if (hasRelic(b, 'cursed_desperate_trigger') && b.hull > 1) {
      b.hull = Math.max(1, b.hull - 1);
    }
    if (tank) {
      tank.maxArmor = b.maxHull;
      tank.armor = Math.max(1, b.hull);
      tank.specialWeapon = subCarrierWeapon(b.subWeapon);
      tank.specialAmmo = hasRelic(b, 'cursed_gold_ammo') && b.gold >= 3 ? Math.max(1, b.specialAmmo) : b.specialAmmo;
      tank.auxItem = getDisplayAuxCore(b);
      tank.speedLvl = 1;
      // Vanilla powerLvl (Rapid spread, Fire/Explose/Mine level) is driven by the sub-weapon level
      tank.powerLvl = b.subLevel;
      if (shiftedNotice) {
        const gunDef = getMainGunDef(b.mainGun);
        const en = `SHIFT: ${resolveLocalizedText(gunDef.name, 'en')} + ${getLocalizedWeaponName(b.subWeapon, 'en')}`;
        const zh = `拟态：${resolveLocalizedText(gunDef.name, 'zh')} + ${getLocalizedWeaponName(b.subWeapon, 'zh')}`;
        engine.spawnFloatingText(en, tank.x - 16, tank.y - 12, 'Text2', { kind: 'localized', en, zh });
      }
    }
    resetBattlePassives(engine, run, b, tank);
  }
  if (!run.battleNoFlag && anyPlayerHasRelic(engine, run, 'cursed_fragile_base')) {
    run.flagMaxHp = 1;
    run.flagHp = Math.min(run.flagHp, 1);
    engine.guardFlag(false);
  }
  applyBattleStartLaws(engine, run);

  // Vault node: the variant drawn with the map places its treasure / guards / hazards
  if (isVault) getActiveVault(run)?.populate(engine, run);

  if (isBoss) {
    const boss = getBossBehavior(run.battleBossId);
    run.battleBossId = boss.spec.id;
    const seen = (run.stats.bossesEncountered ??= []);
    if (!seen.includes(boss.spec.id)) seen.push(boss.spec.id);
    // Endless loops scale the boss beyond its home Act (+45% HP per Act past it); 2P doubles Boss HP
    const hpMult =
      (1 + Math.max(0, run.act - actPoolOf(run.act)) * 0.45) *
      (run.protocol >= 9 ? 1.4 : 1) *
      (run.playerCount === 2 ? COOP_BOSS_HP_MULT : 1);
    boss.spawn({ engine, run }, hpMult);
  }

  if (isElite) {
    const eliteCount = run.act >= 2 ? 2 : 1;
    for (let i = 0; i < eliteCount; i++) {
      const archPool = run.act === 1 ? [7, 11, 13, 17] : [13, 15, 19, 23];
      const archId = archPool[engine.rng.random(archPool.length)];
      const sx = i === 0 ? 12 * TILE_SIZE : 28 * TILE_SIZE;
      const sy = 2 * TILE_SIZE;
      const tank = createEnemyTank(archId, sx, sy, DIFFICULTIES[engine.difficulty], engine.rng);
      promoteTankToElite(engine, run, tank);
      engine.tanks.push(tank);
    }
  }
}

export function promoteTankToElite(engine: GameEngine, run: RunState, tank: TankEntity, forced?: EliteAffixId[]): void {
  const affixes: EliteAffixId[] = forced ?? rollEliteAffixes(engine, run);

  // Elites get tougher with the Act, plus Protocol 1's +20% elite HP
  const baseScale = 1 + (run.act - 1) * 0.35;
  const protoScale = run.protocol >= 1 ? 1.2 : 1;
  const coopScale = run.playerCount === 2 ? COOP_ELITE_HP_MULT : 1;
  const hp = Math.max(6, Math.round(tank.maxArmor * 2.2 * baseScale * protoScale * coopScale));
  tank.maxArmor = hp;
  tank.armor = hp;
  tank.isRed = true;

  run.elites.push({
    tankId: tank.id,
    affixes,
    sapperCdMs: 3500,
    auraCdMs: 2500,
    maxHp: hp,
    shield: affixes.includes('aegis') ? { layers: 2, max: 2, regenMs: 0 } : undefined,
  });
}

/** Boss summons 2 escorts from the top spawn points every 20s (keeps pressure on during long fights) */
function updateBossSummons(engine: GameEngine, run: RunState, dt: number): void {
  if (engine.state !== 'playing' || engine.holdEnemyMs > 0) return;
  const bossIds = new Set(run.bosses.map((bm) => bm.tankId));
  for (const bm of run.bosses) {
    bm.summonCdMs -= dt;
    if (bm.summonCdMs > 0) continue;
    bm.summonCdMs = Math.round(BOSS_SUMMON_INTERVAL_MS * (bm.enraged ? 0.75 : 1));
    // Soft cap on live non-boss escorts so long fights don't flood the arena
    const liveEscorts = engine.tanks.filter((t) => !t.isPlayer && !t.dead && !bossIds.has(t.id)).length;
    if (liveEscorts >= 8) continue;
    const pool = run.act === 1 ? [0, 1, 4, 5] : run.act === 2 ? [4, 5, 8, 9] : [8, 9, 20, 21];
    for (const tx of [4, 36]) {
      const escort = createEnemyTank(
        pool[engine.rng.random(pool.length)],
        tx * TILE_SIZE,
        1 * TILE_SIZE,
        DIFFICULTIES[engine.difficulty],
        engine.rng
      );
      engine.tanks.push(escort);
    }
    const bossTank = engine.tanks.find((t) => t.id === bm.tankId && !t.dead);
    if (bossTank) {
      engine.spawnFloatingText('REINFORCEMENTS!', bossTank.x - 24, bossTank.y - 16, 'Text2', {
        kind: 'localized',
        en: 'REINFORCEMENTS!',
        zh: '敌军增援!',
      });
    }
  }
}

/** Called every 50Hz tick during playing/stage_out */
export function updateRoguelikeTick(engine: GameEngine, run: RunState, dt: number): void {
  if (!run.active || run.phase !== 'in_battle') return;

  // 1. Scrap Coins magnet & pickup
  updateScrapCoins(engine, run, dt);

  // 2. Timed Annihilation (blitz) timer, endless enemy pool top-up & crate pruning
  if (run.battleNodeType === 'blitz' && engine.state === 'playing') {
    run.battleSurvivalElapsedMs += dt;
    if (engine.enemyPool.length < 8) {
      const maxArch = Math.min(24, 8 + run.act * 6);
      for (let i = 0; i < 10; i++) {
        engine.enemyPool.push(engine.rng.random(maxArch));
      }
      engine.enemiesRemainingToSpawn = engine.enemyPool.length;
    }
    if (engine.tickCount % 25 === 0) pruneVaultCrates(engine, run);
  }

  // 3. Player passives & timers
  for (const pt of engine.tanks) {
    if (!pt.isPlayer || pt.dead || pt.spawnAnimMs > 0) continue;
    const b = buildForPlayerTank(run, pt);

    // Sync live hull/ammo back to build
    b.hull = pt.armor;
    if (hasRelic(b, 'cursed_gold_ammo') && b.gold >= 3 && pt.specialAmmo <= 0) {
      pt.specialAmmo = 1;
    }
    b.specialAmmo = pt.specialAmmo;
    pt.powerLvl = b.subLevel;
    pt.auxItem = getDisplayAuxCore(b);

    if (pt.speed === 0) {
      b.stillTimerMs = Math.min(2000, b.stillTimerMs + dt);
    } else {
      b.stillTimerMs = 0;
      b.distMovedPx += (pt.speed * dt) / 10000;
    }

    if ((b.speedBurstMs ?? 0) > 0) b.speedBurstMs = Math.max(0, (b.speedBurstMs ?? 0) - dt);

    if ((b.mineSlowMs ?? 0) > 0) {
      b.mineSlowMs = Math.max(0, (b.mineSlowMs ?? 0) - dt);
      if (b.mineSlowMs === 0) {
        b.mineSlowMaxMs = 0;
        if (pt.slowed) {
          pt.slowed = false;
          engine.spawnFloatingText('SPEED RESTORED', pt.x - 16, pt.y - 12, 'Text2', {
            kind: 'localized',
            en: 'SPEED RESTORED',
            zh: '移速恢复',
          });
        }
      }
    }

    // Sapper chassis passive: drop a free mine every 15 tiles (240px) driven (no limit; skips occupied tiles)
    if (b.chassisId === 'sapper' && b.distMovedPx >= 15 * TILE_SIZE) {
      b.distMovedPx = 0;
      spawnPlayerMine(engine, run, pt.team, pt.id, pt.x, pt.y, Math.max(1, b.subWeapon === WeaponType.Mine ? b.subLevel : 1));
    }
    updateExpansionPassives(engine, run, pt, b, dt);
    updatePlayerPassives(engine, run, pt, b, dt);

    // Aegis Dynamo: recharge 1 shield after standing still without taking damage (8s / 6s).
    // Paper-Thin Hull: recharge 1 shield every 6s without taking damage (movement allowed since max Hull = 1).
    // Paused while enemies are EMP-frozen so EMP Capacitor + Dynamo cannot loop indefinitely.
    const dynamo = getRelicStacks(b, 'shield_regenerator');
    const paperHull = hasRelic(b, 'cursed_paper_hull');
    const nullified = hasLiveNullifyElite(engine, run);
    if ((dynamo > 0 || paperHull) && b.shield < b.maxShield && engine.state === 'playing' && engine.holdEnemyMs <= 0 && !nullified) {
      const moving = pt.speed > 0;
      if (!paperHull && moving) {
        b.shieldRegenTimerMs = 0;
      } else {
        const dynamoDelay =
          dynamo > 0 && !moving ? SHIELD_REGEN_DELAY_MS - (dynamo - 1) * SHIELD_REGEN_STACK_MS : Infinity;
        const delayMs = Math.min(dynamoDelay, paperHull ? 8000 : Infinity);
        b.shieldRegenTimerMs += dt;
        if (b.shieldRegenTimerMs >= delayMs) {
          b.shieldRegenTimerMs = 0;
          b.shield = Math.min(b.maxShield, b.shield + 1);
          engine.spawnFloatingText('+1 SHIELD', pt.x, pt.y - 10, 'Text2', {
            kind: 'localized',
            en: '+1 SHIELD',
            zh: '+1 护盾',
          });
        }
      }
    } else if (b.shield >= b.maxShield) {
      b.shieldRegenTimerMs = 0;
    }

  }

  // 3b. Mine Lv3: landing launched enemies leave a ring of friendly fire (4 hull-sized blocks around them)
  for (const ft of engine.flyingTanks) {
    if (ft.dead || ft.tank.isPlayer || ft.attackerTeam <= 0) continue;
    const owner = getPlayerBuild(run, ft.attackerTeam as 1 | 2);
    if (owner.subWeapon !== WeaponType.Mine || owner.subLevel < 3) continue;
    if (ft.vz < 0 && ft.z + (ft.vz * dt) / 1000 <= 2) {
      const [tx, ty] = blockAt(ft.x + 16, ft.y + 16);
      spawnFireCross(engine, tx, ty, ft.attackerTeam, ft.attackerId, 1, undefined, false);
    }
  }

  // 4. Boss Relic: Orbital Beacon (every 6s drops a fast telegraphed strike on a random enemy)
  if (anyPlayerHasRelic(engine, run, 'boss_orbital_strike') && engine.state === 'playing' && engine.tickCount % 300 === 150) {
    const enemies = engine.tanks.filter((t) => !t.isPlayer && !t.dead && t.spawnAnimMs <= 0);
    if (enemies.length > 0) {
      const target = enemies[engine.rng.random(enemies.length)];
      run.blasts.push({
        id: run.nextLocalId++,
        x: target.x + 16,
        y: target.y + 16,
        radiusPx: 44,
        timerMs: 650,
        maxTimerMs: 650,
        level: 3,
        team: 1,
        ownerId: engine.tanks.find((t) => t.isPlayer)?.id ?? 1,
        kind: 'airstrike',
      });
    }
  }

  updateBossSummons(engine, run, dt);
  updateEnemyShields(engine, run, dt);
  updateFoes(engine, run, dt);

  // 5b. Boss-specific 50Hz ticks (pylons, auras, hazards)
  for (const bm of run.bosses.slice()) getBossBehavior(bm.bossId).tick?.({ engine, run }, bm, dt);
  getActiveVault(run)?.tick?.(engine, run, dt);

  // 6. Elite affix passive ticks (Sapper mine laying, Commander aura)
  for (let i = run.elites.length - 1; i >= 0; i--) {
    const em = run.elites[i];
    const tank = engine.tanks.find((t) => t.id === em.tankId && !t.dead);
    if (!tank) {
      run.elites.splice(i, 1);
      continue;
    }
    if (tank.spawnAnimMs > 0 || engine.holdEnemyMs > 0) continue;

    if (em.affixes.includes('sapper')) {
      em.sapperCdMs -= dt;
      if (em.sapperCdMs <= 0) {
        em.sapperCdMs = 4600;
        const tx = Math.max(2, Math.min(MAP_COLS - 3, Math.round(tank.x / TILE_SIZE)));
        const ty = Math.max(2, Math.min(MAP_ROWS - 3, Math.round(tank.y / TILE_SIZE)));
        const mx = tx * TILE_SIZE + 8;
        const my = ty * TILE_SIZE + 8;
        const nearFlag = !run.battleNoFlag && Math.max(Math.abs(mx - (engine.flag.x + 16)), Math.abs(my - (engine.flag.y + 16))) < 80;
        const ownedMines = engine.mines.filter((m) => !m.dead && m.team === 0 && m.ownerId === tank.id).length;
        if (!nearFlag && ownedMines < 4 && !engine.mines.some((m) => !m.dead && m.tileX === tx && m.tileY === ty)) {
          engine.mines.push({
            id: run.nextLocalId++ + 700000,
            tileX: tx,
            tileY: ty,
            x: mx,
            y: my,
            team: 0,
            ownerId: tank.id,
            level: Math.min(2, run.act),
            life: 3,
            armMs: 400,
            alpha: 0.9,
            animPhase: 0,
            dead: false,
          });
        }
      }
    }

  }

  // 8. Update Pending Telegraph Blasts (Volatile Elites, Boss Airstrikes, Orbital Strikes)
  for (let i = run.blasts.length - 1; i >= 0; i--) {
    const bl = run.blasts[i];
    trackStrike(engine, bl);
    bl.timerMs -= dt;
    if (bl.timerMs <= 0) {
      run.blasts.splice(i, 1);
      if (isStrike(bl)) {
        resolveStrike(engine, run, bl);
        continue;
      }
      engine.spawnExplosion(bl.x, bl.y, bl.team, bl.ownerId, bl.level);
      engine.playSfx('ExploseShort1');
    }
  }

  // 8b. Delayed main-cannon follow-up shells
  updatePendingVolleys(engine, run, dt);

  // 9. Update Telegraphed Lasers & Fired Beam FX (snipers, Prism elites, bosses, future player lasers)
  updateLasers(engine, run, dt);
}

/** Px tolerance for "same row / column" when a hunter lines up a shot (tanks are 32px wide) */
const HUNTER_ALIGN_PX = 12;
/** Control ticks (25Hz) a hunter keeps a sidestep heading after being blocked by another tank */
const HUNTER_DETOUR_TICKS = 10;
/** Path cost of a 2x2 step: open ground vs. a destructible wall the hunter has to shoot through */
const HUNTER_STEP_COST = 1;
const HUNTER_WALL_COST = 6;
const HUNTER_UNREACHABLE = 1 << 30;

/**
 * Weighted BFS distance field (tank 2x2 footprint, internal tile coords) toward a target tile.
 * Iron / crystal / water / border are impassable; bricks & concrete cost extra (hunters shoot them).
 * Recomputed once per tick per target from the live map, so it is deterministic across lockstep peers.
 */
const hunterFieldCache = new WeakMap<GameEngine, { tick: number; fields: Map<number, Int32Array> }>();

function getHunterField(engine: GameEngine, targetTx: number, targetTy: number): Int32Array {
  let cache = hunterFieldCache.get(engine);
  if (!cache || cache.tick !== engine.tickCount) {
    cache = { tick: engine.tickCount, fields: new Map() };
    hunterFieldCache.set(engine, cache);
  }
  const key = targetTy * MAP_COLS + targetTx;
  const cached = cache.fields.get(key);
  if (cached) return cached;

  const map = engine.map;
  const stepCost = (tx: number, ty: number): number => {
    if (tx < 1 || ty < 1 || tx > MAP_COLS - 3 || ty > MAP_ROWS - 3) return -1;
    let wall = false;
    for (let oy = 0; oy <= 1; oy++) {
      for (let ox = 0; ox <= 1; ox++) {
        const t1 = map.get1(tx + ox, ty + oy);
        const t0 = map.get0(tx + ox, ty + oy);
        if (t1 >= 56 || (t0 >= 4 && t0 <= 7)) return -1;
        if (t1 >= 24) wall = true;
      }
    }
    return wall ? HUNTER_WALL_COST : HUNTER_STEP_COST;
  };

  const field = new Int32Array(MAP_COLS * MAP_ROWS).fill(HUNTER_UNREACHABLE);
  // Bucket queue (Dial's algorithm): step costs are small integers
  const buckets: number[][] = [[key]];
  field[key] = 0;
  for (let d = 0; d < buckets.length; d++) {
    const bucket = buckets[d];
    if (!bucket) continue;
    for (let i = 0; i < bucket.length; i++) {
      const idx = bucket[i];
      if (field[idx] !== d) continue;
      const cx = idx % MAP_COLS;
      const cy = (idx - cx) / MAP_COLS;
      for (let dir = 0; dir < 4; dir++) {
        const nx = cx + DIR_DX[dir];
        const ny = cy + DIR_DY[dir];
        const cost = stepCost(nx, ny);
        if (cost < 0) continue;
        const nIdx = ny * MAP_COLS + nx;
        const nd = d + cost;
        if (nd < field[nIdx]) {
          field[nIdx] = nd;
          (buckets[nd] ??= []).push(nIdx);
        }
      }
    }
  }
  cache.fields.set(key, field);
  return field;
}

/**
 * Survival Blitz hunter AI (replaces vanilla wander / flag-seeking via beforeEnemyAiControl):
 * follows a path field to the nearest player (blasting through bricks on the way) and turns to
 * fire as soon as it shares a row or column with its target.
 * `aiTickCounter` (unused once vanilla control is cancelled) holds the remaining sidestep ticks.
 */
export function runHunterAiControl(engine: GameEngine, tank: TankEntity, forcedTarget?: TankEntity): void {
  const target = forcedTarget ?? getNearestPlayer(engine, tank.x, tank.y);
  if (!target) {
    engine.commandTank(tank, 4);
    return;
  }
  const dx = target.x - tank.x;
  const dy = target.y - tank.y;
  const alignedCol = Math.abs(dx) <= HUNTER_ALIGN_PX;
  const alignedRow = Math.abs(dy) <= HUNTER_ALIGN_PX;
  const horiz: Direction = dx >= 0 ? Direction.Right : Direction.Left;
  const vert: Direction = dy >= 0 ? Direction.Down : Direction.Up;

  const tx = Math.round(tank.x / TILE_SIZE);
  const ty = Math.round(tank.y / TILE_SIZE);
  const field = getHunterField(engine, Math.round(target.x / TILE_SIZE), Math.round(target.y / TILE_SIZE));
  const at = (x: number, y: number) =>
    x < 0 || y < 0 || x >= MAP_COLS || y >= MAP_ROWS ? HUNTER_UNREACHABLE : field[y * MAP_COLS + x];

  const blocked = tank.speed === 0 && tank.dir === tank.aiMoveDir;
  // Only re-steer once the tank has reached the next tile boundary (same rule as vanilla 0x494d7c)
  const readyToSteer =
    tank.speed === 0 ||
    (tank.dir === Direction.Up && ty * TILE_SIZE <= tank.y) ||
    (tank.dir === Direction.Right && tx * TILE_SIZE >= tank.x) ||
    (tank.dir === Direction.Down && ty * TILE_SIZE >= tank.y) ||
    (tank.dir === Direction.Left && tx * TILE_SIZE <= tank.x);

  let desired: Direction | 4 = tank.aiMoveDir;
  if (alignedCol || alignedRow) {
    // Lined up: turn to face the target (and fire below)
    desired = alignedCol ? vert : horiz;
    tank.aiTickCounter = 0;
  } else if (tank.aiTickCounter > 0 && !blocked) {
    tank.aiTickCounter--;
  } else if (readyToSteer) {
    let best = at(tx, ty);
    let bestDir: Direction | 4 = 4;
    for (let d = 0; d < 4; d++) {
      const nd = at(tx + DIR_DX[d], ty + DIR_DY[d]);
      if (nd < best || (nd === best && bestDir !== 4 && engine.rng.random(2) === 0)) {
        best = nd;
        bestDir = d as Direction;
      }
    }
    desired = bestDir === 4 ? (Math.abs(dx) >= Math.abs(dy) ? horiz : vert) : bestDir;
    if (blocked && desired === tank.dir && !map2x2HasWall(engine, tx + DIR_DX[desired], ty + DIR_DY[desired])) {
      // Blocked by another tank: sidestep for a moment
      desired = ((tank.dir + (engine.rng.random(2) === 0 ? 1 : 3)) & 3) as Direction;
      tank.aiTickCounter = HUNTER_DETOUR_TICKS;
    }
  }
  tank.aiMoveDir = desired;
  engine.commandTank(tank, desired);

  // Fire when lined up (facing the target) or when a destructible wall blocks the path
  const facingTarget = (alignedCol && tank.dir === vert) || (alignedRow && tank.dir === horiz);
  const wallInFront = map2x2HasWall(engine, tx + DIR_DX[tank.dir], ty + DIR_DY[tank.dir]);
  if ((facingTarget || (wallInFront && tank.dir === desired)) && tank.fireCooldownMs <= 0 && engine.rng.random(100) < 60) {
    const special = tank.specialAmmo > 0 && facingTarget && engine.rng.random(4) === 0;
    engine.tryFireWeapon(tank, special ? tank.specialWeapon : WeaponType.Normal);
  }
}

function map2x2HasWall(engine: GameEngine, tx: number, ty: number): boolean {
  for (let oy = 0; oy <= 1; oy++) {
    for (let ox = 0; ox <= 1; ox++) {
      const t1 = engine.map.get1(tx + ox, ty + oy);
      if (t1 >= 24 && t1 < 56) return true;
    }
  }
  return false;
}

/** Nitro Canister: battle-start speed burst (shares the Adrenaline Injector timer) */
export const NITRO_BURST_MS = 4000;
/** Trail Dispenser: px driven per free mine (15 tiles) */
export const TRAIL_DISPENSER_PX = 15 * TILE_SIZE;
/** Afterburner (Boss): ticks between flames dropped while moving */
export const AFTERBURNER_TICKS = 8;
/** Restless Engine (cursed): ms of idling that cost 1 Hull */
export const RESTLESS_IDLE_MS = 3000;
/** Leech Rounds (Boss): every Nth kill this run repairs 1 Hull */
export const LEECH_ROUNDS_EVERY = 12;
/** Momentum Barrier: every Nth combo step recharges 1 Shield */
export const MOMENTUM_BARRIER_EVERY = 3;
/** Buddy Beacon: Gold per partner kill per stack */
export const BUDDY_BEACON_GOLD = 3;
/** Interest Ledger: % of current Gold paid after a won battle, capped */
export const INTEREST_PCT = 10;
export const INTEREST_MAX = 30;
/** Vanilla combo window (0x498dac) that Streak Banner / Berserker Chip rescale */
const COMBO_WINDOW_MS = 3600;

/** Per-tick passives of expansion relics (mine trail, afterburner, ammo printer, restless engine) */
function updateExpansionPassives(engine: GameEngine, run: RunState, pt: TankEntity, b: PlayerBuildState, dt: number): void {
  const playing = engine.state === 'playing';
  const moved = pt.speed > 0 ? (pt.speed * dt) / 10000 : 0;

  if (hasRelic(b, 'trail_dispenser')) {
    b.mineTrailPx = (b.mineTrailPx ?? 0) + moved;
    if (b.mineTrailPx >= TRAIL_DISPENSER_PX) {
      b.mineTrailPx = 0;
      spawnPlayerMine(engine, run, pt.team, pt.id, pt.x, pt.y, Math.max(1, b.subWeapon === WeaponType.Mine ? b.subLevel : 1));
    }
  }

  if (hasRelic(b, 'boss_afterburner') && playing && moved > 0 && engine.tickCount % AFTERBURNER_TICKS === 0) {
    const [tx, ty] = blockBehind(pt);
    spawnFireBlock(engine, tx, ty, pt.team, pt.id, 0);
  }

  if (hasRelic(b, 'boss_ammo_printer') && playing && engine.tickCount % ammoPrinterTicks(b.subWeapon) === 0) {
    pt.specialAmmo = Math.min(maxAmmoFor(b.subWeapon, b), pt.specialAmmo + 1);
    b.specialAmmo = pt.specialAmmo;
  }

  if (hasRelic(b, 'cursed_restless_engine') && playing) {
    b.restlessMs = pt.speed === 0 ? (b.restlessMs ?? 0) + dt : 0;
    if (b.restlessMs >= RESTLESS_IDLE_MS) {
      b.restlessMs = 0;
      if (pt.armor > 1) {
        pt.armor -= 1;
        b.hull = pt.armor;
        run.battlePerfect = false;
        engine.spawnFloatingText('-1 HULL', pt.x, pt.y - 10, 'Text2', { kind: 'localized', en: '-1 HULL', zh: '-1 车体' });
      }
    }
  }
}

/** Berserker Chip (Boss): main-cannon damage bonus at this combo */
export const BERSERKER_COMBO = 3;
const BERSERKER_DAMAGE = 2;

/** Combo window after a kill: Streak Banner +50% per stack, Berserker Chip -25% */
export function getComboWindowMs(b: PlayerBuildState): number {
  const mult = (1 + getRelicStacks(b, 'streak_banner') * 0.5) * (hasRelic(b, 'boss_berserker_chip') ? 0.75 : 1);
  return Math.round(COMBO_WINDOW_MS * mult);
}

/** Double-Tap Trigger: every Nth main-cannon shot repeats after a short delay (every 3rd at 2 stacks) */
export const DOUBLE_TAP_EVERY = 4;
const DOUBLE_TAP_DELAY_MS = 120;
/** Pressure Chamber: every Nth main-cannon shot gets +1 damage per stack */
export const PRESSURE_CHAMBER_EVERY = 3;
/** Salvo Core: the extra shell follows the volley's first shell after this delay */
const SALVO_DELAY_MS = 80;

/**
 * Places a main-cannon shell at the barrel center plus a perpendicular offset (same formula as the
 * vanilla muzzle at 0x4934e3: x += dy * off, y += dx * off).
 */
function placeAtMuzzle(tank: TankEntity, bullet: { x: number; y: number; dir: Direction }, off: number): void {
  const dx = DIR_DX[bullet.dir];
  const dy = DIR_DY[bullet.dir];
  bullet.x = tank.x + (dx + 1) * 8 + dy * off;
  bullet.y = tank.y + (dy + 1) * 8 + dx * off;
}

function fireMainShell(engine: GameEngine, tank: TankEntity, v: PendingVolley): void {
  const shell = engine.spawnBullet({
    weapon: WeaponType.Normal,
    dir: tank.dir,
    team: tank.team,
    ownerId: tank.id,
    x: 0,
    y: 0,
    life: v.life,
    speed: v.speed,
    accel: v.accel,
    maxSpeed: v.maxSpeed,
    lifetimeMs: v.lifetimeMs,
    perpSpread: v.spread,
    noIntercept: v.noIntercept,
  });
  placeAtMuzzle(tank, shell, v.offsetPx);
}

/** Fires due follow-up shells (Twin Lv3 ripple, Double-Tap) from the tank's current barrel */
function updatePendingVolleys(engine: GameEngine, run: RunState, dt: number): void {
  for (let i = run.volleys.length - 1; i >= 0; i--) {
    const v = run.volleys[i];
    v.timerMs -= dt;
    if (v.timerMs > 0) continue;
    run.volleys.splice(i, 1);
    const tank = engine.tanks.find((t) => t.id === v.ownerId && !t.dead);
    if (!tank || engine.state !== 'playing') continue;
    fireMainShell(engine, tank, v);
    engine.playSfx('S_Normal');
  }
}

/**
 * Main-cannon firing patterns (muzzle sway, multi-shell volleys, ripple fire, fans) and
 * Rapid Lv3 angled tracers. The engine's shell becomes the volley's first shell.
 */
export function handleAfterBulletSpawn(
  engine: GameEngine,
  run: RunState,
  tank: TankEntity,
  bulletId: number,
  weapon: WeaponType
): void {
  if (!tank.isPlayer) return;
  const b = buildForPlayerTank(run, tank);
  const main = engine.bullets.find((x) => x.id === bulletId);
  if (!main) return;

  if (weapon === WeaponType.Normal) {
    const p = getMainGunProfile(b.mainGun, b.mainLevel);
    const shot = b.mainShotCount;
    b.mainShotCount = (shot + 1) & 0xffff;
    const recycler = getRelicStacks(b, 'shell_recycler');
    if (recycler > 0 && (shot + 1) % shellRecyclerShots(b.subWeapon) === 0) {
      tank.specialAmmo = Math.min(maxAmmoFor(b.subWeapon, b), tank.specialAmmo + recycler);
      b.specialAmmo = tank.specialAmmo;
    }
    if (hasRelic(b, 'boss_berserker_chip') && (engine.players[b.playerNum - 1]?.combos ?? 0) >= BERSERKER_COMBO) {
      main.life += BERSERKER_DAMAGE;
    }
    const pressure = getRelicStacks(b, 'pressure_chamber');
    if (pressure > 0 && (shot + 1) % PRESSURE_CHAMBER_EVERY === 0) main.life += pressure;
    // Muzzle sway follows the main gun (vanilla ties it to powerLvl, which is the sub-weapon level here)
    const sway = getMuzzleSway(p.muzzle, shot);
    const base = { life: main.life, speed: main.speed, accel: main.accel, maxSpeed: main.maxSpeed, lifetimeMs: main.lifetimeMs, ...(main.noIntercept ? { noIntercept: true } : {}) };

    p.shells.forEach((s, i) => {
      const offsetPx = s.off + sway.off;
      const spread = s.spread + sway.spread;
      if (i === 0) {
        placeAtMuzzle(tank, main, offsetPx);
        main.perpSpread = spread;
      } else if (s.delayMs > 0) {
        run.volleys.push({ ownerId: tank.id, timerMs: s.delayMs, offsetPx, spread, ...base });
      } else {
        fireMainShell(engine, tank, { ownerId: tank.id, timerMs: 0, offsetPx, spread, ...base });
      }
    });

    if (hasRelic(b, 'salvo_core')) {
      const s0 = p.shells[0];
      run.volleys.push({ ownerId: tank.id, timerMs: SALVO_DELAY_MS + s0.delayMs, offsetPx: s0.off + sway.off, spread: s0.spread + sway.spread, ...base });
    }

    const tapEvery = getRelicStacks(b, 'double_tap') >= 2 ? DOUBLE_TAP_EVERY - 1 : DOUBLE_TAP_EVERY;
    if (hasRelic(b, 'double_tap') && (shot + 1) % tapEvery === 0) {
      for (const s of p.shells) {
        run.volleys.push({
          ownerId: tank.id,
          timerMs: DOUBLE_TAP_DELAY_MS + s.delayMs,
          offsetPx: s.off - sway.off,
          spread: s.spread - sway.spread,
          ...base,
        });
      }
    }
    if (hasRelic(b, 'cursed_overheated_bore') && (shot + 1) % 12 === 0) {
      const tx = Math.floor((tank.x + 16) / TILE_SIZE);
      const ty = Math.floor((tank.y + 16) / TILE_SIZE);
      engine.spawnFire(tx, ty, 0, 0, 0, 5000);
    }
    return;
  }

  // Black-Market Shells: sub-weapon shots spend 5 Gold instead of ammo when affordable
  if (hasRelic(b, 'cursed_gold_ammo') && b.gold >= 5) {
    b.gold -= 5;
    tank.specialAmmo = Math.min(maxAmmoFor(b.subWeapon, b), tank.specialAmmo + 1);
    b.specialAmmo = tank.specialAmmo;
  }

  if (weapon === WeaponType.Explose && handlePlayerVirtualSub(engine, run, tank, b, main)) return;

  // Rapid Lv2 already refunds every 3rd shot (the vanilla Lv3 perk arrives one level early)
  if (weapon === WeaponType.Rapid && b.subWeapon === WeaponType.Rapid && b.subLevel === 2 && tank.shotCounter % 3 === 0) {
    tank.specialAmmo = Math.min(maxAmmoFor(b.subWeapon, b), tank.specialAmmo + 1);
    b.specialAmmo = tank.specialAmmo;
  }

  if (weapon === WeaponType.Rapid && b.subWeapon === WeaponType.Rapid && b.subLevel >= 3) {
    for (const sp of [-2, 2]) {
      engine.spawnBullet({
        weapon,
        dir: main.dir,
        team: main.team,
        ownerId: main.ownerId,
        x: main.x,
        y: main.y,
        powerLvl: main.powerLvl,
        life: main.life,
        speed: main.speed,
        maxSpeed: main.maxSpeed,
        lifetimeMs: main.lifetimeMs,
        perpSpread: sp,
      });
    }
  }
}

/**
 * Main-cannon wall hits: Breacher Warhead smashes brick for free, Railgun Lv3 passes through breakable
 * walls, Ricochet guns / Ricochet Alloy reverse the shell. Returns true to cancel the wall's life cost.
 */
export function handleBulletHitWall(
  engine: GameEngine,
  run: RunState,
  bullet: { id: number; team: number; ownerId: number; weapon: WeaponType; dir: Direction; x: number; y: number; life: number },
  hitTiles: readonly (readonly [number, number])[],
  maxWallCost = 0
): boolean {
  if (bullet.team <= 0) return false;
  // Frost Prism: Frost shells (Rapid carrier) ricochet once off walls
  if (bullet.weapon !== WeaponType.Normal) {
    if (frostShellLevel(run, bullet.id) > 0) {
      const b = getPlayerBuild(run, bullet.team as 1 | 2);
      const key = String(bullet.id);
      if (hasRelic(b, 'frost_prism') && (run.ricochetCounts[key] ?? 0) < 1) {
        run.ricochetCounts[key] = 1;
        const intoWall = bullet.dir;
        bullet.dir = ((intoWall + 2) & 3) as Direction;
        bullet.x -= DIR_DX[intoWall] * 6;
        bullet.y -= DIR_DY[intoWall] * 6;
        engine.playSfx('HitWall');
        return true;
      }
    }
    return false;
  }
  const owner = engine.tanks.find((t) => t.id === bullet.ownerId && t.isPlayer);
  if (!owner) return false;
  const b = buildForPlayerTank(run, owner);
  const p = getMainGunProfile(b.mainGun, b.mainLevel);
  // Breacher Warhead: chipped brick (24..39) is cleared outright and the shell flies on at full damage.
  // Brick costs at most 2 life (full brick at life > 1), so a higher cost means concrete/iron was hit.
  if (hasRelic(b, 'breacher_warhead') && maxWallCost <= 2) {
    for (const [tx, ty] of hitTiles) {
      const t = engine.map.get1(tx, ty);
      if (t >= 24 && t < 40) engine.map.set1(tx, ty, -1);
    }
    if (hitTiles.every(([tx, ty]) => engine.map.get1(tx, ty) < 24)) return true;
  }
  // Railgun Lv3 tunnels on once the hit brick / concrete is destroyed, losing 1 damage per wall
  // (iron & walls that survived the hit still stop it)
  if (p.wallPierce && bullet.life > 1 && hitTiles.every(([tx, ty]) => engine.map.get1(tx, ty) < 24)) {
    bullet.life -= 1;
    return true;
  }
  const maxBounces = p.bounces + getRelicStacks(b, 'ricochet_alloy') + (hasRelic(b, 'boss_pinball') ? PINBALL_BOUNCES : 0);
  if (maxBounces <= 0) return false;

  const key = String(bullet.id);
  const used = run.ricochetCounts[key] ?? 0;
  if (used >= maxBounces) return false;

  run.ricochetCounts[key] = used + 1;
  const intoWall = bullet.dir;
  bullet.dir = ((bullet.dir + 2) & 3) as Direction;
  // Seeker Ricochet: leave the wall along the axis that points most toward the nearest enemy
  if (hasRelic(b, 'ricochet_seeker')) {
    const target = nearestEnemy(engine, bullet.x + 8, bullet.y + 8);
    if (target) {
      const dx = target.x + 16 - (bullet.x + 8);
      const dy = target.y + 16 - (bullet.y + 8);
      const seek = (Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? Direction.Right : Direction.Left) : dy >= 0 ? Direction.Down : Direction.Up) as Direction;
      if (seek !== intoWall) bullet.dir = seek;
    }
  }
  bullet.x += DIR_DX[bullet.dir] * 6;
  bullet.y += DIR_DY[bullet.dir] * 6;
  if (hasRelic(b, 'rubber_shells') && used < 3) bullet.life += 1;
  // Splinter Ricochet: each bounce of an original shell splits one sideways shell (splinters never split again)
  const splitKey = `split:${bullet.id}`;
  if (hasRelic(b, 'splinter_ricochet') && b.mainGun === 'ricochet' && !run.ricochetCounts[splitKey]) {
    const full = engine.bullets.find((x) => x.id === bullet.id);
    if (full) {
      const side = ((bullet.dir + (used % 2 === 0 ? 1 : 3)) & 3) as Direction;
      const splinter = engine.spawnBullet({
        weapon: WeaponType.Normal,
        dir: side,
        team: bullet.team,
        ownerId: bullet.ownerId,
        x: bullet.x,
        y: bullet.y,
        life: Math.max(1, bullet.life - 1),
        speed: full.speed,
        accel: full.accel,
        maxSpeed: full.maxSpeed,
        lifetimeMs: full.lifetimeMs,
      });
      run.ricochetCounts[`split:${splinter.id}`] = 1;
      run.ricochetCounts[String(splinter.id)] = maxBounces;
    }
  }
  engine.playSfx('HitWall');
  return true;
}

/** Pinball Core (Boss): extra main-cannon bounces */
export const PINBALL_BOUNCES = 3;

function nearestEnemy(engine: GameEngine, px: number, py: number): TankEntity | null {
  let best: TankEntity | null = null;
  let bestDist = Infinity;
  for (const e of engine.tanks) {
    if (e.isPlayer || e.dead || e.spawnAnimMs > 0) continue;
    const d = Math.hypot(e.x + 16 - px, e.y + 16 - py);
    if (d < bestDist) {
      bestDist = d;
      best = e;
    }
  }
  return best;
}

/** Impact effects: Incendiary Tip, Fire Lv3, AP Lv3 shockwave, Explose Lv3 echo blast */
export function handleBulletKill(
  engine: GameEngine,
  run: RunState,
  bullet: { id: number; team: number; ownerId: number; weapon: WeaponType; x: number; y: number; powerLvl: number }
): void {
  delete run.ricochetCounts[String(bullet.id)];
  delete run.ricochetCounts[`split:${bullet.id}`];
  onFrostShellKill(engine, run, bullet);
  if (bullet.team <= 0) return;

  const owner = engine.tanks.find((t) => t.id === bullet.ownerId && t.isPlayer);
  if (!owner) return;
  const b = buildForPlayerTank(run, owner);
  const tx = Math.floor((bullet.x + 8) / TILE_SIZE);
  const ty = Math.floor((bullet.y + 8) / TILE_SIZE);

  if (bullet.weapon === WeaponType.Normal && hasRelic(b, 'incendiary_tip')) {
    engine.spawnFire(tx, ty, bullet.team, bullet.ownerId, 1);
  }

  if (b.subLevel < 3 || subCarrierWeapon(b.subWeapon) !== bullet.weapon || b.subWeapon !== bullet.weapon) return;

  if (bullet.weapon === WeaponType.Explose) {
    run.blasts.push({
      id: run.nextLocalId++,
      x: bullet.x + 8,
      y: bullet.y + 8,
      radiusPx: 36,
      timerMs: 350,
      maxTimerMs: 350,
      level: 1,
      team: bullet.team,
      ownerId: bullet.ownerId,
      kind: 'airstrike',
    });
  } else if (bullet.weapon === WeaponType.Fire || bullet.weapon === WeaponType.Armor) {
    engine.spawnExplosion(bullet.x + 8, bullet.y + 8, bullet.team, bullet.ownerId, 1);
  }
}

/** Kill rewards, Elite/Boss death triggers, ammo regen & on-kill relics */
export function handleRoguelikeTankKilled(
  engine: GameEngine,
  run: RunState,
  tank: TankEntity,
  attackerTeam: number,
  attackerId: number
): void {
  if (tank.isPlayer) return;

  run.stats.kills += 1;

  const eliteIdx = run.elites.findIndex((e) => e.tankId === tank.id);
  const eliteMeta = eliteIdx >= 0 ? run.elites[eliteIdx] : null;
  const foeBeforeDeath = getFoe(run, tank.id);
  const hadVeteranTraits = (foeBeforeDeath?.traits.length ?? 0) > 0;
  const wasChilled = (foeBeforeDeath?.chillMs ?? 0) > 0;
  let spawnedVolatile = false;
  if (eliteMeta) {
    run.elites.splice(eliteIdx, 1);
    run.stats.elitesKilled += 1;
    if (eliteMeta.affixes.includes('reflect')) {
      run.stats.reflectElitesKilled = (run.stats.reflectElitesKilled ?? 0) + 1;
    }
    if (eliteMeta.affixes.includes('volatile')) {
      spawnedVolatile = true;
      run.blasts.push({
        id: run.nextLocalId++,
        x: tank.x + 16,
        y: tank.y + 16,
        radiusPx: 48,
        timerMs: 950,
        maxTimerMs: 950,
        level: 2,
        damage: 2,
        team: -1, // Neutral strike hurts nearby tanks without destroying the base Flag
        ownerId: tank.id,
        kind: 'volatile',
      });
    }
    if (eliteMeta.affixes.includes('splitter')) {
      for (const ox of [-16, 16]) spawnScout(engine, Math.max(16, Math.min(608, tank.x + ox)), tank.y);
    }
    if (hasActLaw(run, 'minefield_protocol')) {
      const tx = Math.round(tank.x / TILE_SIZE);
      const ty = Math.round(tank.y / TILE_SIZE);
      const mx = tx * TILE_SIZE + 16;
      const my = ty * TILE_SIZE + 16;
      const nearFlag = !run.battleNoFlag && Math.max(Math.abs(mx - (engine.flag.x + 16)), Math.abs(my - (engine.flag.y + 16))) < 80;
      if (!nearFlag && canPlaceMineAt(engine, tx, ty)) placeMine(engine, run, tx, ty, 0, 0, 0);
    }
  }
  if (!spawnedVolatile && hasActLaw(run, 'volatile_wrecks') && (eliteMeta || hadVeteranTraits)) {
    run.blasts.push({
      id: run.nextLocalId++,
      x: tank.x + 16,
      y: tank.y + 16,
      radiusPx: 40,
      timerMs: 1100,
      maxTimerMs: 1100,
      level: 1,
      damage: 1,
      team: -1,
      ownerId: tank.id,
      kind: 'volatile',
    });
  }
  onEnemyKilled(engine, run, tank, !!eliteMeta?.affixes.includes('commander'));

  // Timed Annihilation (blitz): every N kills drops a random Vault Treasure Crate as a random field drop
  if (run.battleNodeType === 'blitz') {
    const twoP: 1 | 2 = run.playerCount === 2 || engine.twoPlayerMode || engine.players[1]?.joined ? 2 : 1;
    const step = getBlitzKillStep(run.act, twoP, run.protocol);
    const kills = (run.battleBlitzKills ?? 0) + 1;
    run.battleBlitzKills = kills;
    let next = run.battleBlitzNextMilestone ?? step;
    while (kills >= next) {
      spawnBlitzMilestoneCrate(engine, run, tank.x, tank.y);
      next += step;
    }
    run.battleBlitzNextMilestone = next;
  }

  const bossIdx = run.bosses.findIndex((b) => b.tankId === tank.id);
  const bossMeta = bossIdx >= 0 ? run.bosses[bossIdx] : null;
  if (bossMeta) {
    run.bosses.splice(bossIdx, 1);
    if (run.bosses.length === 0) {
      run.stats.bossesKilled += 1;
      engine.spawnFloatingText('BOSS DEFEATED!', tank.x - 24, tank.y - 16, 'Text', {
        kind: 'localized',
        en: 'BOSS DEFEATED!',
        zh: '战区首领已击毁!',
      });
      for (const e of engine.tanks) {
        if (!e.isPlayer && !e.dead && e.id !== tank.id) {
          e.dead = true;
          engine.spawnFx('_B_48', e.x + 16, e.y + 16);
        }
      }
      engine.enemyPool = [];
      engine.enemiesRemainingToSpawn = 0;
    } else {
      getBossBehavior(bossMeta.bossId).onPartKilled?.({ engine, run }, bossMeta, tank);
    }
  }

  if (attackerTeam !== 1 && attackerTeam !== 2) {
    // Kills by neutral sources (volatile blasts) still drop base gold
    spawnScrapCoin(run, tank.x + 16, tank.y + 16, bossMeta ? GOLD_PER_KILL.boss : eliteMeta ? GOLD_PER_KILL.elite : tank.isRed ? GOLD_PER_KILL.red : GOLD_PER_KILL.normal);
    return;
  }

  const b = getPlayerBuild(run, attackerTeam);
  if (eliteMeta && hasRelic(b, 'relay_beacon') && !b.relayBeaconUsed) {
    b.relayBeaconUsed = true;
    pushStrike(run, {
      x: tank.x + 16,
      y: tank.y + 16,
      radiusPx: 48,
      timerMs: 600,
      team: attackerTeam,
      ownerId: attackerId,
      damage: 3,
      kind: 'bombard',
    });
  }
  if (hasRelic(b, 'adrenaline_injector')) b.speedBurstMs = 3000;
  const redGold = GOLD_PER_KILL.red * (1 + getRelicStacks(b, 'bounty_ledger'));
  const bigGoldMult = hasRelic(b, 'tax_collector') ? 2 : 1;
  let baseGold = bossMeta ? GOLD_PER_KILL.boss * bigGoldMult : eliteMeta ? GOLD_PER_KILL.elite * bigGoldMult : tank.isRed ? redGold : GOLD_PER_KILL.normal;
  const combos = engine.players[attackerTeam - 1]?.combos ?? 0;
  if (hasRelic(b, 'streak_bounty') && combos >= 3) baseGold = Math.round(baseGold * 1.5);
  spawnScrapCoin(run, tank.x + 16, tank.y + 16, baseGold, attackerTeam);
  if (hasRelic(b, 'cursed_gamblers_die')) run.coins[run.coins.length - 1].lifeMs /= 2;
  applyExpansionKillEffects(engine, run, b, attackerTeam, combos);

  const attackerTank = engine.tanks.find((t) => t.id === attackerId && !t.dead);

  // Rail Capacitor (Railgun): kills refill the magazine; Autoloader: kills return 1 round
  if (attackerTank && hasRelic(b, 'rail_capacitor') && b.mainGun === 'railgun') refillMagazine(engine, run, b, attackerTank);
  else if (attackerTank && hasRelic(b, 'autoloader')) returnOneRound(engine, run, b, attackerTank);

  // Ammo Scavenger: kills bank toward one sub-weapon round (per-weapon cost, no per-kill regen)
  if (attackerTank) grantSubAmmoOnKill(b, attackerTank);

  // Track player mine kills (unlocks Sapper Mole)
  if ((mineBlastActive || lastPlayerMineTick === engine.tickCount) && !tank.isPlayer) {
    run.stats.mineKills = (run.stats.mineKills ?? 0) + 1;
  }

  if (eliteMeta && (hasRelic(b, 'salvage_plating') || b.chassisId === 'revenant') && attackerTank) {
    const healAmt = getRelicStacks(b, 'salvage_plating') + (b.chassisId === 'revenant' ? 1 : 0);
    const healed = repairHull(b, healAmt);
    if (healed > 0) {
      attackerTank.armor = b.hull;
      engine.spawnFloatingText(`+${healed} HULL`, attackerTank.x, attackerTank.y - 14, 'Text2', {
        kind: 'localized',
        en: `+${healed} HULL`,
        zh: `+${healed} 车体`,
      });
    }
  }

  const cx = tank.x + 16;
  const cy = tank.y + 16;
  // The killing shell is still alive when onTankKilled fires (life is deducted after damage).
  // Main-cannon kills = a Normal shell of the attacker overlapping the wreck; everything else
  // (special shells, blasts, fire, mines) counts as a sub-weapon kill.
  const killedByMain = engine.bullets.some(
    (bl) =>
      !bl.dead &&
      bl.ownerId === attackerId &&
      bl.weapon === WeaponType.Normal &&
      Math.abs(bl.x + 8 - cx) <= 24 &&
      Math.abs(bl.y + 8 - cy) <= 24
  );

  if (killedByMain && hasRelic(b, 'explosive_fuse')) {
    engine.spawnExplosion(cx, cy, attackerTeam, attackerId, 0);
  }

  if (!killedByMain && hasRelic(b, 'shrapnel_pierce')) {
    const dirs = getRelicStacks(b, 'shrapnel_pierce') >= 2
      ? [Direction.Up, Direction.Right, Direction.Down, Direction.Left]
      : [Direction.Left, Direction.Right];
    for (const d of dirs) {
      engine.spawnBullet({
        weapon: WeaponType.Rapid,
        dir: d,
        team: attackerTeam,
        ownerId: attackerId,
        x: tank.x + 8,
        y: tank.y + 8,
        life: 1,
        speed: 9000,
        lifetimeMs: 900,
      });
    }
  }

  if (hasRelic(b, 'pyro_detonator')) {
    const tx = Math.floor(cx / TILE_SIZE);
    const ty = Math.floor(cy / TILE_SIZE);
    const nearFire = engine.fires.some(
      (f) => !f.dead && Math.abs(f.tileX - tx) <= 2 && Math.abs(f.tileY - ty) <= 2
    );
    if (nearFire) engine.spawnExplosion(cx, cy, attackerTeam, attackerId, 1);
  }

  // Seismic Detonator: every 5th / 4th / 3rd kill at 1 / 2 / 3 stacks
  const seismic = getRelicStacks(b, 'mine_magnetizer');
  if (seismic > 0 && run.stats.kills % (6 - seismic) === 0) {
    spawnPlayerMine(engine, run, attackerTeam, attackerId, tank.x, tank.y, 2);
  }

  // Cryo Shatter: killing a chilled enemy blasts nearby foes for 2 damage + chill (guarded against chain recursion)
  if (wasChilled && !frostShatterActive && hasRelic(b, 'frost_shatter')) {
    frostShatterActive = true;
    try {
      engine.spawnFx('_B_32B', cx, cy);
      engine.playSfx('ExploseShort1');
      for (const foe of engine.tanks.slice()) {
        if (foe.isPlayer || foe.dead || foe.id === tank.id || foe.spawnAnimMs > 0) continue;
        if (Math.hypot(foe.x + 16 - cx, foe.y + 16 - cy) <= 3 * TILE_SIZE) {
          chillFoe(run, foe, Math.max(1, b.subLevel));
          engine.damageTank(foe, 2, attackerTeam, attackerId, true);
        }
      }
    } finally {
      frostShatterActive = false;
    }
  }

  // Minelord Charter: every 2nd kill leaves a mine on the wreck
  if (hasRelic(b, 'boss_minelord') && run.stats.kills % 2 === 0) {
    spawnPlayerMine(engine, run, attackerTeam, attackerId, tank.x, tank.y, Math.max(1, b.subWeapon === WeaponType.Mine ? b.subLevel : 1));
  }
}

/** On-kill expansion relics that don't depend on the killing weapon (combo window, shields, hull, partner gold) */
function applyExpansionKillEffects(engine: GameEngine, run: RunState, b: PlayerBuildState, attackerTeam: 1 | 2, combos: number): void {
  const profile = engine.players[attackerTeam - 1];
  // Vanilla sets a 3.6s combo window right before onTankKilled; Streak Banner / Berserker Chip rescale it
  if (profile && (hasRelic(b, 'streak_banner') || hasRelic(b, 'boss_berserker_chip'))) profile.comboTimerMs = getComboWindowMs(b);

  const pt = engine.tanks.find((t) => t.isPlayer && t.playerNum === attackerTeam && !t.dead);
  if (hasRelic(b, 'momentum_barrier') && engine.holdEnemyMs <= 0 && combos > 0 && combos % MOMENTUM_BARRIER_EVERY === 0 && b.shield < b.maxShield) {
    b.shield += 1;
    if (pt) engine.spawnFloatingText('+1 SHIELD', pt.x, pt.y - 10, 'Text2', { kind: 'localized', en: '+1 SHIELD', zh: '+1 护盾' });
  }
  if (hasRelic(b, 'boss_leech_rounds') && run.stats.kills % LEECH_ROUNDS_EVERY === 0 && pt) {
    b.hull = pt.armor;
    if (repairHull(b, 1) > 0) {
      pt.armor = b.hull;
      engine.spawnFloatingText('+1 HULL', pt.x, pt.y - 14, 'Text2', { kind: 'localized', en: '+1 HULL', zh: '+1 车体' });
    }
  }
  // Buddy Beacon: the partner of the killer earns Gold (co-op only)
  if (run.playerCount === 2) {
    const partner = getPlayerBuild(run, attackerTeam === 1 ? 2 : 1);
    const beacon = getRelicStacks(partner, 'buddy_beacon');
    if (beacon > 0) addGold(run, partner.playerNum, BUDDY_BEACON_GOLD * beacon);
  }
}

/**
 * After a won battle: sync surviving hull/ammo, pay the clear bonus, and reward perfect battles.
 * Hull does NOT regenerate between battles (only Act transitions, Depots, shops and rare relics).
 */
export function applyPostBattleRecovery(engine: GameEngine, run: RunState): void {
  const builds = getActivePlayerBuilds(engine, run);
  const perfect = run.battlePerfect;
  for (const b of builds) {
    const tank = engine.tanks.find((t) => t.isPlayer && t.playerNum === b.playerNum && !t.dead);
    if (tank) {
      b.hull = Math.min(b.maxHull, Math.max(1, tank.armor));
      b.specialAmmo = tank.specialAmmo;
    } else {
      // Fallen 2P ally limps back with 1 Hull if the partner cleared the room
      b.hull = 1;
    }
    if (b.chassisId === 'bastion') repairHull(b, 1);
    if (perfect) repairHull(b, getRelicStacks(b, 'repair_nanites'));
    b.shield = b.maxShield;
  }
  // Field Medic Kit: each stack repairs the partner's Hull (co-op only)
  if (builds.length === 2) {
    for (const b of builds) {
      const medic = getRelicStacks(b, 'field_medic_kit');
      if (medic > 0) repairHull(builds[0] === b ? builds[1] : builds[0], medic);
    }
  }

  // Scavenger auto-collects any remaining eligible coins on the field at battle end
  for (const coin of run.coins) {
    const collector = builds.find(
      (b) => b.chassisId === 'scavenger' && (coin.owner === 0 || coin.owner === b.playerNum)
    );
    if (collector) {
      const stats = computeEffectiveBuildStats(run, collector);
      addGold(run, collector.playerNum, Math.max(1, Math.round(coin.value * stats.goldMult)));
    }
  }

  // Clear bonus goes to every player; scrap left on the field is lost (pick it up, or use Scrap Magnet / Scavenger)
  const rawBonus = GOLD_PER_BATTLE_CLEAR + (perfect ? GOLD_PERFECT_BONUS : 0);
  const bonus = run.protocol >= 2 ? Math.round(rawBonus * 0.85) : rawBonus;
  for (const b of builds) {
    // Interest Ledger pays on the Gold held before this battle's clear bonus
    const interest = hasRelic(b, 'interest_ledger') ? Math.min(INTEREST_MAX, Math.floor((b.gold * INTEREST_PCT) / 100)) : 0;
    const fragileBonus = hasRelic(b, 'cursed_fragile_base') ? 25 : 0;
    addGold(run, b.playerNum, bonus + fragileBonus + getRelicStacks(b, 'scrap_crane') * SCRAP_CRANE_GOLD + interest);
  }
  run.coins = [];
}

/** Custom Boss AI called via beforeEnemyAiControl (returns false for non-boss tanks) */
export function runBossAiControl(engine: GameEngine, run: RunState, tank: TankEntity): boolean {
  const bm = run.bosses.find((b) => b.tankId === tank.id);
  if (!bm) return false;
  getBossBehavior(bm.bossId).control({ engine, run }, bm, tank);
  return true;
}

/** Spotter Scope: hits from at least this far (px between tank centers) deal +1 */
export const LONG_SHOT_RANGE_PX = 8 * TILE_SIZE;
/** Falcon Long Shot: [min distance px, bonus damage], farthest first (2 tiles +1, 4 tiles +2, 8 tiles +3) */
export const FALCON_LONG_SHOT_STEPS: readonly (readonly [number, number])[] = [
  [8 * TILE_SIZE, 3],
  [4 * TILE_SIZE, 2],
  [2 * TILE_SIZE, 1],
];
/** Recoil Barrier: damage dealt back to whoever hit your Shield */
export const RECOIL_BARRIER_DAMAGE = 5;
/** Bulwark Generator: enemy freeze when the base is hit */
export const BULWARK_FREEZE_MS = 2000;

/** Extra damage from expansion chassis / relics on a player's hit on an enemy (Long Shot, Spotter Scope, Scorch Marker) */
export function getExpansionBonusDamage(
  engine: GameEngine,
  b: PlayerBuildState,
  target: TankEntity,
  attackerId: number,
  sourceBullet?: { ownerId: number }
): number {
  let bonus = 0;
  const falcon = b.chassisId === 'falcon';
  const scope = hasRelic(b, 'spotter_scope');
  if (falcon || scope) {
    const attacker = engine.tanks.find((t) => t.id === attackerId);
    // Only shell hits count (mines / fire / mortars / arcs don't)
    const shellHit = sourceBullet
      ? sourceBullet.ownerId === attackerId
      : false;
    if (attacker && shellHit) {
      const d = Math.hypot(attacker.x - target.x, attacker.y - target.y);
      if (falcon) bonus += FALCON_LONG_SHOT_STEPS.find(([px]) => d >= px)?.[1] ?? 0;
      if (scope && d >= LONG_SHOT_RANGE_PX) bonus += 1;
    }
  }
  if (hasRelic(b, 'scorch_marker') && isNearFire(engine, target.x, target.y)) bonus += 1;
  return bonus;
}

/** A player's Shield just absorbed a hit: Capacitive Breech reloads, Recoil Barrier strikes back */
export function handleShieldAbsorb(engine: GameEngine, run: RunState, b: PlayerBuildState, tank: TankEntity, attackerId: number): void {
  void run;
  if (hasRelic(b, 'capacitive_breech')) refillMagazine(engine, run, b, tank);
  if (hasRelic(b, 'recoil_barrier')) {
    const attacker = engine.tanks.find((t) => t.id === attackerId && !t.isPlayer && !t.dead);
    if (attacker) engine.damageTank(attacker, RECOIL_BARRIER_DAMAGE, tank.team, tank.id, true);
  }
}

/** The base just lost 1 HP: Bulwark Generator freezes enemies */
export function handleBaseHit(engine: GameEngine, run: RunState): void {
  if (anyPlayerHasRelic(engine, run, 'bulwark_generator')) {
    engine.holdEnemyMs = Math.max(engine.holdEnemyMs, BULWARK_FREEZE_MS);
  }
}
