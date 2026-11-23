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
import { GameEngine, PlayerProfile } from '../engine/gameEngine';
import { TankEntity, getExplosionTileFrame } from '../engine/entities';
import { isGrass, isBurnedGrass } from '../engine/tileMap';
import { AssetLoader } from './assetLoader';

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

  render(engine: GameEngine, fps: number): void {
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;

    switch (engine.state) {
      case 'splash':
        this.renderPlayfield(engine);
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
        this.renderStageIntroOverlay(engine);
        break;
      case 'playing':
        this.renderPlayfield(engine);
        this.renderHud(engine);
        if (engine.paused && !this.hideCanvasPauseBanner) this.renderPauseBanner();
        break;
      case 'stage_out':
        this.renderPlayfield(engine);
        this.renderHud(engine);
        this.renderStageOutOverlay(engine);
        break;
      case 'stage_score':
        this.renderStageScore(engine);
        break;
      case 'game_over':
        this.renderPlayfield(engine);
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

  /** Draw a 2-cell wide icon from Text.png (indices 0..25 or 128..137) */
  private drawTextIcon(startIdx: number, x: number, y: number): void {
    this.assets.drawSprite(this.ctx, 'Text', startIdx, x, y);
    this.assets.drawSprite(this.ctx, 'Text', startIdx + 1, x + 12, y);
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
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);

    const bg = this.assets.getMapImageSync('hiscore.jpg');
    if (bg) {
      ctx.drawImage(bg, 0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
    }

    this.drawCenteredBitmapText('HIGH SCORES', 28, 'Text3', 1);

    const startY = 96;
    if (engine.highScores.length === 0) {
      this.drawCenteredBitmapText('NO RECORDS YET', 210, 'Text');
    } else {
      for (let i = 0; i < engine.highScores.length; i++) {
        const e = engine.highScores[i];
        const rank = String(i + 1).padStart(2, ' ');
        const name = (e.name || 'Player').slice(0, 12).padEnd(12, ' ');
        const score = String(e.score).padStart(8, ' ');
        const stg = `S${String(e.stage).padStart(2, '0')}`;
        const diff = (DIFFICULTIES[e.difficulty]?.name ?? '').slice(0, 6);
        this.drawBitmapText(`${rank}. ${name} ${score}  ${stg} ${diff}`, 96, startY + i * 30, 'Text', 1);
      }
    }

    this.drawCenteredBitmapText('PRESS ENTER OR ESC TO RETURN', 442, 'Text2');
  }

  // ---------- Stage Intro Overlay ----------

  private renderStageIntroOverlay(engine: GameEngine): void {
    const ctx = this.ctx;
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
    this.drawCenteredBitmapText(`STAGE ${String(engine.stageNumber).padStart(2, '0')}`, titleY, 'Text3', 1.2);
    if (stage?.caption) {
      // Caption may include Chinese characters (not in ASCII bitmap font) -> render cleanly with shadow
      const isAscii = /^[\x20-\x7e\n]+$/.test(stage.caption);
      if (isAscii) {
        this.drawCenteredBitmapText(stage.caption, 240, 'Text', 1);
      } else {
        this.drawCanvasTextCentered(stage.caption, 256, 'bold 26px "Microsoft YaHei", sans-serif', '#fde047');
      }
    }
    const diffName = DIFFICULTIES[engine.difficulty]?.name ?? 'Normal';
    this.drawCenteredBitmapText(`DIFFICULTY: ${diffName.toUpperCase()}`, 320, 'Text2', 1);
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

    // 6. Flag
    {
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
      this.renderTank(tank, OX, OY, engine.tickCount, engine.holdEnemyMs, engine.holdPlayerMs);
    }

    // 9. Bullets (8-frame sheets are arranged as 2 anim frames per dir: [Up0,Up1,Right0,Right1,Down0,Down1,Left0,Left1])
    for (const b of engine.bullets) {
      if (b.dead) continue;
      const spec = WEAPONS[b.weapon];
      const sheet = this.assets.sheets.get(spec.spriteName);
      const count = sheet?.meta.count ?? 4;
      const frame = getBulletSpriteFrame(b.dir, b.animFrame, count);
      this.assets.drawSprite(ctx, spec.spriteName, frame, b.x + OX, b.y + OY);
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
      if (c.dead) continue;
      ctx.save();
      ctx.globalAlpha = c.alpha;
      this.assets.drawSprite(ctx, 'Cookie', c.cookieType, c.x + OX, c.y + OY);
      ctx.restore();
    }

    // 16. Floating Score / Combo / Cookie Text
    for (const ft of engine.floatingTexts) {
      if (ft.dead) continue;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - ft.ageMs / ft.durationMs);
      this.drawBitmapText(ft.text, ft.x + OX, ft.y + OY, ft.font, 1);
      ctx.restore();
    }
  }

  private renderTank(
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
    const spriteIdx = row * 28 + col;
    const lowInvulnBlink = tank.invulnMs > 0 && tank.invulnMs < 3000 && (tickCount & 2) === 0;
    if (lowInvulnBlink) {
      this.ctx.save();
      this.ctx.globalAlpha = 0.45;
      this.assets.drawSprite(this.ctx, 'Tank', spriteIdx, sx, sy);
      this.ctx.restore();
    } else {
      this.assets.drawSprite(this.ctx, 'Tank', spriteIdx, sx, sy);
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
    const ctx = this.ctx;

    // 1. Top-center: 'Enemy %02d' (unspawned enemies remaining in pool, x=288, y=10 in Text2)
    const enemyStr = `Enemy ${String(engine.enemiesRemainingToSpawn).padStart(2, '0')}`;
    this.drawBitmapText(enemyStr, HUD_LAYOUT.enemyX, HUD_LAYOUT.enemyY, 'Text2', 1);

    // 2. Player 1 HUD (left: baseX = 12) & Player 2 HUD (right: baseX = 506)
    this.renderPlayerHud(engine, engine.players[0], HUD_LAYOUT.p1BaseX);
    this.renderPlayerHud(engine, engine.players[1], HUD_LAYOUT.p2BaseX);

    // 3. Bottom-center Credit prompt when any player is out of lives or not joined
    const needCredit = engine.players.some((p) => !p.joined || p.lives <= 0);
    if (needCredit && engine.creditsLeft > 0) {
      this.drawBitmapText(
        `Credit ${engine.creditsLeft}`,
        HUD_LAYOUT.creditX,
        HUD_LAYOUT.creditY,
        'Text2',
        1
      );
    }

    // 4. Global freeze status banners
    if (engine.holdEnemyMs > 0) {
      this.drawCenteredBitmapText(`HOLD ENEMY ${(engine.holdEnemyMs / 1000).toFixed(1)}s`, 32, 'Text2');
    } else if (engine.holdPlayerMs > 0) {
      this.drawCenteredBitmapText(`HOLD PLAYER ${(engine.holdPlayerMs / 1000).toFixed(1)}s`, 32, 'Text2');
    }
  }

  private renderPlayerHud(engine: GameEngine, p: PlayerProfile, baseX: number): void {
    const ctx = this.ctx;
    const isDimmed = !p.joined || p.lives <= 0;

    ctx.save();
    ctx.globalAlpha = isDimmed ? 0.38 : 0.92;

    // Top Row 1 (y = 10): Score 'Sc  000000'
    this.drawBitmapText(formatScoreHud(p.score), baseX, HUD_LAYOUT.scoreY, 'Text', 1);

    // Top Row 2 (y = 38): Tank life icons (Text 8..9) or CONTINUE / JOIN prompt
    if (!p.joined) {
      this.drawBitmapText('PRESS FIRE', baseX, HUD_LAYOUT.livesY + 4, 'Text2', 1);
    } else if (p.lives <= 0) {
      this.drawBitmapText(
        engine.creditsLeft > 0 ? 'CONTINUE?' : 'GAME OVER',
        baseX,
        HUD_LAYOUT.livesY + 4,
        'Text2',
        1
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
      this.drawBitmapText(`${p.combos} Combos`, baseX, HUD_LAYOUT.comboY, 'Text2', 1);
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
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
    ctx.restore();
    this.drawCenteredBitmapText('PAUSED', 200, 'Text3', 1.2);
    this.drawCenteredBitmapText('PRESS P TO RESUME', 265, 'Text2');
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

    // Phase 1+ (0..500ms): 'Mission Complete' / 'Mission Fail' in Text3 fades 64->255 & rises from center (y=222) to y=50 (0x4ca12f..0x4ca1c0)
    const riseT = Math.min(1, so.timerMs / 500);
    const textY = Math.round(222 - (222 - 50) * riseT);
    const textAlpha = (64 + (255 - 64) * riseT) / 255;
    ctx.save();
    ctx.globalAlpha = textAlpha;
    this.drawCenteredBitmapText(so.won ? 'Mission Complete' : 'Mission Fail', textY, 'Text3', 1);
    ctx.restore();
  }

  // ---------- Stage Score Tally Screen (Exact StageScore.png 4x2 layout over StageWin/StageLose backdrop) ----------

  private renderStageScore(engine: GameEngine): void {
    const ctx = this.ctx;
    const ss = engine.stageScore;
    if (!ss) return;

    // Seamless full-screen StageWin / StageLose backdrop from the completed StageOut curtain
    const bgImg = this.assets.getMapImageSync(ss.won ? 'stagewin.bmp' : 'stagelose.bmp');
    if (bgImg) {
      ctx.drawImage(bgImg, 0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
    } else {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
    }

    // Header text matching StageOut final resting position (y=50)
    this.drawCenteredBitmapText(ss.won ? 'Mission Complete' : 'Mission Fail', 50, 'Text3', 1);

    // Draw StageScore card for each joined player (exact positions from 0x4c9343)
    const activePlayers = ss.players.filter((p) => p.joined);
    const cardW = 264;
    const cardY = 126;

    for (let i = 0; i < activePlayers.length; i++) {
      const ps = activePlayers[i];
      const cardX =
        activePlayers.length === 1
          ? Math.floor((SCREEN_WIDTH - cardW) / 2)
          : i === 0
            ? 36
            : 340;

      this.assets.drawSprite(ctx, 'StageScore', 0, cardX, cardY);

      // Player header & MaxHits / MaxCombos
      this.drawBitmapText(`P${ps.playerNum} ${ps.name.slice(0, 10)}`, cardX + 24, cardY + 54, 'Text2');
      this.drawBitmapText(`MaxHits ${String(ps.maxHits).padStart(2, ' ')}`, cardX + 24, cardY + 74, 'Text2');
      this.drawBitmapText(`MaxCombos ${String(ps.maxCombos).padStart(2, ' ')}`, cardX + 128, cardY + 74, 'Text2');

      // 4 rows x 2 columns matching StageScore.png tank icons
      for (let r = 0; r < 4; r++) {
        const ry = cardY + 110 + r * 32;
        const c1 = String(ps.groupKills[r * 2]).padStart(2, ' ');
        const c2 = String(ps.groupKills[r * 2 + 1]).padStart(2, ' ');
        const rs = String(ps.rowScores[r]).padStart(3, ' ');
        this.drawBitmapText(`${c1}      ${c2}   x${r + 1}=${rs}`, cardX + 58, ry, 'Text2');
      }

      // Total kill points
      this.drawBitmapText(String(ps.totalKillPts).padStart(3, ' '), cardX + 190, cardY + 252, 'Text');

      // Bonus award
      if (ss.bonusAwarded && ps.stageBonus > 0) {
        this.drawBitmapText(`BONUS +${ps.stageBonus}`, cardX + 76, cardY + 284, 'Text2');
      }
    }
  }

  private renderGameOver(engine: GameEngine): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
    ctx.restore();

    this.drawCenteredBitmapText('GAME OVER', 165, 'Text3', 1.4);
    this.drawCenteredBitmapText(`FINAL STAGE: ${engine.stageNumber}`, 245, 'Text');
    if (engine.players[0].joined) {
      this.drawCenteredBitmapText(`P1 SCORE: ${engine.players[0].score}`, 290, 'Text2');
    }
    if (engine.players[1].joined) {
      this.drawCenteredBitmapText(`P2 SCORE: ${engine.players[1].score}`, 314, 'Text2');
    }
    this.drawCenteredBitmapText('PRESS FIRE TO CONTINUE', 370, 'Text2');
  }
}
