import {
  AuxItem,
  DIFFICULTIES,
  Direction,
  HUD_LAYOUT,
  MAP_COLS,
  MAP_ROWS,
  SCREEN_HEIGHT,
  SCREEN_WIDTH,
  TILE_SIZE,
  WEAPONS,
  WeaponType,
} from '../data/constants';
import { GameEngine, PlayerProfile, StageScoreSummary } from '../engine/gameEngine';
import { FloatingTextEntity, TankEntity, getExplosionTileFrame } from '../engine/entities';
import { isGrass, isBurnedGrass } from '../engine/tileMap';
import { I18N, Lang, Translations } from '../i18n';
import { AssetLoader } from './assetLoader';

/** Resolve a floating text entity to its localized string for the active UI language. */
export function formatFloatingText(
  ft: Pick<FloatingTextEntity, 'text' | 'payload'>,
  lang: Lang
): string {
  const p = ft.payload;
  if (!p) return ft.text;
  const t = I18N[lang];
  switch (p.kind) {
    case 'cookie':
      return t.cookieNames[p.cookie] ?? ft.text;
    case 'hits':
      return t.floatingHits(p.hits, p.bonus);
    case 'combo':
      return t.floatingCombos(p.combos, p.pts, p.pct);
    case 'extra_life':
      return t.floatingExtraLife;
    case 'localized':
      return lang === 'zh' ? p.zh : p.en;
  }
}

/** Exact Tank.png row-0 columns corresponding to the 4x2 enemy icons on StageScore.png */
const STAGE_SCORE_TANK_COLS: readonly (readonly [number, number])[] = [
  [5, 7],   // Row 0 (x1): White normal, Brown normal
  [9, 27],  // Row 1 (x2): Dark green rapid, Bright green mine
  [22, 15], // Row 2 (x3): Silver/grey explosive, Brown double-drum fire
  [17, 19], // Row 3 (x4): Green heavy AP, Gold heavy AP
];

const UI_FONT_FAMILY =
  '"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans SC", system-ui, sans-serif';

function isPureAscii(text: string): boolean {
  return /^[\x20-\x7e\n]*$/.test(text);
}

// ---------- Pure Testable Sprite & HUD Helpers (verified against Tank.exe) ----------

/** Exact Tank.png column (0..27) matching 0x492d98 / 0x492e9e */
export function getTankSpriteCol(tank: Pick<TankEntity, 'isPlayer' | 'playerNum' | 'spriteCol' | 'speedLvl' | 'powerLvl'>): number {
  if (!tank.isPlayer) return tank.spriteCol;
  const upgraded = tank.speedLvl + tank.powerLvl >= 3 ? 1 : 0;
  return (tank.playerNum === 1 ? 0 : 2) + upgraded;
}

/** Exact Tank.png row (0..7) matching TTankSprite.DoDraw (0x492116..0x49218b):
 *  Rows 0..3 = normal palette; rows 4..7 = hit-flash palette ONLY while hitFlashMs > 0 (never constantly flashing!). */
export function getTankSpriteRow(
  tank: Pick<TankEntity, 'dir' | 'hitFlashMs'>,
  tickCount: number
): number {
  if (tank.hitFlashMs > 0 && (tickCount & 1) === 1) {
    return tank.dir + 4;
  }
  return tank.dir;
}

/** Exact Tank_T.png overlay (48x48, 8 cols x 3 rows) matching 0x49495a..0x4949e0 & 0x494c4a..0x494cd0:
 *  - Row 1 (8..15):  Spider web (solid with outer ring) when frozen holdMs > 5000ms
 *  - Row 2 (16..23): Spider web (expiring, no outer ring) when frozen 1000ms < holdMs <= 5000ms
 *  - Row 0 (0..7):   Invulnerability spinning arcs when invulnMs >= 3000ms (and holdMs <= 1000ms) */
export function getTankOverlaySprite(
  tank: Pick<TankEntity, 'isPlayer' | 'spawnAnimMs' | 'invulnMs'>,
  holdEnemyMs: number,
  holdPlayerMs: number,
  tickCount: number
): { row: number; index: number } | null {
  if (tank.spawnAnimMs > 0) return null;
  const holdMs = tank.isPlayer ? holdPlayerMs : holdEnemyMs;
  const frame = Math.floor(tickCount / 2) & 7;

  if (holdMs > 5000) {
    return { row: 1, index: 8 + frame };
  }
  if (holdMs > 1000) {
    return { row: 2, index: 16 + frame };
  }
  if (tank.invulnMs >= 3000) {
    return { row: 0, index: frame };
  }
  return null;
}

/** Exact _B_Explose.png 16x16 tile index: 8 vertical 48x48 frames (3x3 = 9 shapes per frame) */
export function getExplosionSpriteIndex(frame: number, shape: number): number {
  return frame * 9 + shape;
}

/** Exact bullet sprite frame index (8-frame sheets: 2 anim frames per dir; 4-frame sheets: 1 per dir) */
export function getBulletSpriteFrame(dir: Direction, animFrame: number, sheetCount: number): number {
  return sheetCount >= 8 ? dir * 2 + ((animFrame >> 2) & 1) : dir;
}

/** Exact Tank.exe HUD score format 'Sc%8.6d' (0x499588) */
export function formatScoreHud(score: number): string {
  const digits = String(Math.max(0, Math.floor(score))).padStart(6, '0');
  return `Sc${digits.padStart(8, ' ')}`;
}

/** Exact Armor bar glyphs from Text.png: 16 = full yellow bar (2 HP), 17 = half bar (1 HP) */
export function getArmorBarGlyphs(armor: number): number[] {
  const clamped = Math.max(0, Math.min(8, Math.floor(armor)));
  const glyphs: number[] = [];
  const full = Math.floor(clamped / 2);
  for (let i = 0; i < full; i++) glyphs.push(16);
  if (clamped % 2 === 1) glyphs.push(17);
  return glyphs;
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private assets: AssetLoader;
  /** Active UI language synchronized from Settings (applies to HUD, floating text, menus & settlement). */
  public lang: Lang = 'en';
  /** When true, omits hardcoded F-key prompts on Title.jpg so the modern Start Menu overlay renders cleanly. */
  public hideLegacyTitleText = false;
  /** When true, omits the canvas PAUSED bitmap text while the modern Pause Menu overlay is open. */
  public hideCanvasPauseBanner = false;

  constructor(canvas: HTMLCanvasElement, assets: AssetLoader) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable');
    this.ctx = ctx;
    this.ctx.imageSmoothingEnabled = false;
    this.assets = assets;
  }

  private tr(): Translations {
    return I18N[this.lang];
  }

  render(engine: GameEngine, fps: number): void {
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;

    const emitPlayfieldHook = () => {
      if (engine.hooks.has('afterRenderPlayfield')) {
        engine.hooks.emit('afterRenderPlayfield', { engine, ctx, renderer: this });
      }
    };
    const emitHudHook = () => {
      if (engine.hooks.has('afterRenderHud')) {
        engine.hooks.emit('afterRenderHud', { engine, ctx, renderer: this });
      }
    };

    const renderHudWithHooks = () => {
      let skipVanillaHud = false;
      if (engine.hooks.has('beforeRenderHud')) {
        const hudCtx = engine.hooks.emit('beforeRenderHud', {
          engine,
          ctx,
          renderer: this,
          cancel: false,
        });
        skipVanillaHud = hudCtx.cancel;
      }
      if (!skipVanillaHud) {
        this.renderHud(engine);
      }
      emitHudHook();
    };

    switch (engine.state) {
      case 'splash':
        this.renderPlayfield(engine);
        emitPlayfieldHook();
        this.renderSplashOverlay();
        break;
      case 'title':
        this.renderTitle(engine);
        break;
      case 'hiscore':
        this.renderHiscore(engine);
        break;
      case 'stage_intro':
        this.renderPlayfield(engine);
        emitPlayfieldHook();
        this.renderStageIntroOverlay(engine);
        break;
      case 'playing':
        this.renderPlayfield(engine);
        emitPlayfieldHook();
        renderHudWithHooks();
        if (engine.paused && !this.hideCanvasPauseBanner) this.renderPauseBanner();
        break;
      case 'stage_out':
        this.renderPlayfield(engine);
        emitPlayfieldHook();
        renderHudWithHooks();
        this.renderStageOutOverlay(engine);
        break;
      case 'stage_score':
        this.renderStageScore(engine);
        break;
      case 'game_over':
        this.renderPlayfield(engine);
        emitPlayfieldHook();
        this.renderGameOver(engine);
        break;
    }

    if (engine.options.showFps) {
      this.drawBitmapText(`FPS:${Math.round(fps)}`, 4, SCREEN_HEIGHT - 18, 'Text2');
    }
  }

  // ---------- Bitmap Font Helpers (Text, Text2, Text3) ----------

  drawBitmapText(
    text: string,
    x: number,
    y: number,
    font: 'Text' | 'Text2' | 'Text3' = 'Text2',
    scale = 1
  ): void {
    const sheet = this.assets.sheets.get(font);
    if (!sheet) return;
    const cw = sheet.meta.patternWidth * scale;
    const ch = sheet.meta.patternHeight * scale;
    const lines = text.split('\n');
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      let cx = x;
      const cy = y + li * (ch + 2);
      for (let i = 0; i < line.length; i++) {
        const code = line.charCodeAt(i);
        if (code >= 32 && code < sheet.meta.count) {
          this.assets.drawSprite(this.ctx, font, code, cx, cy, cw, ch);
        }
        cx += cw;
      }
    }
  }

  private drawCenteredBitmapText(
    text: string,
    y: number,
    font: 'Text' | 'Text2' | 'Text3' = 'Text3',
    scale = 1
  ): void {
    const sheet = this.assets.sheets.get(font);
    const cw = (sheet?.meta.patternWidth ?? 12) * scale;
    const lines = text.split('\n');
    const ch = (sheet?.meta.patternHeight ?? 24) * scale;
    for (let i = 0; i < lines.length; i++) {
      const w = lines[i].length * cw;
      this.drawBitmapText(lines[i], Math.floor((SCREEN_WIDTH - w) / 2), y + i * (ch + 4), font, scale);
    }
  }

  /** Draw a sprite from any loaded sheet (public helper for Mod HUD / Playfield overlays) */
  drawSprite(sheetName: string, index: number, x: number, y: number, w?: number, h?: number): void {
    this.assets.drawSprite(this.ctx, sheetName, index, x, y, w, h);
  }

  /** Draw a 2-cell wide icon from Text.png (indices 0..25 or 128..137) */
  drawTextIcon(startIdx: number, x: number, y: number): void {
    this.assets.drawSprite(this.ctx, 'Text', startIdx, x, y);
    this.assets.drawSprite(this.ctx, 'Text', startIdx + 1, x + 12, y);
  }

  /**
   * Draw arcade text matching Text / Text2 / Text3 styling.
   * Uses classic bitmap fonts for pure ASCII strings and crisp gradient+outlined CJK typography
   * whenever non-ASCII characters (e.g. Chinese UI or player names) are present.
   */
  drawArcadeText(
    text: string,
    x: number,
    y: number,
    font: 'Text' | 'Text2' | 'Text3' = 'Text2',
    scale = 1,
    align: CanvasTextAlign = 'left'
  ): void {
    if (isPureAscii(text)) {
      const sheet = this.assets.sheets.get(font);
      const cw = (sheet?.meta.patternWidth ?? 10) * scale;
      const ch = (sheet?.meta.patternHeight ?? 16) * scale;
      const lines = text.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const w = lines[i].length * cw;
        const lx =
          align === 'center'
            ? Math.floor(x - w / 2)
            : align === 'right'
              ? Math.floor(x - w)
              : Math.floor(x);
        this.drawBitmapText(lines[i], lx, y + i * (ch + 3), font, scale);
      }
      return;
    }

    const ctx = this.ctx;
    const baseSize = font === 'Text3' ? 24 : font === 'Text' ? 18 : 13.5;
    const fontSize = Math.round(baseSize * scale);
    const lineHeight = Math.round(fontSize * 1.28);
    const lines = text.split('\n');

    ctx.save();
    ctx.font = `700 ${fontSize}px ${UI_FONT_FAMILY}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'top';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const ly = Math.round(y + i * lineHeight);
      const grad = ctx.createLinearGradient(0, ly, 0, ly + fontSize);
      if (font === 'Text3') {
        grad.addColorStop(0, '#fff7b2');
        grad.addColorStop(0.48, '#facc15');
        grad.addColorStop(1, '#d97706');
      } else if (font === 'Text') {
        grad.addColorStop(0, '#f8fafc');
        grad.addColorStop(0.5, '#e2e8f0');
        grad.addColorStop(0.54, '#f5d061');
        grad.addColorStop(1, '#b4821a');
      } else {
        grad.addColorStop(0, '#60a5fa');
        grad.addColorStop(0.45, '#38f8e2');
        grad.addColorStop(1, '#4ade80');
      }

      ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
      ctx.shadowBlur = 3;
      ctx.shadowOffsetX = 1;
      ctx.shadowOffsetY = 1.5;
      ctx.lineWidth = font === 'Text3' ? 4 : 3;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.9)';
      ctx.strokeText(line, x, ly);

      ctx.shadowColor = 'transparent';
      ctx.fillStyle = grad;
      ctx.fillText(line, x, ly);
    }
    ctx.restore();
  }

  private drawCenteredArcadeText(
    text: string,
    y: number,
    font: 'Text' | 'Text2' | 'Text3' = 'Text3',
    scale = 1
  ): void {
    this.drawArcadeText(text, SCREEN_WIDTH / 2, y, font, scale, 'center');
  }

  private measureArcadeTextWidth(
    text: string,
    font: 'Text' | 'Text2' | 'Text3' = 'Text2',
    scale = 1
  ): number {
    const lines = text.split('\n');
    if (isPureAscii(text)) {
      const sheet = this.assets.sheets.get(font);
      const cw = (sheet?.meta.patternWidth ?? 10) * scale;
      let maxW = 0;
      for (const l of lines) maxW = Math.max(maxW, l.length * cw);
      return maxW;
    }
    const ctx = this.ctx;
    const baseSize = font === 'Text3' ? 24 : font === 'Text' ? 18 : 13.5;
    const fontSize = Math.round(baseSize * scale);
    ctx.save();
    ctx.font = `700 ${fontSize}px ${UI_FONT_FAMILY}`;
    let maxW = 0;
    for (const l of lines) maxW = Math.max(maxW, ctx.measureText(l).width);
    ctx.restore();
    return maxW;
  }

  drawRoundedRect(x: number, y: number, w: number, h: number, r: number): void {
    const ctx = this.ctx;
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  private truncateCanvasText(text: string, maxWidth: number, font: string): string {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = font;
    if (ctx.measureText(text).width <= maxWidth) {
      ctx.restore();
      return text;
    }
    let trimmed = text;
    while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
      trimmed = trimmed.slice(0, -1);
    }
    ctx.restore();
    return `${trimmed}…`;
  }

  // ---------- Splash Stage Demo Overlay (Exact 0x4c990a) ----------

  private renderSplashOverlay(): void {
    this.drawCenteredBitmapText('Designer:  Leonardo Liang', 410, 'Text', 1);
    this.drawCenteredBitmapText('E-mail: Leonardo263090@21cn.com', 435, 'Text', 1);
  }

  // ---------- Title Screen (Exact 0x4ca448) ----------

  private renderTitle(engine: GameEngine): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#305070'; // 0x4ca4c8: TColor $305070
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);

    const bg = this.assets.getMapImageSync('title.jpg');
    if (bg) {
      ctx.drawImage(bg, 0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
    }

    if (this.hideLegacyTitleText) {
      return;
    }

    // Exact pulsing main prompt in Text3 at y=180 (0x4ca526..0x4ca596)
    const prompt = engine.canContinueFromTitle()
      ? 'Press Fire Button to Continue'
      : 'Press Fire Button to Start';
    const pulsePhase = (engine.stateTimerMs % 2000) / 1000;
    const pulseT = pulsePhase <= 1 ? pulsePhase : 2 - pulsePhase;
    const promptAlpha = (160 + (255 - 160) * pulseT) / 255;

    ctx.save();
    ctx.globalAlpha = promptAlpha;
    this.drawCenteredBitmapText(prompt, 180, 'Text3', 1);
    ctx.restore();

    // Exact 4 hotkey lines in Text at x=180, fanning from y=235 to 235 + i * 27.5 over 500ms (0x4ca5ae..0x4ca625)
    const lines = [
      'Press [F1] to Show Help',
      'Press [F4] to FullScreen',
      'Press [F9] to Set Option',
      'Press [ESC] to Quit',
    ];
    const fanT = Math.min(1, engine.stateTimerMs / 500);
    for (let i = 0; i < lines.length; i++) {
      const y = Math.round(235 + i * 27.5 * fanT);
      this.drawBitmapText(lines[i], 180, y, 'Text', 1);
    }
  }

  // ---------- High Score Screen ----------

  private renderHiscore(engine: GameEngine): void {
    const ctx = this.ctx;
    const t = this.tr();
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);

    const bg = this.assets.getMapImageSync('hiscore.jpg');
    if (bg) {
      ctx.drawImage(bg, 0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
    }

    this.drawCenteredArcadeText(t.hiscoreTitle, 26, 'Text3', 1);

    const startY = 92;
    if (engine.highScores.length === 0) {
      this.drawCenteredArcadeText(t.hiscoreEmpty, 210, 'Text', 1);
    } else {
      ctx.save();
      this.drawRoundedRect(54, startY - 12, SCREEN_WIDTH - 108, Math.min(10, engine.highScores.length) * 32 + 20, 10);
      ctx.fillStyle = 'rgba(10, 14, 22, 0.64)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(245, 208, 97, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();

      for (let i = 0; i < engine.highScores.length; i++) {
        const e = engine.highScores[i];
        const rowY = startY + i * 32;
        const rank = `${String(i + 1).padStart(2, ' ')}.`;
        const name = (e.name || 'Player').slice(0, 12);
        const score = String(e.score).padStart(8, ' ');
        const stg = t.hiscoreStageShort(e.stage);
        const diff = t.difficulties[e.difficulty] ?? DIFFICULTIES[e.difficulty]?.name ?? '';

        this.drawArcadeText(rank, 72, rowY, 'Text', 0.9, 'left');
        this.drawArcadeText(name, 114, rowY, 'Text', 0.9, 'left');
        this.drawArcadeText(score, 376, rowY, 'Text', 0.9, 'right');
        this.drawArcadeText(stg, 404, rowY, 'Text2', 1, 'left');
        this.drawArcadeText(diff, 566, rowY, 'Text2', 1, 'right');
      }
    }

    this.drawCenteredArcadeText(t.hiscoreReturnHint, 442, 'Text2', 1);
  }

  // ---------- Stage Intro Overlay ----------

  private renderStageIntroOverlay(engine: GameEngine): void {
    const ctx = this.ctx;
    const t = this.tr();
    const stage = engine.currentStage;
    const progress = Math.min(1, engine.stateTimerMs / 2600);

    // Original StageIn splits 4 quadrants sliding outward in final 500ms
    const siImg = stage?.siBitmap ? this.assets.getMapImageSync(stage.siBitmap) : null;
    const slideT = engine.stateTimerMs > 2000 ? (engine.stateTimerMs - 2000) / 600 : 0;

    if (siImg) {
      const halfW = SCREEN_WIDTH / 2;
      const halfH = SCREEN_HEIGHT / 2;
      const ox = Math.round(slideT * halfW);
      const oy = Math.round(slideT * halfH);
      const sw = siImg.width / 2;
      const sh = siImg.height / 2;

      ctx.drawImage(siImg, 0, 0, sw, sh, -ox, -oy, halfW, halfH);
      ctx.drawImage(siImg, sw, 0, sw, sh, halfW + ox, -oy, halfW, halfH);
      ctx.drawImage(siImg, 0, sh, sw, sh, -ox, halfH + oy, halfW, halfH);
      ctx.drawImage(siImg, sw, sh, sw, sh, halfW + ox, halfH + oy, halfW, halfH);
    } else {
      ctx.fillStyle = `rgba(0, 0, 0, ${Math.max(0, 0.85 * (1 - slideT))})`;
      ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
    }

    const alpha = Math.max(0, 1 - slideT);
    ctx.save();
    ctx.globalAlpha = alpha;
    const titleY = progress < 0.2 ? Math.round(-40 + (progress / 0.2) * 200) : 160;
    this.drawCenteredArcadeText(t.stageIntroTitle(engine.stageNumber), titleY, 'Text3', 1.2);
    if (stage?.caption) {
      if (isPureAscii(stage.caption)) {
        this.drawCenteredBitmapText(stage.caption, 240, 'Text', 1);
      } else {
        this.drawCanvasTextCentered(stage.caption, 256, `bold 26px ${UI_FONT_FAMILY}`, '#fde047');
      }
    }
    const diffName = t.difficulties[engine.difficulty] ?? DIFFICULTIES[engine.difficulty]?.name ?? 'Normal';
    this.drawCenteredArcadeText(t.stageIntroDifficulty(diffName), 320, 'Text2', 1);
    ctx.restore();
  }

  private drawCanvasTextCentered(text: string, y: number, font: string, color: string): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = font;
    ctx.textAlign = 'center';
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      ctx.fillStyle = '#000';
      ctx.fillText(lines[i], SCREEN_WIDTH / 2 + 2, y + i * 32 + 2);
      ctx.fillStyle = color;
      ctx.fillText(lines[i], SCREEN_WIDTH / 2, y + i * 32);
    }
    ctx.restore();
  }

  // ---------- Main Playfield (Exact World Offset (-16, -16) & Z-Order) ----------

  private renderPlayfield(engine: GameEngine): void {
    const ctx = this.ctx;
    const stage = engine.currentStage;

    // 1. Background fill & tiled BG bitmap
    ctx.fillStyle = stage?.bgColor ?? '#000000';
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);

    if (stage?.bgBitmap) {
      const bg = this.assets.getMapImageSync(stage.bgBitmap);
      if (bg && bg.width > 0 && bg.height > 0) {
        if (stage.bgHTile || stage.bgVTile) {
          const maxX = stage.bgHTile ? SCREEN_WIDTH : bg.width;
          const maxY = stage.bgVTile ? SCREEN_HEIGHT : bg.height;
          for (let y = 0; y < maxY; y += bg.height) {
            for (let x = 0; x < maxX; x += bg.width) {
              ctx.drawImage(bg, x, y);
            }
          }
        } else {
          ctx.drawImage(bg, 0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
        }
      }
    }

    // World origin offset: tile (1,1) maps to screen (0,0) -> screenCoord = worldCoord - 16
    const OX = -TILE_SIZE;
    const OY = -TILE_SIZE;

    // 2. Layer 0 (Ice 0..3, Water 4..7) — Back0 SubLayer 0 (Z = -3)
    for (let ty = 1; ty < MAP_ROWS - 1; ty++) {
      const sy = (ty - 1) * TILE_SIZE;
      for (let tx = 1; tx < MAP_COLS - 1; tx++) {
        const t0 = engine.map.get0(tx, ty);
        if (t0 >= 0 && t0 < 64) {
          this.assets.drawSprite(ctx, 'Back', t0, (tx - 1) * TILE_SIZE, sy);
        }
      }
    }

    // 3. Wall Drop Shadows (Shadow.png with shadowAlpha) — Back0 SubLayer 1 (Z = -3, underneath Layer 1 walls!)
    if (engine.options.shadowAlpha > 0) {
      ctx.save();
      ctx.globalAlpha = engine.options.shadowAlpha / 255;
      for (let ty = 1; ty < MAP_ROWS - 1; ty++) {
        const sy = (ty - 1) * TILE_SIZE;
        for (let tx = 1; tx < MAP_COLS - 1; tx++) {
          const sh = engine.map.shadow[ty * MAP_COLS + tx];
          if (sh >= 0 && sh < 256) {
            this.assets.drawSprite(ctx, 'Shadow', sh, (tx - 1) * TILE_SIZE, sy);
          }
        }
      }
      ctx.restore();
    }

    // 4. Orange & Yellow Flames (below tanks: team >= 0)
    for (const fire of engine.fires) {
      if (fire.dead || fire.team < 0) continue;
      const row = fire.team === 0 ? 1 : 2; // 0=Red, 1=Orange, 2=Yellow
      const frame = Math.floor(fire.animPhase / 75) & 7;
      this.assets.drawSprite(ctx, '_B_Fire', row * 8 + frame, fire.tileX * TILE_SIZE + OX, fire.tileY * TILE_SIZE + OY);
    }

    // 5. Mines (with stealth alpha & LV3 ring anim; enemy mines with alpha <= 0 are completely invisible)
    for (const mine of engine.mines) {
      if (mine.dead || mine.alpha <= 0) continue;
      let frame: number;
      if (mine.armMs > 0) {
        const step = Math.min(2, Math.floor((300 - mine.armMs) / 100));
        frame = mine.level * 4 + step;
      } else if (mine.level >= 3) {
        frame = 16 + (Math.floor(mine.animPhase / 120) & 3);
      } else {
        frame = mine.level * 4 + 3;
      }
      ctx.save();
      ctx.globalAlpha = mine.alpha;
      this.assets.drawSprite(ctx, 'B_Mine', frame, mine.x + OX, mine.y + OY);
      ctx.restore();
    }

    // 6. Flag (absent on flagless mod arenas)
    if (!engine.flag.removed) {
      const row = !engine.flag.alive ? 1 : (engine.flag.invulnMs > 0 || engine.flag.guardTimerMs > 0) ? 2 : 0;
      const frame = Math.floor(engine.flag.animPhase / 100) & 7;
      this.assets.drawSprite(ctx, 'Flag', row * 8 + frame, engine.flag.x + OX, engine.flag.y + OY);
    }

    // 7. Layer 1 Solid Walls (Brick, Concrete, Iron, Crystal: tiles >= 24) — Back1 (Z = +8, drawn OVER shadows!)
    for (let ty = 1; ty < MAP_ROWS - 1; ty++) {
      const sy = (ty - 1) * TILE_SIZE;
      for (let tx = 1; tx < MAP_COLS - 1; tx++) {
        const t1 = engine.map.get1(tx, ty);
        if (t1 >= 24 && t1 < 64) {
          this.assets.drawSprite(ctx, 'Back', t1, (tx - 1) * TILE_SIZE, sy);
        }
      }
    }

    // 8. Tanks & Tank overlays (Tank_Out, Tank, Tank_L, Tank_T)
    for (const tank of engine.tanks) {
      if (tank.dead) continue;
      this.renderTank(engine, tank, OX, OY, engine.tickCount, engine.holdEnemyMs, engine.holdPlayerMs);
    }

    // 9. Bullets (8-frame sheets are arranged as 2 anim frames per dir: [Up0,Up1,Right0,Right1,Down0,Down1,Left0,Left1])
    for (const b of engine.bullets) {
      if (b.dead) continue;
      const spec = WEAPONS[b.weapon];
      const sheet = this.assets.sheets.get(spec.spriteName);
      const count = sheet?.meta.count ?? 4;
      let sheetName: string = spec.spriteName;
      let frame = getBulletSpriteFrame(b.dir, b.animFrame, count);
      if (engine.hooks.has('resolveBulletSprite')) {
        const spriteCtx = engine.hooks.emit('resolveBulletSprite', { engine, bullet: b, sheet: sheetName, index: frame });
        sheetName = spriteCtx.sheet;
        frame = spriteCtx.index;
      }
      this.assets.drawSprite(ctx, sheetName, frame, b.x + OX, b.y + OY);
    }

    // 10. Layer 1 Grass & Burned Grass (8..15 drawn OVER tanks & bullets!)
    for (let ty = 1; ty < MAP_ROWS - 1; ty++) {
      const sy = (ty - 1) * TILE_SIZE;
      for (let tx = 1; tx < MAP_COLS - 1; tx++) {
        const t1 = engine.map.get1(tx, ty);
        if (isGrass(t1) || isBurnedGrass(t1)) {
          this.assets.drawSprite(ctx, 'Back', t1, (tx - 1) * TILE_SIZE, sy);
        }
      }
    }

    // 11. Red Flames (Z=9, over grass)
    for (const fire of engine.fires) {
      if (fire.dead || fire.team >= 0) continue;
      const frame = Math.floor(fire.animPhase / 75) & 7;
      this.assets.drawSprite(ctx, '_B_Fire', frame, fire.tileX * TILE_SIZE + OX, fire.tileY * TILE_SIZE + OY);
    }

    // 12. Raycasted Explosions (_B_Explose: 8 vertical 48x48 frames, each 3x3 = 9 shapes -> index = frame * 9 + shape)
    // Exact 0x496fa2: per-tile expanding wavefront frame via getExplosionTileFrame
    for (const exp of engine.explosions) {
      if (exp.dead) continue;
      for (let tyOff = 0; tyOff < 8; tyOff++) {
        for (let txOff = 0; txOff < 8; txOff++) {
          const shape = exp.shapes[tyOff * 8 + txOff];
          if (shape < 0) continue;
          const frame = getExplosionTileFrame(exp, txOff, tyOff);
          if (frame < 0 || frame >= 8) continue;
          const idx = getExplosionSpriteIndex(frame, shape);
          const sx = (exp.originTileX + txOff) * TILE_SIZE + OX;
          const sy = (exp.originTileY + tyOff) * TILE_SIZE + OY;
          this.assets.drawSprite(ctx, '_B_Explose', idx, sx, sy);
        }
      }
    }

    // 13. Impact FX (_B_16, _B_32A, _B_32B, _B_48)
    for (const fx of engine.fxSprites) {
      if (fx.dead) continue;
      const frame = Math.min(fx.frames - 1, Math.floor((fx.ageMs / fx.durationMs) * fx.frames));
      this.assets.drawSprite(ctx, fx.spriteName, frame, fx.x + OX, fx.y + OY);
    }

    // 14. Flying Tanks (airborne spinning tanks launched by LV2+ mines!)
    for (const ft of engine.flyingTanks) {
      if (ft.dead) continue;
      const sx = ft.x + OX;
      const sy = ft.y + OY;
      // Ground shadow
      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.beginPath();
      ctx.ellipse(sx + 16, sy + 20, 14, 9, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      const scale = 1 + Math.max(0, ft.z) / 90;
      if (ft.wasDead) {
        // Exact 0x49a67a: destroyed tank launched by mine renders as spinning burning wreck (_B_32B)
        const wreckFrame = 1 + (Math.floor(engine.tickCount / 2) % 5);
        ctx.save();
        ctx.translate(sx + 16, sy + 16 - ft.z * 0.65);
        ctx.rotate((ft.angleDeg * Math.PI) / 180);
        ctx.scale(scale, scale);
        this.assets.drawSprite(ctx, '_B_32B', wreckFrame, -16, -16, 32, 32);
        ctx.restore();
      } else {
        const sheet = this.assets.sheets.get('Tank');
        if (sheet) {
          const idx = ft.tank.dir * 28 + ft.tank.spriteCol;
          const col = idx % 28;
          const row = Math.floor(idx / 28);
          ctx.save();
          ctx.translate(sx + 16, sy + 16 - ft.z * 0.65);
          ctx.rotate((ft.angleDeg * Math.PI) / 180);
          ctx.scale(scale, scale);
          ctx.drawImage(sheet.img, col * 32, row * 32, 32, 32, -16, -16, 32, 32);
          ctx.restore();
        }
      }
    }

    // 15. Cookies
    for (const c of engine.cookies) {
      if (c.dead || c.hideSprite) continue;
      ctx.save();
      ctx.globalAlpha = c.alpha;
      this.assets.drawSprite(ctx, 'Cookie', c.cookieType, c.x + OX, c.y + OY);
      ctx.restore();
    }

    // 16. Floating Score / Combo / Cookie Text (localized by active UI language, clamped inside viewport)
    for (const ft of engine.floatingTexts) {
      if (ft.dead) continue;
      const localizedText = formatFloatingText(ft, this.lang);
      const textW = this.measureArcadeTextWidth(localizedText, ft.font, 1);
      const drawX = Math.max(6, Math.min(SCREEN_WIDTH - textW - 6, ft.x + OX));
      const drawY = Math.max(4, ft.y + OY);
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - ft.ageMs / ft.durationMs);
      this.drawArcadeText(localizedText, drawX, drawY, ft.font, 1, 'left');
      ctx.restore();
    }
  }

  private renderTank(
    engine: GameEngine,
    tank: TankEntity,
    ox: number,
    oy: number,
    tickCount: number,
    holdEnemyMs: number,
    holdPlayerMs: number
  ): void {
    const sx = tank.x + ox;
    const sy = tank.y + oy;

    // Spawning shimmer (Tank_Out: 6 frames)
    if (tank.spawnAnimMs > 0) {
      const frame = Math.floor(tickCount / 3) % 6;
      this.assets.drawSprite(this.ctx, 'Tank Out', frame, sx, sy);
      return;
    }

    // Base tank sprite from Tank.png (28 cols x 8 rows)
    // Exact 0x492d98 / 0x492e9e: Player hull upgrades from col 0->1 (P1) or 2->3 (P2) when speedLvl + powerLvl >= 3
    // Exact 0x492116..0x49218b: Rows 4..7 flash ONLY while hitFlashMs > 0 (never constantly!)
    // Exact 0x4921b0..0x492212: Low invulnerability (0 < invulnMs < 3000) blinks the tank body
    const col = getTankSpriteCol(tank);
    const row = getTankSpriteRow(tank, tickCount);
    let sheetName = 'Tank';
    let spriteIdx = row * 28 + col;
    let alpha = 1;
    if (engine.hooks.has('resolveTankSprite')) {
      const spriteCtx = engine.hooks.emit('resolveTankSprite', { engine, tank, row, sheet: sheetName, index: spriteIdx, alpha });
      sheetName = spriteCtx.sheet;
      spriteIdx = spriteCtx.index;
      alpha = spriteCtx.alpha;
    }
    if (alpha <= 0) return;
    const lowInvulnBlink = tank.invulnMs > 0 && tank.invulnMs < 3000 && (tickCount & 2) === 0;
    if (lowInvulnBlink || alpha < 1) {
      this.ctx.save();
      this.ctx.globalAlpha = (lowInvulnBlink ? 0.45 : 1) * alpha;
      this.assets.drawSprite(this.ctx, sheetName, spriteIdx, sx, sy);
      this.ctx.restore();
    } else {
      this.assets.drawSprite(this.ctx, sheetName, spriteIdx, sx, sy);
    }

    // Auxiliary overlay (Tank_L: 4x4)
    if (tank.auxItem !== AuxItem.None) {
      let auxIdx = -1;
      if (tank.auxItem === AuxItem.AmphiTank) {
        auxIdx = 0 + (Math.floor(tickCount / 6) & 3);
      } else if (tank.auxItem === AuxItem.AntiSkid) {
        auxIdx = 4 + tank.dir;
      } else if (tank.auxItem === AuxItem.ShieldOfMoon) {
        auxIdx = 8 + tank.dir;
      } else if (tank.auxItem === AuxItem.MemoryOfSea) {
        auxIdx = 12 + (Math.floor(tickCount / 5) & 3);
      }
      if (auxIdx >= 0) {
        this.assets.drawSprite(this.ctx, 'Tank_L', auxIdx, sx, sy);
      }
    }

    // Exact Tank_T overlay (0x49495a / 0x494c4a): Spider Web (Row 1 >5s, Row 2 1s..5s) OR Invuln Shield (Row 0 >=3s)
    const overlay = getTankOverlaySprite(tank, holdEnemyMs, holdPlayerMs, tickCount);
    if (overlay) {
      this.assets.drawSprite(this.ctx, 'Tank_T', overlay.index, sx - 8, sy - 8);
    }
  }

  // ---------- Exact Tank.exe Classic HUD (ScreenHelp.jpg & 0x4980ee..0x4994b8) ----------

  private renderHud(engine: GameEngine): void {
    const t = this.tr();

    // 1. Top-center: 'Enemy %02d' / '敌军 %02d'
    const enemyStr = t.hudEnemy(engine.enemiesRemainingToSpawn);
    if (this.lang === 'en') {
      this.drawBitmapText(enemyStr, HUD_LAYOUT.enemyX, HUD_LAYOUT.enemyY, 'Text2', 1);
    } else {
      this.drawCenteredArcadeText(enemyStr, HUD_LAYOUT.enemyY, 'Text2', 1);
    }

    // 2. Player 1 HUD (left: baseX = 12) & Player 2 HUD (right: baseX = 506)
    this.renderPlayerHud(engine, engine.players[0], HUD_LAYOUT.p1BaseX);
    this.renderPlayerHud(engine, engine.players[1], HUD_LAYOUT.p2BaseX);

    // 3. Bottom-center Credit prompt when any player is out of lives or not joined
    const needCredit = engine.players.some((p) => !p.joined || p.lives <= 0);
    if (needCredit && engine.creditsLeft > 0) {
      const creditStr = t.hudCredit(engine.creditsLeft);
      if (this.lang === 'en') {
        this.drawBitmapText(creditStr, HUD_LAYOUT.creditX, HUD_LAYOUT.creditY, 'Text2', 1);
      } else {
        this.drawCenteredArcadeText(creditStr, HUD_LAYOUT.creditY, 'Text2', 1);
      }
    }

    // 4. Global freeze status banners
    if (engine.holdEnemyMs > 0) {
      this.drawCenteredArcadeText(t.hudHoldEnemy((engine.holdEnemyMs / 1000).toFixed(1)), 32, 'Text2', 1);
    } else if (engine.holdPlayerMs > 0) {
      this.drawCenteredArcadeText(t.hudHoldPlayer((engine.holdPlayerMs / 1000).toFixed(1)), 32, 'Text2', 1);
    }
  }

  private renderPlayerHud(engine: GameEngine, p: PlayerProfile, baseX: number): void {
    const ctx = this.ctx;
    const t = this.tr();
    const isDimmed = !p.joined || p.lives <= 0;

    ctx.save();
    ctx.globalAlpha = isDimmed ? 0.38 : 0.92;

    // Top Row 1 (y = 10): Score 'Sc  000000' / '分数 000000'
    if (this.lang === 'en') {
      this.drawBitmapText(formatScoreHud(p.score), baseX, HUD_LAYOUT.scoreY, 'Text', 1);
    } else {
      const digits = String(Math.max(0, Math.floor(p.score))).padStart(6, '0');
      this.drawArcadeText(t.hudScoreLabel, baseX, HUD_LAYOUT.scoreY + 2, 'Text', 0.92, 'left');
      this.drawBitmapText(digits, baseX + 42, HUD_LAYOUT.scoreY, 'Text', 1);
    }

    // Top Row 2 (y = 38): Tank life icons (Text 8..9) or CONTINUE / JOIN prompt
    if (!p.joined) {
      this.drawArcadeText(t.hudPressFire, baseX, HUD_LAYOUT.livesY + 4, 'Text2', 1, 'left');
    } else if (p.lives <= 0) {
      this.drawArcadeText(
        engine.creditsLeft > 0 ? t.hudContinuePrompt : t.hudGameOver,
        baseX,
        HUD_LAYOUT.livesY + 4,
        'Text2',
        1,
        'left'
      );
    } else {
      const reserveLives = Math.max(0, p.lives - 1);
      if (reserveLives <= 5) {
        for (let i = 0; i < reserveLives; i++) {
          this.drawTextIcon(8, baseX + i * 24, HUD_LAYOUT.livesY);
        }
      } else {
        this.drawTextIcon(8, baseX, HUD_LAYOUT.livesY);
        this.drawBitmapText(`x${reserveLives}`, baseX + 26, HUD_LAYOUT.livesY, 'Text', 1);
      }
    }

    // Active combo/hit badge at y = 66
    if (p.joined && p.lives > 0 && p.combos >= 2) {
      this.drawArcadeText(t.hudCombos(p.combos), baseX, HUD_LAYOUT.comboY, 'Text2', 1, 'left');
    }

    // Bottom Row 1 (y = 418): Heart + Armor bars (baseX) & Special Weapon icon + Ammo (baseX + 72)
    this.drawTextIcon(10, baseX, HUD_LAYOUT.armorY); // Heart (10..11)
    const bars = getArmorBarGlyphs(p.joined && p.lives > 0 ? p.armor : 0);
    for (let i = 0; i < bars.length; i++) {
      this.assets.drawSprite(ctx, 'Text', bars[i], baseX + 24 + i * 12, HUD_LAYOUT.armorY);
    }

    if (p.specialWeapon >= WeaponType.Rapid && p.specialWeapon <= WeaponType.Mine) {
      const wIcon = 128 + (p.specialWeapon - 1) * 2;
      const wx = baseX + HUD_LAYOUT.weaponOffsetX;
      this.drawTextIcon(wIcon, wx, HUD_LAYOUT.weaponY);
      this.drawBitmapText(String(p.specialAmmo), wx + 24, HUD_LAYOUT.weaponY, 'Text', 1);
    }

    // Bottom Row 2 (y = 446): Speed gauge (baseX), Power gauge (baseX + 48), Aux icon (baseX + 96)
    const spdLvl = Math.max(0, Math.min(3, p.speedLvl));
    this.drawTextIcon(12, baseX, HUD_LAYOUT.speedY); // >>> icon
    this.drawTextIcon(spdLvl * 2, baseX + 24, HUD_LAYOUT.speedY); // gauge 0/1/2/MAX

    const pwrLvl = Math.max(0, Math.min(3, p.powerLvl));
    const px = baseX + HUD_LAYOUT.powerOffsetX;
    this.drawTextIcon(14, px, HUD_LAYOUT.powerY); // bullets icon
    this.drawTextIcon(pwrLvl * 2, px + 24, HUD_LAYOUT.powerY); // gauge 0/1/2/MAX

    if (p.auxItem !== AuxItem.None) {
      const auxIcon = 18 + (p.auxItem - 1) * 2;
      this.drawTextIcon(auxIcon, baseX + HUD_LAYOUT.auxOffsetX, HUD_LAYOUT.auxY);
    }

    ctx.restore();
  }

  private renderPauseBanner(): void {
    const ctx = this.ctx;
    const t = this.tr();
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
    ctx.restore();
    this.drawCenteredArcadeText(t.pauseBannerTitle, 200, 'Text3', 1.2);
    this.drawCenteredArcadeText(t.pauseBannerHint, 265, 'Text2', 1);
  }

  // ---------- Stage Outcome Banner (shared between StageOut and StageScore for seamless transition) ----------

  private drawStageOutcomeHeader(won: boolean, y: number, alpha = 1): void {
    const ctx = this.ctx;
    const t = this.tr();
    const label = won ? t.missionComplete : t.missionFail;
    const fontSize = this.lang === 'zh' ? 32 : 30;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `900 ${fontSize}px ${UI_FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineJoin = 'round';

    const grad = ctx.createLinearGradient(0, y, 0, y + fontSize + 4);
    if (won) {
      grad.addColorStop(0, '#fffbeb');
      grad.addColorStop(0.45, '#fde047');
      grad.addColorStop(1, '#d97706');
    } else {
      grad.addColorStop(0, '#fee2e2');
      grad.addColorStop(0.45, '#fb923c');
      grad.addColorStop(1, '#dc2626');
    }

    // Soft outer glow + dark outline
    ctx.shadowColor = won ? 'rgba(250, 204, 21, 0.45)' : 'rgba(239, 68, 68, 0.5)';
    ctx.shadowBlur = 12;
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(12, 10, 8, 0.92)';
    ctx.strokeText(label, SCREEN_WIDTH / 2, y);

    ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 2;
    ctx.fillStyle = grad;
    ctx.fillText(label, SCREEN_WIDTH / 2, y);
    ctx.restore();
  }

  // ---------- Exact State 6 StageOut Animation (0x4ca03c..0x4ca36c) ----------

  private renderStageOutOverlay(engine: GameEngine): void {
    const so = engine.stageOut;
    if (!so) return;
    const ctx = this.ctx;

    // Phase 2 (3000..3500ms): 4 quadrants of StageWin.png / StageLose.png slide IN to cover playfield (held 3500..4000ms)
    if (so.timerMs >= 3000) {
      const closeT = Math.min(1, (so.timerMs - 3000) / 500);
      const rem = 1 - closeT;
      const halfW = SCREEN_WIDTH / 2;
      const halfH = SCREEN_HEIGHT / 2;
      // slideMode 0 = vertical, 1 = diagonal corners, 2 = horizontal (exact 0x4ca279..0x4ca334)
      const ox = so.slideMode >= 1 ? Math.round(rem * halfW) : 0;
      const oy = so.slideMode <= 1 ? Math.round(rem * halfH) : 0;

      const bgImg = this.assets.getMapImageSync(so.won ? 'stagewin.bmp' : 'stagelose.bmp');
      if (bgImg) {
        const sw = bgImg.width / 2;
        const sh = bgImg.height / 2;
        ctx.drawImage(bgImg, 0, 0, sw, sh, -ox, -oy, halfW, halfH);
        ctx.drawImage(bgImg, sw, 0, sw, sh, halfW + ox, -oy, halfW, halfH);
        ctx.drawImage(bgImg, 0, sh, sw, sh, -ox, halfH + oy, halfW, halfH);
        ctx.drawImage(bgImg, sw, sh, sw, sh, halfW + ox, halfH + oy, halfW, halfH);
      } else {
        ctx.save();
        ctx.fillStyle = `rgba(0, 0, 0, ${0.85 * closeT})`;
        ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
        ctx.restore();
      }
    }

    // Phase 1+ (0..500ms): 'Mission Complete' / 'Mission Fail' rises from center (y=215) to resting header (y=36)
    const riseT = Math.min(1, so.timerMs / 500);
    const easedRise = 1 - Math.pow(1 - riseT, 3);
    const textY = Math.round(215 - (215 - 36) * easedRise);
    const textAlpha = (64 + (255 - 64) * riseT) / 255;
    this.drawStageOutcomeHeader(so.won, textY, textAlpha);
  }

  // ---------- Modernized Stage Score Tally Screen (Preserving Original Gold-Bevel Card & Motifs) ----------

  private renderStageScore(engine: GameEngine): void {
    const ctx = this.ctx;
    const t = this.tr();
    const ss = engine.stageScore;
    if (!ss) return;

    // 1. Seamless full-screen StageWin / StageLose backdrop with subtle dark vignette for legibility
    const bgImg = this.assets.getMapImageSync(ss.won ? 'stagewin.bmp' : 'stagelose.bmp');
    if (bgImg) {
      ctx.drawImage(bgImg, 0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
    } else {
      ctx.fillStyle = '#090b10';
      ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
    }
    ctx.save();
    const vignette = ctx.createRadialGradient(
      SCREEN_WIDTH / 2,
      SCREEN_HEIGHT / 2,
      100,
      SCREEN_WIDTH / 2,
      SCREEN_HEIGHT / 2,
      420
    );
    vignette.addColorStop(0, 'rgba(6, 8, 14, 0.22)');
    vignette.addColorStop(1, 'rgba(4, 6, 10, 0.62)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
    ctx.restore();

    // 2. Stage & Difficulty subtle top eyebrow pill + Mission Complete / Fail header (resting at y=36)
    const diffName = t.difficulties[engine.difficulty] ?? DIFFICULTIES[engine.difficulty]?.name ?? 'Normal';
    const metaLabel = `${t.slotStage(engine.stageNumber)} · ${diffName}`;
    ctx.save();
    ctx.font = `600 11px ${UI_FONT_FAMILY}`;
    const pillW = Math.ceil(ctx.measureText(metaLabel).width) + 22;
    const pillX = Math.floor((SCREEN_WIDTH - pillW) / 2);
    this.drawRoundedRect(pillX, 11, pillW, 19, 9.5);
    ctx.fillStyle = 'rgba(12, 16, 24, 0.72)';
    ctx.fill();
    ctx.strokeStyle = ss.won ? 'rgba(250, 204, 21, 0.45)' : 'rgba(248, 113, 113, 0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(metaLabel, SCREEN_WIDTH / 2, 20.5);
    ctx.restore();

    this.drawStageOutcomeHeader(ss.won, 36, 1);

    // 3. Draw modernized gold-framed StageScore card(s) preserving StageScore.png art language
    const activePlayers = ss.players.filter((p) => p.joined);
    const isTwoPlayer = activePlayers.length > 1;
    const cardW = isTwoPlayer ? 286 : 344;
    const cardH = 360;
    const cardY = 82;

    for (let i = 0; i < activePlayers.length; i++) {
      const ps = activePlayers[i];
      const cardX = isTwoPlayer
        ? i === 0
          ? 24
          : 330
        : Math.floor((SCREEN_WIDTH - cardW) / 2);
      this.drawStageScoreCard(ps, cardX, cardY, cardW, cardH, ss.timerMs, ss.bonusAwarded, ss.won);
    }

    // 4. Pulsing continue prompt once skip window opens (1800ms)
    if (ss.timerMs >= 1800) {
      const pulse = 0.55 + 0.45 * Math.sin(((ss.timerMs - 1800) / 380) * Math.PI);
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.font = `700 12px ${UI_FONT_FAMILY}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
      ctx.shadowBlur = 4;
      ctx.fillStyle = '#fde68a';
      ctx.fillText(t.stageScoreContinueHint, SCREEN_WIDTH / 2, 461);
      ctx.restore();
    }
  }

  private drawStageScoreCard(
    ps: StageScoreSummary['players'][number],
    x: number,
    y: number,
    w: number,
    h: number,
    timerMs: number,
    bonusAwarded: boolean,
    won: boolean
  ): void {
    const ctx = this.ctx;
    const t = this.tr();
    const radius = 14;
    const padX = 16;

    // Subtle card entrance fade/lift during first 240ms
    const enterT = Math.min(1, timerMs / 240);
    const easedEnter = 1 - Math.pow(1 - enterT, 3);
    const cy = Math.round(y + (1 - easedEnter) * 10);

    ctx.save();
    ctx.globalAlpha = 0.25 + 0.75 * easedEnter;

    // --- Card Drop Shadow & Smoked-Glass Interior ---
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    this.drawRoundedRect(x, cy, w, h, radius);
    const bodyGrad = ctx.createLinearGradient(x, cy, x, cy + h);
    bodyGrad.addColorStop(0, 'rgba(20, 24, 34, 0.88)');
    bodyGrad.addColorStop(0.5, 'rgba(15, 19, 28, 0.84)');
    bodyGrad.addColorStop(1, 'rgba(12, 15, 22, 0.90)');
    ctx.fillStyle = bodyGrad;
    ctx.fill();
    ctx.restore();

    // Clip inner highlights to card shape
    ctx.save();
    this.drawRoundedRect(x, cy, w, h, radius);
    ctx.clip();

    // Subtle top header sheen
    const headerGrad = ctx.createLinearGradient(x, cy, x, cy + 42);
    headerGrad.addColorStop(0, 'rgba(255, 236, 179, 0.11)');
    headerGrad.addColorStop(1, 'rgba(255, 236, 179, 0.02)');
    ctx.fillStyle = headerGrad;
    ctx.fillRect(x, cy, w, 42);

    // --- Header Band: Signature Lavender "战斗成绩" / "BATTLE RESULTS" + Player Badge ---
    const titleFont = `800 ${this.lang === 'zh' ? 18 : 15}px ${UI_FONT_FAMILY}`;
    ctx.save();
    ctx.font = titleFont;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const titleGrad = ctx.createLinearGradient(0, cy + 10, 0, cy + 32);
    titleGrad.addColorStop(0, '#fae8ff');
    titleGrad.addColorStop(0.55, '#d8b4fe');
    titleGrad.addColorStop(1, '#a855f7');
    ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
    ctx.shadowBlur = 3;
    ctx.shadowOffsetX = 1;
    ctx.shadowOffsetY = 1.5;
    ctx.fillStyle = titleGrad;
    ctx.fillText(t.stageScoreCardTitle, x + padX, cy + 22);
    ctx.restore();

    // Player badge pill on right of header
    const badgeFont = `700 12px ${UI_FONT_FAMILY}`;
    const maxBadgeW = w - padX * 2 - (this.lang === 'zh' ? 92 : 142);
    const rawPlayerLabel = `P${ps.playerNum} · ${ps.name || `Player ${ps.playerNum}`}`;
    const playerLabel = this.truncateCanvasText(rawPlayerLabel, Math.max(64, maxBadgeW - 16), badgeFont);
    ctx.save();
    ctx.font = badgeFont;
    const badgeTextW = Math.ceil(ctx.measureText(playerLabel).width);
    const badgeW = badgeTextW + 16;
    const badgeX = x + w - padX - badgeW;
    const badgeY = cy + 11;
    this.drawRoundedRect(badgeX, badgeY, badgeW, 22, 11);
    const isP1 = ps.playerNum === 1;
    ctx.fillStyle = isP1 ? 'rgba(234, 179, 8, 0.18)' : 'rgba(56, 189, 248, 0.18)';
    ctx.fill();
    ctx.strokeStyle = isP1 ? 'rgba(250, 204, 21, 0.55)' : 'rgba(125, 211, 252, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = isP1 ? '#fef08a' : '#bae6fd';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(playerLabel, badgeX + badgeW / 2, badgeY + 11.5);
    ctx.restore();

    // --- Metallic Gold Horizontal Divider below Header (preserving StageScore.png) ---
    const divY = cy + 42;
    const goldDivGrad = ctx.createLinearGradient(x, divY, x + w, divY);
    goldDivGrad.addColorStop(0, '#925e12');
    goldDivGrad.addColorStop(0.25, '#f5d061');
    goldDivGrad.addColorStop(0.5, '#fff3b0');
    goldDivGrad.addColorStop(0.75, '#f5d061');
    goldDivGrad.addColorStop(1, '#925e12');
    ctx.fillStyle = goldDivGrad;
    ctx.fillRect(x + 2, divY, w - 4, 2.5);

    // --- Stats Row: Max Hits & Max Combos Pills ---
    const statsY = cy + 51;
    const statsGap = 10;
    const statW = Math.floor((w - padX * 2 - statsGap) / 2);
    const statH = 26;
    const stats: readonly [string, number][] = [
      [t.stageScoreMaxHits, ps.maxHits],
      [t.stageScoreMaxCombos, ps.maxCombos],
    ];
    for (let s = 0; s < 2; s++) {
      const sx = x + padX + s * (statW + statsGap);
      this.drawRoundedRect(sx, statsY, statW, statH, 6);
      ctx.fillStyle = 'rgba(7, 10, 16, 0.55)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = `600 11px ${UI_FONT_FAMILY}`;
      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(stats[s][0], sx + 9, statsY + statH / 2 + 0.5);

      ctx.font = `800 13px "Cascadia Mono", Consolas, ${UI_FONT_FAMILY}`;
      ctx.fillStyle = stats[s][1] > 0 ? '#67e8f9' : '#64748b';
      ctx.textAlign = 'right';
      ctx.fillText(String(stats[s][1]), sx + statW - 9, statsY + statH / 2 + 0.5);
    }

    // --- 4x2 Enemy Kill Tally Table (Crisp Tank.png Sprites + Smooth Tally Count-Up) ---
    const countT = Math.min(1, Math.max(0, (timerMs - 120) / 850));
    const easedCount = 1 - Math.pow(1 - countT, 3);
    const tableTop = cy + 85;
    const rowH = 44;
    const innerW = w - padX * 2;
    const col1IconX = x + padX + 6;
    const col1NumX = col1IconX + 34;
    const col2IconX = x + padX + Math.round(innerW * 0.34);
    const col2NumX = col2IconX + 34;
    const multCenterX = x + padX + Math.round(innerW * 0.72);
    const scoreRightX = x + w - padX - 8;

    let displayedTotal = 0;
    for (let r = 0; r < 4; r++) {
      const ry = tableTop + r * rowH;

      // Alternating row zebra fill
      if (r % 2 === 0) {
        this.drawRoundedRect(x + padX, ry + 2, innerW, rowH - 4, 7);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
        ctx.fill();
      }

      const rawC1 = ps.groupKills[r * 2];
      const rawC2 = ps.groupKills[r * 2 + 1];
      const c1 = countT >= 1 ? rawC1 : Math.round(rawC1 * easedCount);
      const c2 = countT >= 1 ? rawC2 : Math.round(rawC2 * easedCount);
      const rs = countT >= 1 ? ps.rowScores[r] : (c1 + c2) * (r + 1);
      displayedTotal += rs;

      // Draw crisp 28x28 enemy tank icons from Tank.png row 0
      const [tankColA, tankColB] = STAGE_SCORE_TANK_COLS[r];
      const iconY = ry + Math.floor((rowH - 28) / 2);

      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
      ctx.shadowBlur = 3;
      ctx.shadowOffsetX = 1;
      ctx.shadowOffsetY = 2;
      this.assets.drawSprite(ctx, 'Tank', tankColA, col1IconX, iconY, 28, 28);
      this.assets.drawSprite(ctx, 'Tank', tankColB, col2IconX, iconY, 28, 28);
      ctx.restore();

      const midY = ry + rowH / 2 + 0.5;
      ctx.font = `700 14px "Cascadia Mono", Consolas, ${UI_FONT_FAMILY}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';

      ctx.fillStyle = c1 > 0 ? '#f1f5f9' : '#475569';
      ctx.fillText(`×${c1}`, col1NumX, midY);

      ctx.fillStyle = c2 > 0 ? '#f1f5f9' : '#475569';
      ctx.fillText(`×${c2}`, col2NumX, midY);

      // Multiplier pill badge (×1..×4)
      const multW = 28;
      const multH = 19;
      this.drawRoundedRect(multCenterX - multW / 2, midY - multH / 2, multW, multH, 5);
      ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.42)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.font = `700 11px "Cascadia Mono", Consolas, ${UI_FONT_FAMILY}`;
      ctx.fillStyle = '#fcd34d';
      ctx.textAlign = 'center';
      ctx.fillText(`×${r + 1}`, multCenterX, midY + 0.5);

      // Row score right-aligned
      ctx.font = `800 15px "Cascadia Mono", Consolas, ${UI_FONT_FAMILY}`;
      ctx.textAlign = 'right';
      ctx.fillStyle = rs > 0 ? '#fde047' : '#475569';
      ctx.fillText(`=${rs}`, scoreRightX, midY);
    }

    // --- Signature Orange-Gold-Orange Gradient Bar (directly honoring StageScore.png) ---
    const barY = cy + 268;
    ctx.save();
    this.drawRoundedRect(x + padX, barY, innerW, 4, 2);
    const barGrad = ctx.createLinearGradient(x + padX, barY, x + w - padX, barY);
    barGrad.addColorStop(0, '#c2410c');
    barGrad.addColorStop(0.5, '#fde047');
    barGrad.addColorStop(1, '#c2410c');
    ctx.shadowColor = 'rgba(250, 204, 21, 0.4)';
    ctx.shadowBlur = 6;
    ctx.fillStyle = barGrad;
    ctx.fill();
    ctx.restore();

    // --- Total Row: Signature Jade Light-Green "总计" / "TOTAL" + Large Golden Total ---
    const totalY = cy + 296;
    ctx.save();
    ctx.font = `800 ${this.lang === 'zh' ? 20 : 17}px ${UI_FONT_FAMILY}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const totalLabelGrad = ctx.createLinearGradient(0, totalY - 11, 0, totalY + 11);
    totalLabelGrad.addColorStop(0, '#ecfdf5');
    totalLabelGrad.addColorStop(0.55, '#86efac');
    totalLabelGrad.addColorStop(1, '#22c55e');
    ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
    ctx.shadowBlur = 3;
    ctx.shadowOffsetX = 1;
    ctx.shadowOffsetY = 1.5;
    ctx.fillStyle = totalLabelGrad;
    ctx.fillText(t.stageScoreTotal, x + padX + 4, totalY);
    ctx.restore();

    const finalTotal = countT >= 1 ? ps.totalKillPts : displayedTotal;
    ctx.save();
    ctx.font = `900 22px "Cascadia Mono", Consolas, ${UI_FONT_FAMILY}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(250, 204, 21, 0.35)';
    ctx.shadowBlur = 8;
    ctx.fillStyle = '#fef08a';
    ctx.fillText(String(finalTotal), scoreRightX, totalY);
    ctx.restore();

    // --- Stage Bonus Ribbon (bottom slot, pops in cleanly when awarded at 1600ms) ---
    if (bonusAwarded && ps.stageBonus > 0) {
      const popT = Math.min(1, Math.max(0, (timerMs - 1600) / 240));
      const popScale = 0.88 + 0.12 * (1 - Math.pow(1 - popT, 3));
      const ribbonY = cy + 320;
      const ribbonH = 28;
      const centerX = x + w / 2;
      const centerY = ribbonY + ribbonH / 2;

      ctx.save();
      ctx.globalAlpha *= popT;
      ctx.translate(centerX, centerY);
      ctx.scale(popScale, popScale);
      this.drawRoundedRect(-innerW / 2, -ribbonH / 2, innerW, ribbonH, 7);
      const bonusBg = ctx.createLinearGradient(-innerW / 2, 0, innerW / 2, 0);
      bonusBg.addColorStop(0, 'rgba(217, 119, 6, 0.18)');
      bonusBg.addColorStop(0.5, 'rgba(250, 204, 21, 0.28)');
      bonusBg.addColorStop(1, 'rgba(217, 119, 6, 0.18)');
      ctx.fillStyle = bonusBg;
      ctx.fill();
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.72)';
      ctx.lineWidth = 1.25;
      ctx.stroke();

      ctx.font = `800 13px ${UI_FONT_FAMILY}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
      ctx.shadowBlur = 3;
      ctx.fillStyle = '#fef08a';
      ctx.fillText(`★ ${t.stageScoreBonus(ps.stageBonus)}`, 0, 0.5);
      ctx.restore();
    } else if (!won) {
      // Subtle muted accent bar on defeat so bottom area stays balanced
      ctx.save();
      this.drawRoundedRect(x + padX, cy + 324, innerW, 20, 6);
      ctx.fillStyle = 'rgba(239, 68, 68, 0.08)';
      ctx.fill();
      ctx.restore();
    }

    ctx.restore(); // end clip

    // --- Metallic Gold Beveled Outer Frame (directly preserving StageScore.png border art!) ---
    this.drawRoundedRect(x, cy, w, h, radius);
    ctx.strokeStyle = 'rgba(18, 11, 2, 0.92)';
    ctx.lineWidth = 6;
    ctx.stroke();

    const frameGrad = ctx.createLinearGradient(x, cy, x + w, cy + h);
    frameGrad.addColorStop(0, '#fef08a');
    frameGrad.addColorStop(0.28, '#d49a2a');
    frameGrad.addColorStop(0.55, '#fde047');
    frameGrad.addColorStop(0.82, '#b87d14');
    frameGrad.addColorStop(1, '#f5d061');
    this.drawRoundedRect(x, cy, w, h, radius);
    ctx.strokeStyle = frameGrad;
    ctx.lineWidth = 3.5;
    ctx.stroke();

    // Fine inner highlight rim
    this.drawRoundedRect(x + 2.5, cy + 2.5, w - 5, h - 5, radius - 2);
    ctx.strokeStyle = 'rgba(255, 250, 210, 0.42)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.restore();
  }

  private renderGameOver(engine: GameEngine): void {
    const ctx = this.ctx;
    const t = this.tr();
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
    ctx.restore();

    this.drawCenteredArcadeText(t.gameOverTitle, 165, 'Text3', 1.4);
    this.drawCenteredArcadeText(t.gameOverFinalStage(engine.stageNumber), 245, 'Text', 1);
    if (engine.players[0].joined) {
      this.drawCenteredArcadeText(t.gameOverPlayerScore(1, engine.players[0].score), 290, 'Text2', 1);
    }
    if (engine.players[1].joined) {
      this.drawCenteredArcadeText(t.gameOverPlayerScore(2, engine.players[1].score), 314, 'Text2', 1);
    }
    this.drawCenteredArcadeText(t.gameOverContinueHint, 370, 'Text2', 1);
  }
}
