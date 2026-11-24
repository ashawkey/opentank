import { describe, expect, it } from 'vitest';
import { FIXED_TICK_MS, WeaponType } from '../../data/constants';
import { StageData } from '../../data/stageLoader';
import { GameEngine, PlayerInputState } from '../../engine/gameEngine';
import { BUILTIN_EXAMPLE_MODS, bountyHunterMod, turboOverdriveMod } from '../builtin/exampleMods';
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
    const engine = new GameEngine([makeMinimalStage()], {}, 505);
    const host = new ModHost(engine);
    for (const m of BUILTIN_EXAMPLE_MODS) host.register(m);

    host.setEnabled(bountyHunterMod.manifest.id, true);
    host.moveOrder(bountyHunterMod.manifest.id, -1);
    const saved = host.exportPersistedState();

    const engine2 = new GameEngine([makeMinimalStage()], {}, 505);
    const host2 = new ModHost(engine2);
    for (const m of BUILTIN_EXAMPLE_MODS) host2.register(m);
    host2.applyPersistedState(saved);

    expect(host2.listMods().map((r) => r.manifest.id)).toEqual([
      bountyHunterMod.manifest.id,
      turboOverdriveMod.manifest.id,
    ]);
    expect(host2.getEnabledModIds()).toEqual([bountyHunterMod.manifest.id]);
    expect(host2.getActiveModCount()).toBe(1);
  });

  it('built-in Turbo Overdrive mod boosts player speed and reduces fire cooldown when enabled', () => {
    const engine = new GameEngine([makeMinimalStage()], {}, 606);
    const host = new ModHost(engine);
    host.register(turboOverdriveMod);
    host.setEnabled(turboOverdriveMod.manifest.id, true);

    engine.startNewGame(false);
    for (let i = 0; i < 140; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
    const pTank = engine.tanks.find((t) => t.isPlayer)!;
    pTank.spawnAnimMs = 0;
    pTank.fireCooldownMs = 0;

    expect(engine.tryFireWeapon(pTank, WeaponType.Normal)).toBe(true);
    // Vanilla cooldown is 125 * 6 = 750 -> 0.7x = 525
    expect(pTank.fireCooldownMs).toBe(525);
  });
});
