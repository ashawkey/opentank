import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  BattleManager,
  MT_BATTLE_ID,
  OFFICIAL_BATTLE_ID,
  RANDOM_BATTLE_ID,
  createBattleProvider,
  detectHasSplashRecord,
} from '../battleManager';
import { parseStageDat } from '../stageLoader';
import { FIXED_TICK_MS } from '../constants';
import { GameEngine } from '../../engine/gameEngine';
import { DelphiRng } from '../../engine/rng';
import { emptyInput } from '../../input/inputManager';

function readAssetBuffer(relPath: string): ArrayBuffer {
  const buf = readFileSync(resolve(__dirname, '../../../public/assets/data', relPath));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

describe('BattleManager & Extensible Battle System', () => {
  it('registers Official (51 playable), MT Map Pack (5 playable), and Endless Random battles', () => {
    const bm = new BattleManager();
    const officialStages = parseStageDat(readAssetBuffer('Stage.dat'));
    const mtStages = parseStageDat(readAssetBuffer('MT_Stage.dat'));

    bm.setBattleStages(OFFICIAL_BATTLE_ID, officialStages);
    bm.setBattleStages(MT_BATTLE_ID, mtStages);

    const official = bm.getBattle(OFFICIAL_BATTLE_ID)!;
    expect(official.hasSplashRecord).toBe(true);
    expect(official.stageCount).toBe(51);
    expect(createBattleProvider(official).getPlayableStages().length).toBe(51);

    const mt = bm.getBattle(MT_BATTLE_ID)!;
    expect(detectHasSplashRecord(mtStages)).toBe(false);
    expect(mt.hasSplashRecord).toBe(false);
    expect(mt.stageCount).toBe(5);
    const mtPlayable = createBattleProvider(mt).getPlayableStages();
    expect(mtPlayable.length).toBe(5);
    expect(mtPlayable[0].recordIndex).toBe(0);
    expect(mtPlayable[0].stage.caption).toContain('Nusty Obstacles');

    const rnd = bm.getBattle(RANDOM_BATTLE_ID)!;
    const rndProvider = createBattleProvider(rnd);
    expect(rndProvider.isEndless).toBe(true);
    const res = rndProvider.resolveStage(0, 3, 2, new DelphiRng(123));
    expect(res.isRandom).toBe(true);
    expect(res.stage.caption).toContain('Random Stage 3');
  });

  it('imports, persists, reloads, and deletes custom .dat battles without touching built-ins', () => {
    const bm = new BattleManager();
    const mtBuf = readAssetBuffer('MT_Stage.dat');
    const custom = bm.importCustomBattle('My MapEditor Pack', mtBuf, 'Custom 5-level pack');

    expect(custom.source).toBe('custom');
    expect(custom.name).toBe('My MapEditor Pack');
    expect(custom.stageCount).toBe(5);
    expect(bm.getBattle(custom.id)).toBeDefined();

    // Persist and reload into a fresh BattleManager
    const serialized = bm.exportCustomBattlesForStorage();
    expect(serialized.length).toBe(1);

    const bm2 = new BattleManager();
    bm2.loadCustomBattlesFromList(serialized);
    const reloaded = bm2.getBattle(custom.id);
    expect(reloaded).toBeDefined();
    expect(reloaded!.name).toBe('My MapEditor Pack');
    expect(reloaded!.stages.length).toBe(5);

    // Built-in battles cannot be deleted; custom battles can
    expect(bm2.deleteCustomBattle(OFFICIAL_BATTLE_ID)).toBe(false);
    expect(bm2.deleteCustomBattle(MT_BATTLE_ID)).toBe(false);
    expect(bm2.deleteCustomBattle(custom.id)).toBe(true);
    expect(bm2.getBattle(custom.id)).toBeUndefined();
  });

  it('unlocks levels one-by-one in game and persists battleId + unlockedStages in SaveSlotData', () => {
    const bm = new BattleManager();
    const mtStages = parseStageDat(readAssetBuffer('MT_Stage.dat'));
    bm.setBattleStages(MT_BATTLE_ID, mtStages);
    const mtBattle = bm.getBattle(MT_BATTLE_ID)!;

    const engine = new GameEngine(mtBattle.stages, {}, 77);
    engine.setBattle(mtBattle);
    engine.options.difficulty = 3; // Hard: all 5 MT maps allowed
    engine.startNewGame(false, 0);

    // Only the first playable stage (rec 0) is unlocked initially
    expect(engine.battleId).toBe(MT_BATTLE_ID);
    expect(engine.stageIndex).toBe(0);
    expect(engine.isStageUnlocked(0)).toBe(true);
    expect(engine.isStageUnlocked(1)).toBe(false);
    expect(engine.unlockedStages.size).toBe(1);

    // Advance past intro into playing
    for (let k = 0; k < 25; k++) {
      engine.stepFixedTick(FIXED_TICK_MS, { ...emptyInput(), fireNormal: true }, emptyInput());
    }
    expect(engine.state).toBe('playing');

    // Clear all enemies to win stage 1
    engine.enemyPool = [];
    engine.enemiesRemainingToSpawn = 0;
    engine.tanks = engine.tanks.filter((t) => t.isPlayer);
    engine.cookies = [];

    // Step through stage_out (4s) + stage_score (6s) until next stage begins
    for (let k = 0; k < 600 && engine.stageNumber === 1; k++) {
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    }

    expect(engine.stageNumber).toBe(2);
    expect(engine.stageIndex).toBe(1);
    expect(engine.isStageUnlocked(0)).toBe(true);
    expect(engine.isStageUnlocked(1)).toBe(true);
    expect(engine.isStageUnlocked(2)).toBe(false);

    // Export save slot and restore into a fresh engine
    const slot = engine.exportSaveSlot('MT Map Pack');
    expect(slot.battleId).toBe(MT_BATTLE_ID);
    expect(slot.unlockedStages).toEqual([0, 1]);

    const engine2 = new GameEngine([], {}, 88);
    engine2.setBattle(mtBattle);
    engine2.loadSaveSlot(slot);
    expect(engine2.battleId).toBe(MT_BATTLE_ID);
    expect(engine2.stageIndex).toBe(1);
    expect(engine2.stageNumber).toBe(2);
    expect(engine2.isStageUnlocked(0)).toBe(true);
    expect(engine2.isStageUnlocked(1)).toBe(true);
    expect(engine2.isStageUnlocked(2)).toBe(false);
  });
});
