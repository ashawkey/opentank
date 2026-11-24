/**
 * Extracts crisp, chroma-keyed (transparent background) pixel-art icons from the native
 * Tank.png / Cookie.png / Flag.png sprite sheets so DOM overlays display 100% authentic game art!
 */

type NativeSheetKind = 'Tank' | 'Cookie' | 'Flag';

interface SheetSpec {
  url: string;
  cellW: number;
  cellH: number;
  cols: number;
  keyR: number;
  keyG: number;
  keyB: number;
}

const SHEET_SPECS: Record<NativeSheetKind, SheetSpec> = {
  Tank: {
    url: './assets/sprites/Tank.png',
    cellW: 32,
    cellH: 32,
    cols: 28,
    keyR: 4,
    keyG: 4,
    keyB: 252,
  },
  Cookie: {
    url: './assets/sprites/Cookie.png',
    cellW: 32,
    cellH: 32,
    cols: 25,
    keyR: 248,
    keyG: 0,
    keyB: 248,
  },
  Flag: {
    url: './assets/sprites/Flag.png',
    cellW: 32,
    cellH: 32,
    cols: 8,
    keyR: 248,
    keyG: 0,
    keyB: 248,
  },
};

const loadedSheets = new Map<NativeSheetKind, Promise<HTMLCanvasElement | null>>();
const iconUrlCache = new Map<string, string>();

function loadChromaKeyedSheet(kind: NativeSheetKind): Promise<HTMLCanvasElement | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve(null);
  }
  const existing = loadedSheets.get(kind);
  if (existing) return existing;

  const spec = SHEET_SPECS[kind];
  const promise = new Promise<HTMLCanvasElement | null>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const d = imgData.data;
        const { keyR, keyG, keyB } = spec;
        for (let i = 0; i < d.length; i += 4) {
          if (
            Math.abs(d[i] - keyR) <= 14 &&
            Math.abs(d[i + 1] - keyG) <= 14 &&
            Math.abs(d[i + 2] - keyB) <= 14
          ) {
            d[i + 3] = 0;
          }
        }
        ctx.putImageData(imgData, 0, 0);
        resolve(canvas);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = spec.url;
  });

  loadedSheets.set(kind, promise);
  return promise;
}

export function hydrateNativeSpriteIcons(root: HTMLElement): void {
  if (typeof document === 'undefined') return;
  const targets = root.querySelectorAll<HTMLImageElement>('img[data-rl-sheet]');
  if (targets.length === 0) return;

  targets.forEach((imgEl) => {
    const sheet = imgEl.dataset.rlSheet as NativeSheetKind | undefined;
    const idx = Number(imgEl.dataset.rlIdx ?? '0');
    if (!sheet || !(sheet in SHEET_SPECS)) return;

    const cacheKey = `${sheet}:${idx}`;
    const cached = iconUrlCache.get(cacheKey);
    if (cached) {
      imgEl.src = cached;
      return;
    }

    void loadChromaKeyedSheet(sheet).then((sheetCanvas) => {
      if (!sheetCanvas) return;
      const spec = SHEET_SPECS[sheet];
      const col = idx % spec.cols;
      const row = Math.floor(idx / spec.cols);
      const tile = document.createElement('canvas');
      tile.width = spec.cellW;
      tile.height = spec.cellH;
      const tctx = tile.getContext('2d');
      if (!tctx) return;
      tctx.drawImage(
        sheetCanvas,
        col * spec.cellW,
        row * spec.cellH,
        spec.cellW,
        spec.cellH,
        0,
        0,
        spec.cellW,
        spec.cellH
      );
      const url = tile.toDataURL('image/png');
      iconUrlCache.set(cacheKey, url);
      imgEl.src = url;
    });
  });
}

export function spriteImgTag(
  sheet: NativeSheetKind,
  index: number,
  sizePx = 32,
  extraClass = ''
): string {
  const cached = iconUrlCache.get(`${sheet}:${index}`);
  const srcAttr = cached ? ` src="${cached}"` : '';
  return `<img class="rl-sprite ${extraClass}" data-rl-sheet="${sheet}" data-rl-idx="${index}"${srcAttr} style="width:${sizePx}px;height:${sizePx}px;" alt="" />`;
}
