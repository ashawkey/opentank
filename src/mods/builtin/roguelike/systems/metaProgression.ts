import type { Lang } from '../../../../i18n';
import { BOSS_LIST } from '../content/bosses';
import { CHASSIS_LIST } from '../content/chassis';
import { RELICS, getRelicDef } from '../content/relics';
import {
  ChassisId,
  RoguelikeMetaProfile,
  RunState,
  STORAGE_ROGUELIKE_META,
} from '../types';

export function createDefaultMetaProfile(): RoguelikeMetaProfile {
  return {
    version: 1,
    runsPlayed: 0,
    runsWon: 0,
    totalKills: 0,
    bestAct: 1,
    bestFloors: 0,
    maxProtocolUnlocked: 0,
    unlockedChassis: ['vanguard', 'bastion', 'pyromancer'],
    discoveredRelics: [],
    blackBoxPoints: 0,
    totalElitesKilled: 0,
    totalGoldEarned: 0,
    totalBossesKilled: 0,
    totalReflectElitesKilled: 0,
    totalMineKills: 0,
    chassisBestProtocol: {},
    bossStats: {},
  };
}

export function loadMetaProfile(): RoguelikeMetaProfile {
  try {
    if (typeof localStorage === 'undefined') return createDefaultMetaProfile();
    const raw = localStorage.getItem(STORAGE_ROGUELIKE_META);
    if (!raw) return createDefaultMetaProfile();
    const parsed = JSON.parse(raw) as Partial<RoguelikeMetaProfile>;
    const def = createDefaultMetaProfile();
    const validIds = new Set<string>(CHASSIS_LIST.map((c) => c.id));
    const parsedChassis = Array.isArray(parsed.unlockedChassis)
      ? (parsed.unlockedChassis.filter((id): id is ChassisId => validIds.has(id)))
      : [];
    return {
      ...def,
      ...parsed,
      unlockedChassis: parsedChassis.length > 0 ? parsedChassis : def.unlockedChassis,
      discoveredRelics: Array.isArray(parsed.discoveredRelics) ? parsed.discoveredRelics : [],
      lastAct1BossId: typeof parsed.lastAct1BossId === 'string' ? parsed.lastAct1BossId : undefined,
      chassisBestProtocol:
        parsed.chassisBestProtocol && typeof parsed.chassisBestProtocol === 'object' ? { ...parsed.chassisBestProtocol } : {},
      bossStats: parsed.bossStats && typeof parsed.bossStats === 'object' ? { ...parsed.bossStats } : {},
    };
  } catch {
    return createDefaultMetaProfile();
  }
}

export function saveMetaProfile(meta: RoguelikeMetaProfile): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_ROGUELIKE_META, JSON.stringify(meta));
  } catch {
    // Ignore storage quota errors
  }
}

export function getLastAct1BossId(): string | undefined {
  return loadMetaProfile().lastAct1BossId;
}

export function rememberAct1BossId(bossId: string | undefined): void {
  if (!bossId || typeof localStorage === 'undefined') return;
  const meta = loadMetaProfile();
  meta.lastAct1BossId = bossId;
  saveMetaProfile(meta);
}

/** Deducts Black-Box points from the local meta profile (returns false if insufficient). */
export function spendBlackBoxPoints(cost: number): boolean {
  if (cost <= 0) return true;
  if (typeof localStorage === 'undefined') return false;
  const meta = loadMetaProfile();
  if (meta.blackBoxPoints < cost) return false;
  meta.blackBoxPoints -= cost;
  saveMetaProfile(meta);
  return true;
}

/** Debug cheat: unlocks all chassis, relics, Boss Codex entries, Protocol P10, and grants 9999 Black-Box pts. */
export function unlockAllMetaForDebug(meta: RoguelikeMetaProfile = loadMetaProfile()): RoguelikeMetaProfile {
  meta.unlockedChassis = CHASSIS_LIST.map((c) => c.id);
  meta.discoveredRelics = RELICS.map((r) => r.id);
  meta.maxProtocolUnlocked = 10;
  meta.blackBoxPoints = Math.max(meta.blackBoxPoints, 9999);
  const bossStats = (meta.bossStats ??= {});
  for (const b of BOSS_LIST) {
    const cur = bossStats[b.spec.id];
    bossStats[b.spec.id] = {
      seen: Math.max(1, cur?.seen ?? 0),
      kills: Math.max(1, cur?.kills ?? 0),
      ...(cur?.perfect ? { perfect: true } : {}),
    };
  }
  saveMetaProfile(meta);
  return meta;
}

/** Debug cheat: resets Iron Protocol meta progression back to a fresh profile. */
export function resetMetaForDebug(): RoguelikeMetaProfile {
  const fresh = createDefaultMetaProfile();
  saveMetaProfile(fresh);
  return fresh;
}

export function isChassisUnlocked(meta: RoguelikeMetaProfile, id: ChassisId): boolean {
  return meta.unlockedChassis.includes(id);
}

/** Display label for a persisted unlock code (e.g. `chassis:falcon` -> localized chassis name) */
export function formatUnlockLabel(code: string, lang: Lang): string {
  const sep = code.indexOf(':');
  const kind = sep < 0 ? code : code.slice(0, sep);
  const id = sep < 0 ? '' : code.slice(sep + 1);
  if (kind === 'chassis') {
    const chassis = CHASSIS_LIST.find((c) => c.id === id);
    if (chassis) return typeof chassis.name === 'string' ? chassis.name : chassis.name[lang] || chassis.name.en;
  }
  if (kind === 'protocol') return lang === 'zh' ? `协议 P${id}` : `PROTOCOL P${id}`;
  return code;
}

export function recordRunCompletion(
  run: RunState,
  won: boolean
): { meta: RoguelikeMetaProfile; newUnlocks: string[]; earnedPoints: number } {
  const meta = loadMetaProfile();
  const result = applyRunToMeta(meta, run, won);
  saveMetaProfile(meta);
  return { meta, ...result };
}

/** Lifetime thresholds for the expansion chassis */
export const UNLOCK_SAPPER_MINE_KILLS = 15;
export const UNLOCK_PRISM_REFLECT_ELITES = 10;

/** Live progress label for locked non-secret chassis that use lifetime counters (null for single-run feats / secrets) */
export function formatChassisUnlockProgress(meta: RoguelikeMetaProfile, id: ChassisId, lang: Lang): string | null {
  const zh = lang === 'zh';
  if (id === 'sapper') {
    const cur = Math.min(UNLOCK_SAPPER_MINE_KILLS, meta.totalMineKills ?? 0);
    return zh ? `进度 ${cur}/${UNLOCK_SAPPER_MINE_KILLS}` : `Progress ${cur}/${UNLOCK_SAPPER_MINE_KILLS}`;
  }
  if (id === 'prism') {
    const cur = Math.min(UNLOCK_PRISM_REFLECT_ELITES, meta.totalReflectElitesKilled ?? 0);
    return zh ? `进度 ${cur}/${UNLOCK_PRISM_REFLECT_ELITES}` : `Progress ${cur}/${UNLOCK_PRISM_REFLECT_ELITES}`;
  }
  return null;
}

function anyPlayerHasRelicId(run: RunState, relicId: string): boolean {
  return (run.players['1'].relics[relicId] ?? 0) > 0 || (run.players['2'].relics[relicId] ?? 0) > 0;
}

function anyPlayerHasCursedRelic(run: RunState): boolean {
  for (const pKey of ['1', '2'] as const) {
    for (const [id, stacks] of Object.entries(run.players[pKey].relics)) {
      if (stacks > 0 && getRelicDef(id)?.rarity === 'cursed') return true;
    }
  }
  return false;
}

/** Pure meta update for one finished run (mutates `meta`); returns the new unlocks and earned points */
export function applyRunToMeta(
  meta: RoguelikeMetaProfile,
  run: RunState,
  won: boolean
): { newUnlocks: string[]; earnedPoints: number } {
  const newUnlocks: string[] = [];

  meta.runsPlayed += 1;
  if (won) meta.runsWon += 1;
  meta.totalKills += run.stats.kills;
  meta.totalElitesKilled = (meta.totalElitesKilled ?? 0) + run.stats.elitesKilled;
  meta.totalGoldEarned = (meta.totalGoldEarned ?? 0) + run.stats.goldEarned;
  meta.totalBossesKilled = (meta.totalBossesKilled ?? 0) + run.stats.bossesKilled;
  meta.totalReflectElitesKilled = (meta.totalReflectElitesKilled ?? 0) + (run.stats.reflectElitesKilled ?? 0);
  meta.totalMineKills = (meta.totalMineKills ?? 0) + (run.stats.mineKills ?? 0);
  if (run.act > meta.bestAct) meta.bestAct = run.act;
  if (run.stats.floorsCleared > meta.bestFloors) meta.bestFloors = run.stats.floorsCleared;

  // Record discovered relics
  for (const pKey of ['1', '2'] as const) {
    const b = run.players[pKey];
    for (const rid of Object.keys(b.relics)) {
      if (!meta.discoveredRelics.includes(rid)) meta.discoveredRelics.push(rid);
    }
  }

  // Horizontal chassis unlocks: 2 natural progression + 4 active feats + 2 secret quests
  const unlock = (id: ChassisId, cond: boolean) => {
    if (!cond || meta.unlockedChassis.includes(id)) return;
    meta.unlockedChassis.push(id);
    newUnlocks.push(`chassis:${id}`);
  };
  unlock('sapper', (meta.totalMineKills ?? 0) >= UNLOCK_SAPPER_MINE_KILLS);
  unlock('amphibian', run.stats.bossesKilled >= 1 || won);
  unlock('falcon', Boolean(run.stats.perfectEliteOrBoss));
  unlock('scavenger', Boolean(run.stats.clearedShop));
  // Act 2 boss down: 2 bosses this run (Act 1 + Act 2), or standing in Act 3+
  unlock('warden', won || run.stats.bossesKilled >= 2 || run.act >= 3);
  unlock('prism', (meta.totalReflectElitesKilled ?? 0) >= UNLOCK_PRISM_REFLECT_ELITES);
  unlock('blackbox', won && anyPlayerHasRelicId(run, 'awakened_blackbox'));
  unlock('revenant', won && anyPlayerHasRelicId(run, 'bloodpact_sigil') && anyPlayerHasCursedRelic(run));
  unlock('chameleon', won && anyPlayerHasRelicId(run, 'mimic_core'));

  // Record per-chassis highest cleared Protocol (clear badges)
  if (won) {
    const best = (meta.chassisBestProtocol ??= {});
    const pKeys: ('1' | '2')[] = run.playerCount === 2 ? ['1', '2'] : ['1'];
    for (const pKey of pKeys) {
      const cid = run.players[pKey].chassisId;
      const prev = best[cid];
      if (prev === undefined || run.protocol > prev) best[cid] = run.protocol;
    }
  }

  // Record per-Boss encounter / defeat / perfect stats (Boss Codex)
  const bossStats = (meta.bossStats ??= {});
  const ensureBoss = (id: string) => (bossStats[id] ??= { seen: 0, kills: 0 });
  for (const id of run.stats.bossesEncountered ?? []) ensureBoss(id).seen += 1;
  for (const id of run.stats.bossesDefeated ?? []) {
    const entry = ensureBoss(id);
    entry.kills += 1;
    if (entry.seen < entry.kills) entry.seen = entry.kills;
  }
  for (const id of run.stats.perfectBosses ?? []) {
    const entry = ensureBoss(id);
    entry.perfect = true;
    if (entry.kills < 1) entry.kills = 1;
    if (entry.seen < 1) entry.seen = 1;
  }

  // Protocol (Ascension) unlock when winning at current max protocol
  if (won && run.protocol >= meta.maxProtocolUnlocked && meta.maxProtocolUnlocked < 10) {
    meta.maxProtocolUnlocked += 1;
    newUnlocks.push(`protocol:${meta.maxProtocolUnlocked}`);
  }

  const earnedPoints =
    run.stats.floorsCleared * 10 +
    run.stats.elitesKilled * 25 +
    run.stats.bossesKilled * 60 +
    (won ? 150 : 0);
  meta.blackBoxPoints += earnedPoints;
  return { newUnlocks, earnedPoints };
}
