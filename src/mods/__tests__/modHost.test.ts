import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BattleManager, OFFICIAL_BATTLE_ID, createBattleProvider } from '../../data/battleManager';
import { FIXED_TICK_MS } from '../../data/constants';
import { StageData } from '../../data/stageLoader';
import { GameEngine, PlayerInputState } from '../../engine/gameEngine';
import { ModHost, ModPlugin } from '../modHost';

function emptyInput(): PlayerInputState {
  return {
    up: false,
    down: false,
    left: false,
    right: false,
    fireNormal: false,
    fireSpecial: false,
    join: false,
  };
}

function makeMinimalStage(caption = 'Test Stage'): StageData {
  const counts = new Array(24).fill(0);
  counts[0] = 2;
  return {
    index: 0,
    caption,
    bgBitmap: '',
    bgColor: '#000000',
    bgHTile: false,
    bgVTile: false,
    enemyCounts: counts,
    enemyAppearMax: 4,
    difficultyExcludeMask: 0,
    includeMaxSpeedPower: false,
    includeMaxCaissonArmor: false,
    siBitmap: '',
    layer0: new Int16Array(40 * 30),
    layer1: new Int16Array(40 * 30),
  };
}

describe('ModHost lifecycle, load order, dependencies & persistence', () => {
  it('registers, enables, disables, and cleans up hooks + teardown callbacks', () => {
    const engine = new GameEngine([makeMinimalStage()], {}, 101);
    const host = new ModHost(engine);

    let cleanupCalls = 0;
    let teardownCalls = 0;
    const mod: ModPlugin = {
      manifest: { id: 'test-mod', name: 'Test Mod', version: '1.0.0' },
      setup(api) {
        api.on('beforeTick', () => {});
        return () => {
          cleanupCalls++;
        };
      },
      teardown() {
        teardownCalls++;
      },
    };

    host.register(mod);
    expect(host.getActiveModCount()).toBe(0);
    expect(engine.hooks.has('beforeTick')).toBe(false);

    expect(host.setEnabled('test-mod', true)).toBe(true);
    expect(host.getActiveModCount()).toBe(1);
    expect(engine.hooks.has('beforeTick')).toBe(true);

    expect(host.setEnabled('test-mod', false)).toBe(true);
    expect(host.getActiveModCount()).toBe(0);
    expect(engine.hooks.has('beforeTick')).toBe(false);
    expect(cleanupCalls).toBe(1);
    expect(teardownCalls).toBe(1);
  });

  it('reorders mods deterministically so hook execution follows loadOrder', () => {
    const engine = new GameEngine([makeMinimalStage()], {}, 202);
    const host = new ModHost(engine);
    const trace: string[] = [];

    host.register(
      {
        manifest: { id: 'mod-a', name: 'Mod A', version: '1.0.0' },
        setup(api) {
          api.on('beforeTick', () => trace.push('A'));
        },
      },
      { defaultEnabled: true }
    );
    host.register(
      {
        manifest: { id: 'mod-b', name: 'Mod B', version: '1.0.0' },
        setup(api) {
          api.on('beforeTick', () => trace.push('B'));
        },
      },
      { defaultEnabled: true }
    );

    const tickCtx = { engine, dt: FIXED_TICK_MS, p1Input: emptyInput(), p2Input: emptyInput() };
    engine.hooks.emit('beforeTick', tickCtx);
    expect(trace).toEqual(['A', 'B']);

    // Move B above A -> hooks should now fire B then A
    expect(host.moveOrder('mod-b', -1)).toBe(true);
    trace.length = 0;
    engine.hooks.emit('beforeTick', tickCtx);
    expect(trace).toEqual(['B', 'A']);
  });

  it('enforces dependencies when enabling and cascades disable on dependents', () => {
    const engine = new GameEngine([makeMinimalStage()], {}, 303);
    const host = new ModHost(engine);

    host.register({
      manifest: { id: 'core-lib', name: 'Core Lib', version: '1.0.0' },
      setup() {},
    });
    host.register({
      manifest: {
        id: 'child-mod',
        name: 'Child Mod',
        version: '1.0.0',
        dependencies: ['core-lib'],
      },
      setup() {},
    });

    // Cannot enable child-mod while core-lib is disabled
    expect(host.setEnabled('child-mod', true)).toBe(false);
    expect(host.get('child-mod')?.error).toContain('core-lib');

    // Enable core-lib first, then child-mod succeeds
    expect(host.setEnabled('core-lib', true)).toBe(true);
    expect(host.setEnabled('child-mod', true)).toBe(true);
    expect(host.getActiveModCount()).toBe(2);

    // Disabling core-lib automatically disables child-mod
    host.setEnabled('core-lib', false);
    expect(host.get('child-mod')?.enabled).toBe(false);
    expect(host.getActiveModCount()).toBe(0);
  });

  it('isolates errors thrown in setup() without crashing other mods', () => {
    const engine = new GameEngine([makeMinimalStage()], {}, 404);
    const host = new ModHost(engine);

    host.register({
      manifest: { id: 'broken-mod', name: 'Broken', version: '1.0.0' },
      setup() {
        throw new Error('Boom during setup');
      },
    });
    host.register({
      manifest: { id: 'healthy-mod', name: 'Healthy', version: '1.0.0' },
      setup(api) {
        api.on('beforeTick', () => {});
      },
    });

    expect(host.setEnabled('broken-mod', true)).toBe(false);
    expect(host.get('broken-mod')?.error).toBe('Boom during setup');
    expect(host.get('broken-mod')?.active).toBe(false);

    expect(host.setEnabled('healthy-mod', true)).toBe(true);
    expect(host.get('healthy-mod')?.active).toBe(true);
  });

  it('exports and restores persisted enabledIds and loadOrder', () => {
    const mods: ModPlugin[] = ['mod-a', 'mod-b'].map((id) => ({
      manifest: { id, name: id, version: '1.0.0' },
      setup() {},
    }));
    const engine = new GameEngine([makeMinimalStage()], {}, 505);
    const host = new ModHost(engine);
    for (const m of mods) host.register(m);

    host.setEnabled('mod-b', true);
    host.moveOrder('mod-b', -1);
    const saved = host.exportPersistedState();

    const engine2 = new GameEngine([makeMinimalStage()], {}, 505);
    const host2 = new ModHost(engine2);
    for (const m of mods) host2.register(m);
    host2.applyPersistedState(saved);

    expect(host2.listMods().map((r) => r.manifest.id)).toEqual(['mod-b', 'mod-a']);
    expect(host2.getEnabledModIds()).toEqual(['mod-b']);
    expect(host2.getActiveModCount()).toBe(1);
  });
});

describe('ModApi battle registration', () => {
  it('registers namespaced campaign battles from Stage.dat and removes them when the mod is disabled', () => {
    const engine = new GameEngine([makeMinimalStage()], {}, 303);
    const battles = new BattleManager();
    const host = new ModHost(engine, { battles });
    const dat = readFileSync(resolve(__dirname, '../../../public/assets/data/Stage.dat'));
    const buffer = dat.buffer.slice(dat.byteOffset, dat.byteOffset + dat.byteLength);
    let registeredId = '';

    host.register({
      manifest: { id: 'map-pack', name: 'Map Pack', version: '1.0.0' },
      setup(api) {
        const stages = api.parseStageDat(buffer).slice(1, 4); // 3 playable maps, no Splash record
        registeredId = api.registerBattle({ id: 'classic', name: { en: 'Classic 3', zh: '经典 3' }, stages });
      },
    });
    expect(battles.getBattle('map-pack:classic')).toBeUndefined();

    host.setEnabled('map-pack', true);
    expect(registeredId).toBe('map-pack:classic');
    const battle = battles.getBattle(registeredId)!;
    expect(battle).toMatchObject({ mode: 'campaign', ownerModId: 'map-pack', stageCount: 3, hasSplashRecord: false });
    expect(createBattleProvider(battle).getPlayableStages().length).toBe(3);

    host.setEnabled('map-pack', false);
    expect(battles.getBattle(registeredId)).toBeUndefined();
    expect(battles.getBattle(OFFICIAL_BATTLE_ID)).toBeDefined();
  });

  it('rejects invalid battle definitions as a mod setup error', () => {
    const host = new ModHost(new GameEngine([makeMinimalStage()], {}, 304), { battles: new BattleManager() });
    host.register({
      manifest: { id: 'bad-pack', name: 'Bad Pack', version: '1.0.0' },
      setup(api) {
        api.registerBattle({ id: 'empty', name: 'Empty', stages: [] });
      },
    });
    expect(host.setEnabled('bad-pack', false)).toBe(true);
    expect(host.setEnabled('bad-pack', true)).toBe(false);
    expect(host.get('bad-pack')?.error).toMatch(/stages/);
  });
});
