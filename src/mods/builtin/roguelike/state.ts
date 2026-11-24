import { AuxItem, WEAPONS, WeaponType } from '../../../data/constants';
import type { GameEngine } from '../../../engine/gameEngine';
import { getChassisDef } from './content/chassis';
import { getRelicDef } from './content/relics';
import { getWeaponModDef } from './content/weaponMods';
import {
  ChassisId,
  InstalledWeaponMod,
  PlayerBuildState,
  ROGUELIKE_MOD_ID,
  RunState,
  WeaponModSlotKind,
} from './types';

export function createPlayerBuildFromChassis(
  playerNum: 1 | 2,
  chassisId: ChassisId,
  protocol = 0
): PlayerBuildState {
  const c = getChassisDef(chassisId);
  const startArmor = Math.max(3, c.baseArmor - (protocol >= 7 ? 1 : 0));
  const baseAmmo = WEAPONS[c.startingWeapon].ammoBase;
  const startAmmo = Math.min(baseAmmo * 5, Math.round(baseAmmo * (1 + c.startingAmmoBonusPct / 100)));

  const build: PlayerBuildState = {
    playerNum,
    chassisId,
    maxArmor: startArmor,
    armor: startArmor,
    maxShield: c.baseShield,
    shield: c.baseShield,
    shieldRegenTimerMs: 0,
    normalSlotsMax: 3,
    specialSlotsMax: 3,
    normalMods: c.startingNormalMods.map((id) => ({ id, upgraded: false })),
    specialMods: c.startingSpecialMods.map((id) => ({ id, upgraded: false })),
    relics: {},
    auxCores: [...c.startingAux],
    specialWeapon: c.startingWeapon,
    specialAmmo: startAmmo,
    overdrivePct: 0,
    deathDefyUsedThisStage: false,
    stillTimerMs: 0,
    distMovedPx: 0,
    shieldCounterCdMs: 0,
    impactBlastCdMs: 0,
  };

  for (const relicId of c.startingRelics) {
    grantRelicToBuild(build, relicId, false);
  }
  syncBuildCapacities(build);
  build.armor = build.maxArmor;
  build.shield = build.maxShield;
  return build;
}

export function createFreshRunState(
  chassisId: ChassisId = 'vanguard',
  protocol = 0
): RunState {
  const baseFlagHp = protocol >= 4 ? 6 : 8;
  return {
    version: 1,
    active: true,
    phase: 'chassis_pick',
    protocol,
    act: 1,
    endlessLoop: 0,
    gold: 60,
    flagHp: baseFlagHp,
    flagMaxHp: baseFlagHp,
    flagModules: [],
    flagTurretCdMs: 1500,
    flagRepairCdMs: 2000,
    flagAutoGuardUsed: false,
    sectorMap: null,
    currentNodeId: null,
    lastCompletedNodeId: null,
    players: {
      '1': createPlayerBuildFromChassis(1, chassisId, protocol),
      '2': createPlayerBuildFromChassis(2, chassisId, protocol),
    },
    activeShop: null,
    shopRerollCost: 35,
    activeDraft: null,
    draftRerollsLeft: 1,
    draftIsBoss: false,
    activeEventId: null,
    depotUsed: false,
    battleNodeType: 'skirmish',
    battleNoFlag: false,
    battleSurvivalTargetMs: 0,
    battleSurvivalElapsedMs: 0,
    battleBossId: null,
    coins: [],
    nextLocalId: 1,
    elites: [],
    bosses: [],
    blasts: [],
    lasers: [],
    ricochetCounts: {},
    stats: {
      kills: 0,
      elitesKilled: 0,
      bossesKilled: 0,
      floorsCleared: 0,
      goldEarned: 0,
      damageDealt: 0,
    },
    metaRecorded: false,
  };
}

export function getRunState(engine: GameEngine): RunState {
  return engine.getModData<RunState>(ROGUELIKE_MOD_ID, () => createFreshRunState());
}

export function getRelicStacks(build: PlayerBuildState, relicId: string): number {
  return build.relics[relicId] ?? 0;
}

export function hasRelic(build: PlayerBuildState, relicId: string): boolean {
  return getRelicStacks(build, relicId) > 0;
}

export function getInstalledMod(
  build: PlayerBuildState,
  modId: string
): InstalledWeaponMod | undefined {
  return (
    build.normalMods.find((m) => m.id === modId) ??
    build.specialMods.find((m) => m.id === modId)
  );
}

export function hasInstalledMod(build: PlayerBuildState, modId: string): boolean {
  return Boolean(getInstalledMod(build, modId));
}

export function isModUpgraded(build: PlayerBuildState, modId: string): boolean {
  return Boolean(getInstalledMod(build, modId)?.upgraded);
}

export function syncBuildCapacities(build: PlayerBuildState, run?: RunState): void {
  const chassis = getChassisDef(build.chassisId);
  let maxArmor = Math.max(3, chassis.baseArmor - ((run?.protocol ?? 0) >= 7 ? 1 : 0));
  let maxShield = chassis.baseShield;
  let normalSlots = 3;
  let specialSlots = 3;

  for (const [relicId, stacks] of Object.entries(build.relics)) {
    if (stacks <= 0) continue;
    const def = getRelicDef(relicId);
    if (!def) continue;
    if (def.modifiers?.maxArmorFlat) maxArmor += def.modifiers.maxArmorFlat * stacks;
    if (def.modifiers?.maxShieldFlat) maxShield += def.modifiers.maxShieldFlat * stacks;
    if (relicId === 'boss_extra_slots') {
      normalSlots += stacks;
      specialSlots += stacks;
    }
    if (def.grantsAux !== undefined && !build.auxCores.includes(def.grantsAux)) {
      build.auxCores.push(def.grantsAux);
    }
  }

  for (const mod of [...build.normalMods, ...build.specialMods]) {
    const def = getWeaponModDef(mod.id);
    if (!def) continue;
    const mods = mod.upgraded ? def.modifiersLv2 : def.modifiersLv1;
    if (mods?.maxArmorFlat) maxArmor += mods.maxArmorFlat;
    if (mods?.maxShieldFlat) maxShield += mods.maxShieldFlat;
  }

  if (hasRelic(build, 'cursed_glass_cannon')) {
    maxArmor = Math.min(maxArmor, 4);
  }

  build.maxArmor = Math.max(3, maxArmor);
  build.armor = Math.min(build.maxArmor, Math.max(0, build.armor));
  build.maxShield = Math.max(0, maxShield);
  build.shield = Math.min(build.maxShield, Math.max(0, build.shield));
  build.normalSlotsMax = normalSlots;
  build.specialSlotsMax = specialSlots;
}

export function grantRelicToBuild(
  build: PlayerBuildState,
  relicId: string,
  healOnMaxIncrease = true,
  run?: RunState
): boolean {
  const def = getRelicDef(relicId);
  if (!def) return false;
  const cur = build.relics[relicId] ?? 0;
  if (def.maxStacks !== undefined && cur >= def.maxStacks) return false;

  const prevMaxArmor = build.maxArmor;
  const prevMaxShield = build.maxShield;
  build.relics[relicId] = cur + 1;
  if (def.grantsAux !== undefined && !build.auxCores.includes(def.grantsAux)) {
    build.auxCores.push(def.grantsAux);
  }
  syncBuildCapacities(build, run);

  if (healOnMaxIncrease) {
    if (build.maxArmor > prevMaxArmor) {
      build.armor = Math.min(build.maxArmor, build.armor + (build.maxArmor - prevMaxArmor));
    }
    if (build.maxShield > prevMaxShield) {
      build.shield = Math.min(build.maxShield, build.shield + (build.maxShield - prevMaxShield));
    }
  }

  if (relicId === 'fortress_symbiosis' && run) {
    run.flagMaxHp += 4;
    run.flagHp = Math.min(run.flagMaxHp, run.flagHp + 4);
  }
  if (relicId === 'flag_bunker_kits' && run) {
    run.flagMaxHp += 2;
    run.flagHp = Math.min(run.flagMaxHp, run.flagHp + 2);
  }
  return true;
}

export function installWeaponMod(
  build: PlayerBuildState,
  modId: string,
  replaceIndex?: number
): { ok: boolean; upgradedExisting: boolean; replacedId?: string } {
  const def = getWeaponModDef(modId);
  if (!def) return { ok: false, upgradedExisting: false };

  const list = def.slot === 'normal' ? build.normalMods : build.specialMods;
  const maxSlots = def.slot === 'normal' ? build.normalSlotsMax : build.specialSlotsMax;

  // If already installed and not upgraded, forge-upgrade it automatically!
  const existing = list.find((m) => m.id === modId);
  if (existing) {
    if (!existing.upgraded) {
      existing.upgraded = true;
      syncBuildCapacities(build);
      return { ok: true, upgradedExisting: true };
    }
    return { ok: false, upgradedExisting: false };
  }

  if (list.length < maxSlots) {
    list.push({ id: modId, upgraded: false });
    syncBuildCapacities(build);
    return { ok: true, upgradedExisting: false };
  }

  if (replaceIndex !== undefined && replaceIndex >= 0 && replaceIndex < list.length) {
    const prev = list[replaceIndex].id;
    list[replaceIndex] = { id: modId, upgraded: false };
    syncBuildCapacities(build);
    return { ok: true, upgradedExisting: false, replacedId: prev };
  }

  return { ok: false, upgradedExisting: false };
}

export function upgradeWeaponMod(
  build: PlayerBuildState,
  slot: WeaponModSlotKind,
  index: number
): boolean {
  const list = slot === 'normal' ? build.normalMods : build.specialMods;
  const item = list[index];
  if (!item || item.upgraded) return false;
  item.upgraded = true;
  syncBuildCapacities(build);
  return true;
}

export function removeWeaponMod(
  build: PlayerBuildState,
  slot: WeaponModSlotKind,
  index: number
): string | null {
  const list = slot === 'normal' ? build.normalMods : build.specialMods;
  if (index < 0 || index >= list.length) return null;
  const [removed] = list.splice(index, 1);
  syncBuildCapacities(build);
  return removed.id;
}

export function switchSpecialWeapon(build: PlayerBuildState, weapon: WeaponType): void {
  build.specialWeapon = weapon;
  const base = WEAPONS[weapon].ammoBase;
  build.specialAmmo = Math.min(base * 5, Math.max(build.specialAmmo, Math.round(base * 1.5)));
}

export function grantAuxCore(build: PlayerBuildState, aux: AuxItem): void {
  if (!build.auxCores.includes(aux)) {
    build.auxCores.push(aux);
  }
}

export function getPlayerBuild(run: RunState, playerNum: 1 | 2): PlayerBuildState {
  return run.players[playerNum === 2 ? '2' : '1'];
}

export function getActivePlayerBuilds(engine: GameEngine, run: RunState): PlayerBuildState[] {
  const out: PlayerBuildState[] = [run.players['1']];
  if (engine.twoPlayerMode || engine.players[1]?.joined) {
    out.push(run.players['2']);
  }
  return out;
}
