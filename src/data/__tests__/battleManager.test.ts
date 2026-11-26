import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  BattleManager,
  OFFICIAL_BATTLE_ID,
  RANDOM_BATTLE_ID,
  ROGUELIKE_BATTLE_ID,
  createBattleProvider,
  detectHasSplashRecord,
} from '../battleManager';
import { STAGE_RECORD_SIZE, parseStageDat } from '../stageLoader';
import { FIXED_TICK_MS } from '../constants';
import { GameEngine } from '../../engine/gameEngine';
import { DelphiRng } from '../../engine/rng';
import { emptyInput } from '../../input/inputManager';

function readAssetBuffer(relPath: string): ArrayBuffer {
  const buf = readFileSync(resolve(__dirname, '../../../public/assets/data', relPath));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

/** 5-record MapEditor-style pack (no Splash record) cut from Stage.dat records 1..5, allowed on every difficulty */
function makeCustomPackBuffer(): ArrayBuffer {
  const src = new Uint8Array(readAssetBuffer('Stage.dat'));
  const out = src.slice(STAGE_RECORD_SIZE, STAGE_RECORD_SIZE * 6);
  const view = new DataView(out.buffer);
  for (let i = 0; i < 5; i++) view.setUint16(i * STAGE_RECORD_SIZE + 0x00d2, 0, true); // difficultyExcludeMask
  return out.buffer;
}

describe('BattleManager & Extensible Battle System', () => {
  it('registers only the Official (51 playable), Endless Random and Iron Protocol built-in battles', () => {
    const bm = new BattleManager();
    bm.setBattleStages(OFFICIAL_BATTLE_ID, parseStageDat(readAssetBuffer('Stage.dat')));

    expect(bm.getAllBattles().map((b) => b.id).sort()).toEqual([OFFICIAL_BATTLE_ID, RANDOM_BATTLE_ID, ROGUELIKE_BATTLE_ID].sort());

    const official = bm.getBattle(OFFICIAL_BATTLE_ID)!;
    expect(official.hasSplashRecord).toBe(true);
    expect(official.stageCount).toBe(51);
    expect(createBattleProvider(official).getPlayableStages().length).toBe(51);

    const packStages = parseStageDat(makeCustomPackBuffer());
    expect(detectHasSplashRecord(packStages)).toBe(false);

    const rnd = bm.getBattle(RANDOM_BATTLE_ID)!;
    const rndProvider = createBattleProvider(rnd);
    expect(rndProvider.isEndless).toBe(true);
    const res = rndProvider.resolveStage(0, 3, 2, new DelphiRng(123));
    expect(res.isRandom).toBe(true);
    expect(res.stage.caption).toContain('Stage 3');
  });

  it('imports, persists, reloads, and deletes custom .dat battles without touching built-ins', () => {
    const bm = new BattleManager();
    const custom = bm.importCustomBattle('My MapEditor Pack', makeCustomPackBuffer(), 'Custom 5-level pack');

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
    expect(bm2.deleteCustomBattle(RANDOM_BATTLE_ID)).toBe(false);
    expect(bm2.deleteCustomBattle(custom.id)).toBe(true);
    expect(bm2.getBattle(custom.id)).toBeUndefined();
  });

  it('unlocks levels one-by-one in game and persists battleId + unlockedStages in SaveSlotData', () => {
    const bm = new BattleManager();
    const packBattle = bm.importCustomBattle('Custom Pack', makeCustomPackBuffer());
    const packId = packBattle.id;

    const engine = new GameEngine(packBattle.stages, {}, 77);
    engine.setBattle(packBattle);
    engine.options.difficulty = 3; // exclude masks cleared: all 5 maps allowed
    engine.startNewGame(false, 0);

    // Only the first playable stage (rec 0) is unlocked initially
    expect(engine.battleId).toBe(packId);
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
    const slot = engine.exportSaveSlot('Custom Pack');
    expect(slot.battleId).toBe(packId);
    expect(slot.unlockedStages).toEqual([0, 1]);

    const engine2 = new GameEngine([], {}, 88);
    engine2.setBattle(packBattle);
    engine2.loadSaveSlot(slot);
    expect(engine2.battleId).toBe(packId);
    expect(engine2.stageIndex).toBe(1);
    expect(engine2.stageNumber).toBe(2);
    expect(engine2.isStageUnlocked(0)).toBe(true);
    expect(engine2.isStageUnlocked(1)).toBe(true);
    expect(engine2.isStageUnlocked(2)).toBe(false);
  });

  it('restarts the same random stage without regenerating the map and restores pre-stage player & map state', () => {
    const bm = new BattleManager();
    const rndBattle = bm.getBattle(RANDOM_BATTLE_ID)!;

    const engine = new GameEngine([], {}, 4242);
    engine.setBattle(rndBattle);
    engine.options.difficulty = 2;
    engine.startNewGame(false);

    // Advance past stage_intro into playing
    for (let k = 0; k < 25; k++) {
      engine.stepFixedTick(FIXED_TICK_MS, { ...emptyInput(), fireNormal: true }, emptyInput());
    }
    expect(engine.state).toBe('playing');

    // Simulate carry-over state from a previous stage: mutate P1 loadout, finish Stage 1 -> Stage 2
    const p1Tank = engine.tanks.find((t) => t.isPlayer && t.playerNum === 1)!;
    p1Tank.speedLvl = 2;
    p1Tank.powerLvl = 2;
    p1Tank.armor = 5;
    p1Tank.specialWeapon = 3; // AP Gun
    p1Tank.specialAmmo = 12;
    engine.players[0].score = 12300;
    engine.players[0].lives = 3;
    engine.creditsLeft = 4;

    engine.enemyPool = [];
    engine.enemiesRemainingToSpawn = 0;
    engine.tanks = engine.tanks.filter((t) => t.isPlayer);
    engine.cookies = [];
    for (let k = 0; k < 600 && engine.stageNumber === 1; k++) {
      engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    }
    expect(engine.stageNumber).toBe(2);

    // Snapshot Stage 2's generated map & carried-over player state right at Stage 2 start
    const stage2Caption = engine.currentStage!.caption;
    const stage2Layer0 = Array.from(engine.currentStage!.layer0);
    const stage2Layer1 = Array.from(engine.currentStage!.layer1);
    const stage2Enemies = engine.currentStage!.enemyCounts.slice();
    const stage2Score = engine.players[0].score;
    const stage2Lives = engine.players[0].lives;
    const stage2Credits = engine.creditsLeft;

    // Enter playing on Stage 2 and mutate both map and player state
    for (let k = 0; k < 25; k++) {
      engine.stepFixedTick(FIXED_TICK_MS, { ...emptyInput(), fireNormal: true }, emptyInput());
    }
    const p1Stage2 = engine.tanks.find((t) => t.isPlayer && t.playerNum === 1)!;
    p1Stage2.speedLvl = 3;
    p1Stage2.powerLvl = 3;
    p1Stage2.armor = 1;
    p1Stage2.specialAmmo = 2;
    engine.players[0].lives = 1;
    engine.players[0].score = stage2Score + 5000;
    engine.creditsLeft = 2;
    // Destroy a Flag wall tile on the live TileMap
    const origFlagWall = engine.map.get1(19, 28);
    engine.map.set1(19, 28, -1, false);
    expect(engine.map.get1(19, 28)).toBe(-1);

    // Restart Stage 2
    engine.restartCurrentStage();

    // 1. Exact same random map is kept (not regenerated)
    expect(engine.stageNumber).toBe(2);
    expect(engine.currentStage!.caption).toBe(stage2Caption);
    expect(Array.from(engine.currentStage!.layer0)).toEqual(stage2Layer0);
    expect(Array.from(engine.currentStage!.layer1)).toEqual(stage2Layer1);
    expect(engine.currentStage!.enemyCounts).toEqual(stage2Enemies);
    // Destroyed tile is restored on the live TileMap
    expect(engine.map.get1(19, 28)).toBe(origFlagWall);

    // 2. Player & run state restored to pre-Stage-2 values
    expect(engine.creditsLeft).toBe(stage2Credits);
    expect(engine.players[0].lives).toBe(stage2Lives);
    expect(engine.players[0].score).toBe(stage2Score);
    const p1Restarted = engine.tanks.find((t) => t.isPlayer && t.playerNum === 1)!;
    expect(p1Restarted.speedLvl).toBe(2);
    expect(p1Restarted.powerLvl).toBe(2);
    expect(p1Restarted.armor).toBe(5);
    expect(p1Restarted.specialWeapon).toBe(3);
    expect(p1Restarted.specialAmmo).toBe(12);
  });
});
