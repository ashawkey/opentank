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

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    img.src = url;
  });
}

export class AssetLoader {
  manifest!: AssetManifest;
  readonly sheets = new Map<string, LoadedSheet>();
  readonly mapImages = new Map<string, HTMLImageElement>();

  async loadAll(onProgress?: (pct: number, msg: string) => void): Promise<AssetManifest> {
    onProgress?.(5, 'Loading asset manifest...');
    const resp = await fetch('./assets/manifest.json');
    if (!resp.ok) throw new Error('Failed to load ./assets/manifest.json');
    this.manifest = (await resp.json()) as AssetManifest;

    const spriteEntries = Object.entries(this.manifest.sprites);
    const coreMaps = ['title.jpg', 'hiscore.jpg', 'stagewin.bmp', 'stagelose.bmp'];
    const total = spriteEntries.length + coreMaps.length;
    let loaded = 0;

    await Promise.all([
      ...spriteEntries.map(async ([name, meta]) => {
        const img = await loadImage(`./assets/sprites/${meta.file}`);
        this.sheets.set(name, { meta, img });
        loaded++;
        onProgress?.(10 + Math.round((loaded / total) * 70), `Loaded sprite ${name}`);
      }),
      ...coreMaps.map(async (key) => {
        await this.ensureMapImage(key);
        loaded++;
        onProgress?.(10 + Math.round((loaded / total) * 70), `Loaded screen ${key}`);
      }),
    ]);

    return this.manifest;
  }

  async ensureMapImage(filename: string): Promise<HTMLImageElement | null> {
    if (!filename) return null;
    const key = filename.trim().toLowerCase();
    const cached = this.mapImages.get(key);
    if (cached) return cached;

    const actual = this.manifest?.maps[key];
    if (!actual) return null;

    try {
      const img = await loadImage(`./assets/map/${actual}`);
      this.mapImages.set(key, img);
      return img;
    } catch {
      return null;
    }
  }

  getMapImageSync(filename: string): HTMLImageElement | null {
    if (!filename) return null;
    const key = filename.trim().toLowerCase();
    const cached = this.mapImages.get(key);
    if (cached) return cached;
    // Kick off lazy load in background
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
