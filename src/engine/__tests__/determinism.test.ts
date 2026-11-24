import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FIXED_TICK_MS } from '../../data/constants';
import { parseStageDat } from '../../data/stageLoader';
import { GameEngine, OnlineMatchConfig, PlayerInputState } from '../gameEngine';

function loadOfficialStages() {
  const buf = readFileSync(resolve(__dirname, '../../../public/assets/data/Stage.dat'));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return parseStageDat(ab);
}

function scriptedInput(tick: number, offset: number): PlayerInputState {
  const phase = (tick + offset) % 120;
  return {
    up: phase >= 0 && phase < 30,
    down: phase >= 30 && phase < 50,
    left: phase >= 50 && phase < 85,
    right: phase >= 85 && phase < 120,
    fireNormal: (tick + offset) % 7 === 0,
    fireSpecial: (tick + offset) % 29 === 0,
    join: false,
  };
}

describe('Online Lockstep Engine Determinism', () => {
  it('produces identical computeSyncHash() across two engines over 2,000 ticks', () => {
    const stages = loadOfficialStages();
    const config: OnlineMatchConfig = {
      seed: 0x1234abcd,
      difficulty: 2,
      credits: 5,
      gameSpeed: 1,
      startStage: 1,
      friendlyFire: false,
      randomStages: false,
      p1Name: 'Alpha',
      p2Name: 'Bravo',
    };

    const e1 = new GameEngine(stages);
    const e2 = new GameEngine(stages);

    e1.startOnlineMatch(config);
    e2.startOnlineMatch(config);

    expect(e1.computeSyncHash()).toBe(e2.computeSyncHash());

    for (let t = 0; t < 2000; t++) {
      const p1 = scriptedInput(t, 0);
      const p2 = scriptedInput(t, 43);
      e1.stepFixedTick(FIXED_TICK_MS, p1, p2);
      e2.stepFixedTick(FIXED_TICK_MS, p1, p2);

      if (t % 50 === 0) {
        expect(e1.computeSyncHash()).toBe(e2.computeSyncHash());
      }
    }

    expect(e1.tickCount).toBe(2000);
    expect(e2.tickCount).toBe(2000);
    expect(e1.computeSyncHash()).toBe(e2.computeSyncHash());
    expect(e1.players[0].score).toBe(e2.players[0].score);
    expect(e1.players[1].score).toBe(e2.players[1].score);
  });

  it('produces identical computeSyncHash() across two engines in Endless Random mode', () => {
    const stages = loadOfficialStages();
    const config: OnlineMatchConfig = {
      seed: 0xdeadbeef,
      difficulty: 3,
      credits: 5,
      gameSpeed: 1,
      startStage: 1,
      friendlyFire: false,
      randomStages: true,
      p1Name: 'Alpha',
      p2Name: 'Bravo',
    };

    const e1 = new GameEngine(stages);
    const e2 = new GameEngine(stages);

    e1.startOnlineMatch(config);
    e2.startOnlineMatch(config);

    expect(e1.currentStage?.caption).toBe(e2.currentStage?.caption);
    expect(e1.computeSyncHash()).toBe(e2.computeSyncHash());

    for (let t = 0; t < 1000; t++) {
      const p1 = scriptedInput(t, 11);
      const p2 = scriptedInput(t, 57);
      e1.stepFixedTick(FIXED_TICK_MS, p1, p2);
      e2.stepFixedTick(FIXED_TICK_MS, p1, p2);
      if (t % 50 === 0) {
        expect(e1.computeSyncHash()).toBe(e2.computeSyncHash());
      }
    }
    expect(e1.computeSyncHash()).toBe(e2.computeSyncHash());
  });
});
