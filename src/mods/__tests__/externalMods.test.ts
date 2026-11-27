import { describe, expect, it } from 'vitest';
import { GameEngine } from '../../engine/gameEngine';
import { loadExternalMods, parseExternalManifest } from '../externalMods';
import { ModHost } from '../modHost';

describe('External mod manifest (desktop mods/ folder)', () => {
  it('parses a valid manifest and defaults main to index.js', () => {
    const m = parseExternalManifest({
      id: 'my-mod',
      name: { en: 'My Mod', zh: '我的模组' },
      version: '1.0.0',
      dependencies: ['other'],
    });
    expect(m).toMatchObject({ id: 'my-mod', main: 'index.js', source: 'custom' });
    expect(parseExternalManifest({ id: 'a', name: 'A', version: '1', main: 'src/entry.mjs' }).main).toBe(
      'src/entry.mjs'
    );
  });

  it('rejects invalid fields and entry paths escaping the mod folder', () => {
    const base = { id: 'a', name: 'A', version: '1' };
    expect(() => parseExternalManifest(null)).toThrow();
    expect(() => parseExternalManifest({ ...base, id: '' })).toThrow(/id/);
    expect(() => parseExternalManifest({ ...base, id: '../x' })).toThrow(/id/);
    expect(() => parseExternalManifest({ ...base, name: 3 })).toThrow(/name/);
    expect(() => parseExternalManifest({ ...base, version: undefined })).toThrow(/version/);
    expect(() => parseExternalManifest({ ...base, dependencies: [1] })).toThrow(/dependencies/);
    for (const main of ['../evil.js', '/abs.js', 'a//b.js', 'a\\b.js', 'index.ts', './index.js']) {
      expect(() => parseExternalManifest({ ...base, main })).toThrow(/main/);
    }
  });

  it('is a no-op outside the Tauri desktop shell', async () => {
    const host = new ModHost(new GameEngine([], {}, 1));
    expect(await loadExternalMods(host)).toEqual({ loaded: [], errors: [] });
    expect(host.listMods()).toEqual([]);
  });
});
