import { AudioManifestEntry } from '../audio/soundManager';

export interface SpriteMeta {
  index: number;
  file: string;
  width: number;
  height: number;
  patternWidth: number;
  patternHeight: number;
  cols: number;
  rows: number;
  count: number;
  transparent: boolean;
  transparentColorRGB: [number, number, number];
}

export interface AssetManifest {
  sprites: Record<string, SpriteMeta>;
  audio: AudioManifestEntry[];
  maps: Record<string, string>; // lowercase -> actual filename
}

export interface LoadedSheet {
  meta: SpriteMeta;
  img: HTMLImageElement;
}

const DEFAULT_PRELOAD_CONCURRENCY = 8;
const CORE_MAP_KEYS = ['title.jpg', 'hiscore.jpg', 'stagewin.bmp', 'stagelose.bmp'];

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    img.src = url;
  });
}

async function runWithConcurrency(
  tasks: ReadonlyArray<() => Promise<void>>,
  limit: number
): Promise<void> {
  const concurrency = Math.max(1, Math.min(limit, tasks.length));
  let nextIndex = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (nextIndex < tasks.length) {
        const idx = nextIndex++;
        await tasks[idx]();
      }
    })
  );
}

export class AssetLoader {
  manifest!: AssetManifest;
  readonly sheets = new Map<string, LoadedSheet>();
  readonly mapImages = new Map<string, HTMLImageElement>();
  private readonly pendingMapLoads = new Map<string, Promise<HTMLImageElement | null>>();
  private readonly imageLoader: (url: string) => Promise<HTMLImageElement>;

  constructor(imageLoader: (url: string) => Promise<HTMLImageElement> = loadImage) {
    this.imageLoader = imageLoader;
  }

  async loadAll(
    onProgress?: (pct: number, msg: string) => void,
    concurrency = DEFAULT_PRELOAD_CONCURRENCY
  ): Promise<AssetManifest> {
    onProgress?.(5, 'Loading asset manifest...');
    const resp = await fetch('./assets/manifest.json');
    if (!resp.ok) throw new Error('Failed to load ./assets/manifest.json');
    this.manifest = (await resp.json()) as AssetManifest;

    const spriteEntries = Object.entries(this.manifest.sprites);
    const coreSet = new Set(CORE_MAP_KEYS);
    const allMapKeys = [
      ...CORE_MAP_KEYS.filter((k) => Boolean(this.manifest.maps[k])),
      ...Object.keys(this.manifest.maps).filter((k) => !coreSet.has(k)),
    ];
    const total = spriteEntries.length + allMapKeys.length;
    let loaded = 0;

    const tasks: Array<() => Promise<void>> = [
      ...spriteEntries.map(([name, meta]) => async () => {
        const img = await this.imageLoader(`./assets/sprites/${meta.file}`);
        this.sheets.set(name, { meta, img });
        loaded++;
        onProgress?.(10 + Math.round((loaded / total) * 70), `Loaded sprite ${name}`);
      }),
      ...allMapKeys.map((key) => async () => {
        await this.ensureMapImage(key);
        loaded++;
        onProgress?.(10 + Math.round((loaded / total) * 70), `Loaded map ${key}`);
      }),
    ];

    await runWithConcurrency(tasks, concurrency);

    return this.manifest;
  }

  async ensureMapImage(filename: string): Promise<HTMLImageElement | null> {
    if (!filename) return null;
    const key = filename.trim().toLowerCase();
    const cached = this.mapImages.get(key);
    if (cached) return cached;

    const inFlight = this.pendingMapLoads.get(key);
    if (inFlight) return inFlight;

    const actual = this.manifest?.maps[key];
    if (!actual) return null;

    const promise = this.imageLoader(`./assets/map/${actual}`)
      .then((img) => {
        this.mapImages.set(key, img);
        return img;
      })
      .catch(() => null)
      .finally(() => {
        this.pendingMapLoads.delete(key);
      });

    this.pendingMapLoads.set(key, promise);
    return promise;
  }

  getMapImageSync(filename: string): HTMLImageElement | null {
    if (!filename) return null;
    const key = filename.trim().toLowerCase();
    const cached = this.mapImages.get(key);
    if (cached) return cached;
    // Kick off deduplicated lazy load in background (fallback if preload missed or failed)
    if (this.manifest?.maps[key]) {
      void this.ensureMapImage(key);
    }
    return null;
  }

  drawSprite(
    ctx: CanvasRenderingContext2D,
    sheetName: string,
    index: number,
    dx: number,
    dy: number,
    dw?: number,
    dh?: number
  ): void {
    const sheet = this.sheets.get(sheetName);
    if (!sheet) return;
    const { meta, img } = sheet;
    if (index < 0 || index >= meta.count) return;

    const col = index % meta.cols;
    const row = Math.floor(index / meta.cols);
    const sx = col * meta.patternWidth;
    const sy = row * meta.patternHeight;

    ctx.drawImage(
      img,
      sx,
      sy,
      meta.patternWidth,
      meta.patternHeight,
      Math.round(dx),
      Math.round(dy),
      dw ?? meta.patternWidth,
      dh ?? meta.patternHeight
    );
  }
}
