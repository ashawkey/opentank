import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssetLoader, AssetManifest } from '../assetLoader';

function makeManifest(): AssetManifest {
  return {
    sprites: {
      Tank: {
        index: 0,
        file: 'Tank.png',
        width: 32,
        height: 32,
        patternWidth: 32,
        patternHeight: 32,
        cols: 1,
        rows: 1,
        count: 1,
        transparent: true,
        transparentColorRGB: [0, 0, 0],
      },
    },
    audio: [],
    maps: {
      'title.jpg': 'Title.JPG',
      'hiscore.jpg': 'Hiscore.jpg',
      'stagewin.bmp': 'StageWin.png',
      'stagelose.bmp': 'StageLose.png',
      'bg00.jpg': 'BG00.jpg',
      'bg01.jpg': 'BG01.JPG',
      'si00.jpg': 'SI00.jpg',
    },
  };
}

describe('AssetLoader', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('preloads all sprites and all map images with bounded concurrency', async () => {
    const manifest = makeManifest();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => manifest,
    } as Response);

    let active = 0;
    let peakActive = 0;
    const loadedUrls: string[] = [];

    const loader = new AssetLoader(async (url) => {
      active++;
      peakActive = Math.max(peakActive, active);
      loadedUrls.push(url);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return { src: url } as HTMLImageElement;
    });

    const progressUpdates: number[] = [];
    await loader.loadAll((pct) => progressUpdates.push(pct), 3);

    expect(loader.sheets.size).toBe(1);
    expect(loader.mapImages.size).toBe(Object.keys(manifest.maps).length);
    expect(loader.getMapImageSync('BG00.jpg')).not.toBeNull();
    expect(loader.getMapImageSync('bg01.jpg')).not.toBeNull();
    expect(loader.getMapImageSync('SI00.jpg')).not.toBeNull();
    expect(peakActive).toBeLessThanOrEqual(3);
    expect(loadedUrls[1]).toBe('./assets/map/Title.JPG');
    expect(progressUpdates[progressUpdates.length - 1]).toBe(80);
  });

  it('deduplicates concurrent in-flight loads for the same map image', async () => {
    let resolveLoad!: (img: HTMLImageElement) => void;
    let calls = 0;

    const loader = new AssetLoader(() => {
      calls++;
      return new Promise<HTMLImageElement>((resolve) => {
        resolveLoad = resolve;
      });
    });
    loader.manifest = makeManifest();

    // Simulate repeated per-frame getMapImageSync + ensureMapImage while network is slow
    expect(loader.getMapImageSync('BG00.jpg')).toBeNull();
    expect(loader.getMapImageSync('bg00.jpg')).toBeNull();
    const p1 = loader.ensureMapImage('BG00.jpg');
    const p2 = loader.ensureMapImage('bg00.jpg');

    expect(calls).toBe(1);

    const fakeImg = { src: './assets/map/BG00.jpg' } as HTMLImageElement;
    resolveLoad(fakeImg);

    const [img1, img2] = await Promise.all([p1, p2]);
    expect(img1).toBe(fakeImg);
    expect(img2).toBe(fakeImg);
    expect(loader.getMapImageSync('BG00.jpg')).toBe(fakeImg);
  });

  it('allows retrying a map image after a transient load failure', async () => {
    let attempt = 0;
    const fakeImg = { src: './assets/map/BG01.JPG' } as HTMLImageElement;

    const loader = new AssetLoader(async () => {
      attempt++;
      if (attempt === 1) throw new Error('network error');
      return fakeImg;
    });
    loader.manifest = makeManifest();

    expect(await loader.ensureMapImage('BG01.JPG')).toBeNull();
    expect(await loader.ensureMapImage('BG01.JPG')).toBe(fakeImg);
    expect(attempt).toBe(2);
  });
});
