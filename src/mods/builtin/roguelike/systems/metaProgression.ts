import type { Lang } from '../../../../i18n';
import { CHASSIS_LIST } from '../content/chassis';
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
export const UNLOCK_SCAVENGER_GOLD = 2000;
export const UNLOCK_SAPPER_KILLS = 40;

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
  if (run.act > meta.bestAct) meta.bestAct = run.act;
  if (run.stats.floorsCleared > meta.bestFloors) meta.bestFloors = run.stats.floorsCleared;

  // Record discovered relics
  for (const pKey of ['1', '2'] as const) {
    const b = run.players[pKey];
    for (const rid of Object.keys(b.relics)) {
      if (!meta.discoveredRelics.includes(rid)) meta.discoveredRelics.push(rid);
    }
  }

  // Horizontal chassis unlocks
  const unlock = (id: ChassisId, cond: boolean) => {
    if (!cond || meta.unlockedChassis.includes(id)) return;
    meta.unlockedChassis.push(id);
    newUnlocks.push(`chassis:${id}`);
  };
  unlock('sapper', meta.totalKills >= UNLOCK_SAPPER_KILLS);
  unlock('amphibian', run.stats.bossesKilled >= 1 || won);
  // Reaching Act 2 = the Act 1 boss fell (run.act advances after the boss reward)
  unlock('falcon', meta.bestAct >= 2);
  unlock('scavenger', meta.totalGoldEarned >= UNLOCK_SCAVENGER_GOLD);
  // Act 2 boss down: 2 bosses this run (Act 1 + Act 2), or standing in Act 3+
  unlock('warden', won || run.stats.bossesKilled >= 2 || run.act >= 3);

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
