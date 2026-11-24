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
    discoveredMods: [],
    blackBoxPoints: 0,
  };
}

export function loadMetaProfile(): RoguelikeMetaProfile {
  try {
    if (typeof localStorage === 'undefined') return createDefaultMetaProfile();
    const raw = localStorage.getItem(STORAGE_ROGUELIKE_META);
    if (!raw) return createDefaultMetaProfile();
    const parsed = JSON.parse(raw) as Partial<RoguelikeMetaProfile>;
    const def = createDefaultMetaProfile();
    return {
      ...def,
      ...parsed,
      unlockedChassis: Array.isArray(parsed.unlockedChassis) && parsed.unlockedChassis.length > 0
        ? (parsed.unlockedChassis as ChassisId[])
        : def.unlockedChassis,
      discoveredRelics: Array.isArray(parsed.discoveredRelics) ? parsed.discoveredRelics : [],
      discoveredMods: Array.isArray(parsed.discoveredMods) ? parsed.discoveredMods : [],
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

export function isChassisUnlocked(meta: RoguelikeMetaProfile, id: ChassisId): boolean {
  return meta.unlockedChassis.includes(id);
}

export function recordRunCompletion(
  run: RunState,
  won: boolean
): { meta: RoguelikeMetaProfile; newUnlocks: string[]; earnedPoints: number } {
  const meta = loadMetaProfile();
  const newUnlocks: string[] = [];

  meta.runsPlayed += 1;
  if (won) meta.runsWon += 1;
  meta.totalKills += run.stats.kills;
  if (run.act > meta.bestAct) meta.bestAct = run.act;
  if (run.stats.floorsCleared > meta.bestFloors) meta.bestFloors = run.stats.floorsCleared;

  // Record discovered relics & mods
  for (const pKey of ['1', '2'] as const) {
    const b = run.players[pKey];
    for (const rid of Object.keys(b.relics)) {
      if (!meta.discoveredRelics.includes(rid)) meta.discoveredRelics.push(rid);
    }
    for (const m of [...b.normalMods, ...b.specialMods]) {
      if (!meta.discoveredMods.includes(m.id)) meta.discoveredMods.push(m.id);
    }
  }

  // Horizontal chassis unlocks
  if (meta.totalKills >= 40 && !meta.unlockedChassis.includes('sapper')) {
    meta.unlockedChassis.push('sapper');
    newUnlocks.push('chassis:sapper');
  }
  if ((run.stats.bossesKilled >= 1 || won) && !meta.unlockedChassis.includes('amphibian')) {
    meta.unlockedChassis.push('amphibian');
    newUnlocks.push('chassis:amphibian');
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

  saveMetaProfile(meta);
  return { meta, newUnlocks, earnedPoints };
}
