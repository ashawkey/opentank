import { installRoguelikeTooltips } from './tooltip';

const STYLE_EL_ID = 'rl-iron-protocol-styles';
const A = './assets/sprites/rl';

/**
 * Iron Protocol pixel UI skin.
 * - Every screen is laid out on the game's native 640x480 grid and zoomed as a whole
 *   (see `installZoom`), so frames, bitmap fonts and sprites share one pixel scale with the canvas.
 * - Frames are 9-slice PNGs generated from the StageScore.png bevel palette (public/assets/sprites/rl).
 * - Interiors use the native 2x2 checker dither instead of blurred glass gradients.
 */
const CSS_TEXT = `
.mod-overlay-surface.fullscreen:has(> .rl-screen) {
  align-items: center;
  justify-content: center;
  background: #000;
}

.rl-screen {
  --rl-text: #f3e7c0;
  --rl-dim: #b3a57a;
  --rl-gold: #f2bc3e;
  --rl-pale: #fef08a;
  --rl-lav: #e7a3fb;
  --rl-jade: #b7f07c;
  --rl-blue: #7dd3fc;
  --rl-red: #f87171;
  position: relative;
  width: 640px;
  height: 480px;
  flex: none;
  zoom: var(--rl-zoom, 1);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--rl-text);
  font-family: "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "Noto Sans SC", sans-serif;
  font-size: 11px;
  line-height: 1.45;
  -webkit-font-smoothing: none;
  user-select: none;
  background-color: #000;
  background-size: cover;
  background-position: center;
  image-rendering: pixelated;
}

/* Native-style darkening: 50% black checker dither + edge vignette (no blur) */
.rl-screen::before {
  content: "";
  position: absolute;
  inset: 0;
  background:
    url('${A}/dither.png') repeat,
    linear-gradient(180deg, rgba(0, 0, 0, 0.55) 0%, rgba(0, 0, 0, 0.1) 22%, rgba(0, 0, 0, 0.1) 78%, rgba(0, 0, 0, 0.7) 100%);
  pointer-events: none;
  z-index: 0;
}
.rl-screen > * { position: relative; z-index: 1; }

.rl-screen *, .rl-screen *::before, .rl-screen *::after { box-sizing: border-box; }
.rl-screen img, .rl-sprite { image-rendering: pixelated; }

.rl-bg-win { background-image: url('./assets/map/StageWin.png'); }
.rl-bg-lose { background-image: url('./assets/map/StageLose.png'); }
.rl-bg-hiscore { background-image: url('./assets/map/BG_Blue_D.JPG'); }
.rl-bg-shop { background-image: url('./assets/map/BG13.jpg'); }
.rl-bg-act1 { background-image: url('./assets/map/BG_Green_D.JPG'); }
.rl-bg-act2 { background-image: url('./assets/map/BG07.jpg'); }
.rl-bg-act3 { background-image: url('./assets/map/BG12.jpg'); }
.rl-bg-depot { background-image: url('./assets/map/BG09.jpg'); }
.rl-bg-event { background-image: url('./assets/map/SI04.jpg'); }
.rl-bg-title { background-image: url('./assets/map/SI00.jpg'); }

/* ---------- Bitmap fonts (Text.png / Text2.png / Text3.png) ---------- */
.rl-bmp { display: inline-flex; vertical-align: middle; line-height: 0; }
.rl-bmp > i { display: block; flex: none; background-repeat: no-repeat; image-rendering: pixelated; }
.rl-bmp-Text > i { width: 12px; height: 24px; background-image: url('./assets/sprites/Text.png'); }
.rl-bmp-Text2 > i { width: 8px; height: 16px; background-image: url('./assets/sprites/Text2.png'); }
.rl-bmp-Text3 > i { width: 18px; height: 36px; background-image: url('./assets/sprites/Text3.png'); }
.rl-bmp.rl-cant { filter: grayscale(1) brightness(0.6) sepia(1) hue-rotate(-40deg) saturate(3); }

/* ---------- Header ---------- */
.rl-hero {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 6px 12px 2px;
  gap: 1px;
}
.rl-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--rl-dim);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-shadow: 1px 1px 0 #000;
}
.rl-eyebrow .sep { color: #6c5e3b; }
.rl-hero-title-wrap { display: inline-flex; align-items: center; gap: 6px; }
.rl-hero-title {
  margin: 0;
  font-size: 22px;
  font-weight: 900;
  letter-spacing: 0.08em;
  line-height: 1.15;
  background: linear-gradient(180deg, #fffbe0 0%, #fde047 45%, #f2bc3e 55%, #b4781a 100%);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  filter: drop-shadow(2px 2px 0 #000);
}
.rl-hero-title.lav {
  background: linear-gradient(180deg, #fde7ff 0%, #ef99fe 50%, #b06ad0 100%);
  -webkit-background-clip: text;
  background-clip: text;
}
.rl-hero-title.danger {
  background: linear-gradient(180deg, #ffe4e4 0%, #fb923c 50%, #b91c1c 100%);
  -webkit-background-clip: text;
  background-clip: text;
}

/* ---------- Frames (9-slice StageScore bevel) ---------- */
.rl-gold-frame, .rl-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  min-height: 0;
  border: 6px solid transparent;
  border-image: url('${A}/frame_gold.png') 16 / 16px repeat;
  background: url('${A}/dither.png') repeat, #2a2720;
  background-clip: padding-box;
  padding: 8px;
}
.rl-panel.blue { border-image-source: url('${A}/frame_blue.png'); }
.rl-panel.red { border-image-source: url('${A}/frame_red.png'); }
.rl-panel.jade { border-image-source: url('${A}/frame_jade.png'); }
.rl-panel.silver { border-image-source: url('${A}/frame_silver.png'); }

.rl-section-head {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 4px 4px;
  margin-bottom: 4px;
  background: url('${A}/bar.png') left bottom / 100% 6px no-repeat;
  padding-bottom: 9px;
}
.rl-lavender-title, .rl-jade-title, .rl-gold-title {
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-shadow: 1px 1px 0 #000, 2px 2px 0 rgba(0, 0, 0, 0.6);
}
.rl-lavender-title { color: var(--rl-lav); }
.rl-jade-title { color: var(--rl-jade); }
.rl-gold-title { color: var(--rl-pale); }
.rl-head-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 10px;
  font-weight: 800;
  color: var(--rl-pale);
  text-shadow: 1px 1px 0 #000;
}
.rl-orange-bar {
  height: 6px;
  flex-shrink: 0;
  margin: 5px 0;
  background: url('${A}/bar.png') center / 100% 6px no-repeat;
}

/* ---------- Layout ---------- */
.rl-stage-main {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 2px 8px 4px;
  overflow: hidden;
}
.rl-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 2px 4px;
}
.rl-scroll::-webkit-scrollbar, .rl-map-viewport::-webkit-scrollbar { width: 6px; }
.rl-scroll::-webkit-scrollbar-track, .rl-map-viewport::-webkit-scrollbar-track { background: #14120e; }
.rl-scroll::-webkit-scrollbar-thumb, .rl-map-viewport::-webkit-scrollbar-thumb {
  background: #9a7827;
  border: 1px solid #382b0e;
}
.rl-center { display: flex; flex-direction: column; justify-content: center; }

.rl-grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.rl-grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.rl-grid-4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }

/* ---------- Bottom console ---------- */
.rl-console-bar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 34px;
  padding: 0 8px;
  background: url('${A}/dither.png') repeat, #1c1a15;
  border-top: 2px solid #382b0e;
  box-shadow: inset 0 1px 0 #e3b039, inset 0 2px 0 #9a7827;
}
.rl-status-strip {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  font-size: 10px;
  font-weight: 700;
  text-shadow: 1px 1px 0 #000;
}
.rl-stat { display: inline-flex; align-items: center; gap: 3px; flex: none; }
.rl-stat-lbl { color: var(--rl-dim); font-size: 9px; }
.rl-stat-sep { width: 1px; height: 18px; background: #6c5e3b; box-shadow: 1px 0 0 #000; flex: none; }

/* Pips */
.rl-pips { display: inline-flex; gap: 1px; align-items: center; }
.rl-pip { display: block; width: 5px; height: 9px; background-repeat: no-repeat; image-rendering: pixelated; flex: none; }
.rl-pip.hull { background-image: url('${A}/pip_s_hull.png'); }
.rl-pip.shield { background-image: url('${A}/pip_s_shield.png'); }
.rl-pip.red { background-image: url('${A}/pip_s_red.png'); }
.rl-pip.empty { background-image: url('${A}/pip_s_empty.png'); }
.rl-coin { display: inline-block; width: 8px; height: 8px; background: url('${A}/coin.png'); flex: none; }

/* ---------- Pixel sprites ---------- */
.rl-sprite { flex-shrink: 0; }
.rl-sprite-mystery { filter: brightness(0) drop-shadow(1px 1px 0 #6c5e3b); opacity: 0.8; }

/* ---------- Buttons & tabs (3px pixel bevel) ---------- */
.rl-btn, .rl-tab {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 22px;
  padding: 0 9px;
  border: 3px solid transparent;
  border-image: url('${A}/btn.png') 4 fill / 4px repeat;
  background: none;
  color: var(--rl-text);
  font: inherit;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.04em;
  text-shadow: 1px 1px 0 #000;
  cursor: pointer;
  white-space: nowrap;
}
.rl-btn:hover:not(:disabled), .rl-tab:hover, .rl-btn.rl-focus, .rl-tab.rl-focus { border-image-source: url('${A}/btn_hot.png'); color: var(--rl-pale); }
.rl-btn:active:not(:disabled) { transform: translateY(1px); }
.rl-btn:disabled { border-image-source: url('${A}/btn_off.png'); color: #6f6a5c; cursor: not-allowed; }
.rl-btn-gold, .rl-tab.active {
  border-image-source: url('${A}/btn_gold.png');
  color: #2a1a02;
  text-shadow: 1px 1px 0 rgba(255, 250, 210, 0.6);
}
.rl-btn-gold:hover:not(:disabled), .rl-tab.active:hover, .rl-btn-gold.rl-focus, .rl-tab.active.rl-focus { border-image-source: url('${A}/btn_gold.png'); color: #000; filter: brightness(1.12); }
.rl-btn.rl-focus, .rl-tab.rl-focus { outline: 1px solid var(--rl-pale); outline-offset: 1px; }
.rl-tabs { display: flex; gap: 3px; }
.rl-btn.sm { height: 18px; padding: 0 5px; font-size: 10px; }

/* ---------- Cards ---------- */
.rl-card {
  --tone: gold;
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding: 5px 6px;
  border: 5px solid transparent;
  border-image: url('${A}/card_silver.png') 8 / 8px repeat;
  background: url('${A}/dither.png') repeat, #34302a;
  background-clip: padding-box;
  cursor: pointer;
}
.rl-card.t-gold { border-image-source: url('${A}/card_gold.png'); }
.rl-card.t-blue { border-image-source: url('${A}/card_blue.png'); background-color: #22303a; }
.rl-card.t-red { border-image-source: url('${A}/card_red.png'); background-color: #3a2424; }
.rl-card.t-jade { border-image-source: url('${A}/card_jade.png'); background-color: #2a3422; }
.rl-card.t-silver { border-image-source: url('${A}/card_silver.png'); }
.rl-card.t-lav { border-image-source: url('${A}/card_silver.png'); background-color: #34283a; }
.rl-card:hover:not(.disabled):not(.static-card):not(.locked-readable),
.rl-card.rl-focus,
.rl-card.selected {
  border-image-source: url('${A}/card_hot.png');
  background-color: #4a4026;
}
.rl-card:hover:not(.disabled):not(.static-card):not(.locked-readable), .rl-card.rl-focus { transform: translateY(-1px); }
.rl-card.rl-focus { outline: 1px solid var(--rl-pale); outline-offset: 1px; }
.rl-card.disabled { cursor: not-allowed; filter: saturate(0.35) brightness(0.75); }
.rl-card.locked-readable { cursor: not-allowed; filter: saturate(0.2) brightness(0.7); }
.rl-card.static-card { cursor: default; }
.rl-card.showcase-card { padding: 8px 8px 7px; gap: 6px; min-height: 196px; }
.rl-card.compact { padding: 3px 4px; gap: 2px; }

.rl-card-top { display: flex; align-items: center; gap: 6px; min-width: 0; }
.rl-card-head { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
.rl-icon-well {
  width: 38px;
  height: 38px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 4px solid transparent;
  border-image: url('${A}/well_gold.png') 5 / 5px repeat;
  background: #0c0b09;
  background-clip: padding-box;
}
.rl-icon-well.lg { width: 44px; height: 44px; }
.rl-stack-badge {
  position: absolute;
  right: -3px;
  bottom: -4px;
  padding: 0 2px;
  font: 900 9px/11px sans-serif;
  color: #fde047;
  background: #0c0b09;
  border: 1px solid #b38b2d;
}
.rl-icon-well.sm { width: 26px; height: 26px; border-width: 3px; }
.rl-icon-well.w-blue { border-image-source: url('${A}/well_blue.png'); }
.rl-icon-well.w-red { border-image-source: url('${A}/well_red.png'); }
.rl-icon-well.w-jade { border-image-source: url('${A}/well_jade.png'); }
.rl-icon-well.w-silver { border-image-source: url('${A}/well_silver.png'); }

.rl-card-title {
  font-size: 12px;
  font-weight: 900;
  color: var(--rl-text);
  line-height: 1.25;
  text-shadow: 1px 1px 0 #000;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rl-card-title.c-blue { color: var(--rl-blue); }
.rl-card-title.c-gold { color: var(--rl-pale); }
.rl-card-title.c-red { color: #fca5a5; }
.rl-card-title.c-jade { color: var(--rl-jade); }
.rl-card-title.c-lav { color: var(--rl-lav); }
.rl-tag {
  display: inline-block;
  align-self: flex-start;
  padding: 0 4px;
  font-size: 9px;
  font-weight: 800;
  letter-spacing: 0.05em;
  color: #000;
  background: var(--rl-gold);
  box-shadow: 1px 1px 0 #000;
}
.rl-tag.g-silver { background: #cbd5e1; }
.rl-tag.g-blue { background: #7dd3fc; }
.rl-tag.g-gold { background: #fde047; }
.rl-tag.g-red { background: #f87171; }
.rl-tag.g-jade { background: #a3e635; }
.rl-tag.g-lav { background: #e7a3fb; }
.rl-card-desc {
  font-size: 11px;
  line-height: 1.5;
  color: #efe6cc;
  text-shadow: 1px 1px 0 #000;
}
.rl-card-desc b, .rl-card-desc strong { color: var(--rl-pale); }
.rl-card-meta {
  margin-top: auto;
  padding-top: 3px;
  font-size: 10px;
  color: var(--rl-dim);
  border-top: 1px solid #6c5e3b;
  text-shadow: 1px 1px 0 #000;
}
.rl-card-cta {
  margin-top: auto;
  height: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 3px solid transparent;
  border-image: url('${A}/btn.png') 4 fill / 4px repeat;
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 0.08em;
  color: var(--rl-pale);
  text-shadow: 1px 1px 0 #000;
}
.rl-card:hover .rl-card-cta, .rl-card.rl-focus .rl-card-cta { border-image-source: url('${A}/btn_gold.png'); color: #2a1a02; text-shadow: none; }
.rl-price { display: inline-flex; align-items: center; gap: 3px; }
.rl-card.rl-service { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 2px 6px; padding: 2px 5px; }
.rl-card.rl-service .rl-card-top { display: contents; }
.rl-card.rl-service .rl-icon-well { grid-row: span 2; width: 30px; height: 30px; }
.rl-card.rl-service .rl-card-head { grid-column: 2; flex-direction: row; align-items: center; gap: 5px; }
.rl-card.rl-service .rl-card-desc { grid-column: 2; font-size: 10px; line-height: 1.3; }
.rl-card.rl-service .rl-card-meta { grid-column: 3; grid-row: 1 / span 2; margin: 0; padding: 0; border: none; }
.rl-sold { color: #8a8270; font-weight: 900; letter-spacing: 0.1em; }

.rl-empty-slot {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 40px;
  border: 1px dashed #6c5e3b;
  color: #7a7260;
  font-size: 10px;
  font-weight: 700;
}

/* ---------- Tooltip (floating, see tooltip.ts) ---------- */
.rl-screen > .rl-tip {
  position: absolute;
  width: max-content;
  max-width: 180px;
  padding: 3px 5px;
  white-space: pre-line;
  font-size: 10px;
  font-weight: 700;
  line-height: 1.4;
  color: var(--rl-text);
  text-shadow: 1px 1px 0 #000;
  background: #14120e;
  border: 1px solid #e3b039;
  box-shadow: 0 0 0 1px #000, 2px 2px 0 #000;
  z-index: 100;
  pointer-events: none;
}

/* ---------- Sector map ---------- */
.rl-map-split {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 1.3fr 1fr;
  gap: 6px;
}
.rl-map-viewport {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  position: relative;
  background: rgba(0, 0, 0, 0.35);
}
.rl-map-canvas { position: relative; width: 100%; }
.rl-map-lines { position: absolute; left: 0; top: 0; image-rendering: pixelated; pointer-events: none; }
.rl-map-node {
  position: absolute;
  width: 30px;
  height: 30px;
  margin-left: -15px;
  margin-top: -15px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 3px solid transparent;
  border-image: url('${A}/well_silver.png') 5 / 5px repeat;
  background: #0c0b09;
  background-clip: padding-box;
  cursor: default;
  z-index: 2;
}
.rl-map-node.n-silver { border-image-source: url('${A}/well_silver.png'); }
.rl-map-node.n-red { border-image-source: url('${A}/well_red.png'); }
.rl-map-node.n-blue { border-image-source: url('${A}/well_blue.png'); }
.rl-map-node.n-gold { border-image-source: url('${A}/well_gold.png'); }
.rl-map-node.n-jade { border-image-source: url('${A}/well_jade.png'); }
.rl-map-node.n-lav { border-image-source: url('${A}/well_lav.png'); }
.rl-map-node.dim { filter: saturate(0.3) brightness(0.55); }
.rl-map-node.visited { filter: saturate(0.35) brightness(0.7); }
.rl-map-node.visited::after {
  content: "";
  position: absolute;
  right: -5px;
  bottom: -5px;
  width: 9px;
  height: 9px;
  background: url('${A}/pip_check.png') no-repeat;
}
.rl-map-node.current { filter: none; }
.rl-map-node.selectable {
  cursor: pointer;
  animation: rlBlink 0.8s steps(1) infinite;
}
.rl-map-node.selectable::before {
  content: "";
  position: absolute;
  inset: -6px;
  border: 3px solid transparent;
  border-image: url('${A}/well_hot.png') 5 / 5px repeat;
  pointer-events: none;
}
.rl-map-node.selectable:hover, .rl-map-node.selectable.rl-focus { animation: none; transform: translateY(-1px); filter: brightness(1.25); }
.rl-map-node.rl-focus { outline: 2px solid var(--rl-pale); outline-offset: 4px; z-index: 4; }
.rl-scroll.rl-focus { outline: 1px dashed var(--rl-pale); outline-offset: -1px; }
.rl-map-node.boss-node { width: 42px; height: 42px; margin-left: -21px; margin-top: -21px; border-width: 4px; }
.rl-map-floor-lbl {
  position: absolute;
  left: 2px;
  transform: translateY(-50%);
  z-index: 1;
}
.rl-map-floor-lbl.here { filter: brightness(1.4); }
@keyframes rlBlink { 0%, 100% { filter: none; } 50% { filter: brightness(1.45); } }

/* ---------- Dossier ---------- */
.rl-dossier-pane { padding: 2px 4px; }
.rl-dossier-sec-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 2px 0 3px;
  font-size: 11px;
  font-weight: 900;
  color: var(--rl-pale);
  text-shadow: 1px 1px 0 #000;
}
.rl-dossier-stat-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 3px 8px; margin-bottom: 2px; }
.rl-dossier-stat {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  min-height: 18px;
  padding: 0 4px;
  font-size: 10px;
  color: var(--rl-dim);
  background: rgba(0, 0, 0, 0.35);
  border-left: 2px solid #9a7827;
  text-shadow: 1px 1px 0 #000;
}
.rl-dossier-mod-row {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 1px 3px;
  font-size: 11px;
  font-weight: 800;
  color: var(--rl-pale);
  background: rgba(0, 0, 0, 0.35);
  text-shadow: 1px 1px 0 #000;
}
.rl-dossier-mod-row .sub { margin-left: auto; color: var(--rl-dim); font-size: 9px; }
.rl-relic-grid { display: flex; flex-wrap: wrap; gap: 3px; }
.rl-relic-tile { display: inline-flex; align-items: center; gap: 3px; }
.rl-legend { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 6px; }
.rl-legend-item { display: flex; align-items: center; gap: 4px; font-size: 10px; color: var(--rl-text); text-shadow: 1px 1px 0 #000; }
.rl-legend-dot { position: static; margin: 0; width: 20px; height: 20px; border-width: 2px; flex: none; }

/* ---------- Relic list rows (loadout / codex) ---------- */
.rl-row-list { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; }
.rl-row {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  padding: 2px 4px 2px 2px;
  background: rgba(0, 0, 0, 0.38);
  border-left: 2px solid #cbd5e1;
}
.rl-row.r-rare { border-left-color: #38bdf8; }
.rl-row.r-boss { border-left-color: #fde047; }
.rl-row.r-cursed { border-left-color: #f43f5e; }
.rl-row.r-weapon { border-left-color: #f2bc3e; }
.rl-row.r-locked { border-left-color: #4b4536; }
.rl-row-text { display: flex; flex-direction: column; min-width: 0; }
.rl-row-name { font-size: 11px; font-weight: 900; text-shadow: 1px 1px 0 #000; }
.rl-row-desc { font-size: 10px; line-height: 1.35; color: #e2d8b8; text-shadow: 1px 1px 0 #000; }

/* ---------- Run summary tallies ---------- */
.rl-tally-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 1px 4px;
  font-size: 11px;
  color: var(--rl-text);
  text-shadow: 1px 1px 0 #000;
}
.rl-tally-row:nth-child(odd) { background: rgba(0, 0, 0, 0.3); }
.rl-tally-val { font-weight: 900; color: var(--rl-pale); }

/* ---------- Event ---------- */
.rl-event-layout { display: grid; grid-template-columns: 150px 1fr; gap: 8px; flex: 1; min-height: 0; }
.rl-event-art {
  border: 5px solid transparent;
  border-image: url('${A}/card_gold.png') 8 / 8px repeat;
  background-size: cover;
  background-position: center;
  background-clip: padding-box;
  image-rendering: auto;
}
.rl-event-dossier {
  padding: 4px 6px;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--rl-text);
  text-shadow: 1px 1px 0 #000;
  margin-bottom: 6px;
}
.rl-choice-list { display: flex; flex-direction: column; gap: 4px; }
.rl-choice-list .rl-card { flex-direction: row; align-items: center; gap: 6px; }
.rl-choice-key {
  flex: none;
  width: 18px;
  height: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 900;
  color: #2a1a02;
  border: 3px solid transparent;
  border-image: url('${A}/btn_gold.png') 4 fill / 4px repeat;
}
.rl-outcome {
  padding: 6px 8px;
  margin-bottom: 6px;
  font-size: 12px;
  font-weight: 800;
  color: var(--rl-jade);
  text-shadow: 1px 1px 0 #000;
  background: rgba(0, 0, 0, 0.45);
  border-left: 3px solid #a3e635;
}

/* ---------- Co-op: party strip, wait banners, player badges, map votes ---------- */
.rl-party {
  flex-shrink: 0;
  display: flex;
  justify-content: center;
  gap: 8px;
  margin: -2px 0 2px;
}
.rl-party-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 16px;
  padding: 0 6px 0 3px;
  font-size: 10px;
  font-weight: 800;
  color: var(--rl-dim);
  background: rgba(0, 0, 0, 0.55);
  border: 1px solid #6c5e3b;
  text-shadow: 1px 1px 0 #000;
}
.rl-party-pill.p1 { border-color: #9a7827; }
.rl-party-pill.p2 { border-color: #0e7490; }
.rl-party-pill.done { color: var(--rl-jade); border-color: #4d7c0f; }
.rl-party-pill .rl-bmp { zoom: 0.75; }
.rl-pbadge {
  display: inline-block;
  padding: 0 3px;
  font-size: 9px;
  font-style: normal;
  font-weight: 900;
  line-height: 12px;
  color: #000;
  background: #fde047;
  box-shadow: 1px 1px 0 #000;
  vertical-align: middle;
}
.rl-pbadge.p2 { background: #7dd3fc; }
.rl-wait-banner {
  flex-shrink: 0;
  margin-top: 4px;
  padding: 2px 6px;
  font-size: 10.5px;
  font-weight: 800;
  text-align: center;
  color: var(--rl-pale);
  background: rgba(0, 0, 0, 0.55);
  border-top: 1px solid #6c5e3b;
  text-shadow: 1px 1px 0 #000;
  animation: rlBlink 1.2s steps(1) infinite;
}
.rl-wait-banner.warn { color: #fca5a5; animation: none; }
.rl-wait-banner.done { color: var(--rl-jade); animation: none; }
.rl-law-row {
  flex-shrink: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 3px;
  margin-top: 4px;
}
.rl-law-label { font-size: 9.5px; font-weight: 900; color: var(--rl-dim); letter-spacing: 0.05em; margin-right: 2px; }
.rl-law-chip {
  font-size: 9.5px;
  font-weight: 800;
  line-height: 1;
  padding: 2px 5px;
  color: var(--law);
  background: rgba(0, 0, 0, 0.6);
  border: 1px solid var(--law);
  text-shadow: 1px 1px 0 #000;
  cursor: help;
}
.rl-vote {
  position: absolute;
  top: -9px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  gap: 1px;
  z-index: 3;
  pointer-events: none;
}

/* ---------- Chassis picker ---------- */
.rl-chassis-layout { display: grid; grid-template-columns: 1fr 1.05fr; grid-template-rows: minmax(0, 1fr); gap: 6px; flex: 1; min-height: 0; }
.rl-chassis-list { display: flex; flex-direction: column; gap: 3px; min-height: 0; overflow-y: auto; padding-right: 2px; }
.rl-chassis-list::-webkit-scrollbar { width: 6px; }
.rl-chassis-list::-webkit-scrollbar-track { background: #14120e; }
.rl-chassis-list::-webkit-scrollbar-thumb { background: #9a7827; border: 1px solid #382b0e; }
.rl-chassis-list .rl-card { flex-direction: row; align-items: center; gap: 6px; padding: 2px 5px; flex-shrink: 0; }
.rl-brief-hero { display: flex; gap: 8px; align-items: center; }
.rl-brief-tank { width: 72px; height: 72px; }
.rl-kv { display: grid; grid-template-columns: auto 1fr; gap: 2px 8px; align-items: center; font-size: 10.5px; }
.rl-kv > span:nth-child(odd) { color: var(--rl-dim); }
.rl-clear-badge {
  display: inline-block;
  padding: 0 4px;
  font-size: 9px;
  font-weight: 900;
  line-height: 13px;
  border: 1px solid currentColor;
  background: rgba(0, 0, 0, 0.65);
  text-shadow: 1px 1px 0 #000;
  vertical-align: middle;
}
.rl-clear-badge.bronze { color: #f59e0b; }
.rl-clear-badge.silver { color: #7dd3fc; }
.rl-clear-badge.gold { color: #fde047; box-shadow: 0 0 4px rgba(253, 224, 71, 0.45); }
.rl-seed-row {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 5px;
  padding-top: 4px;
  border-top: 1px solid #4a3f26;
}
.rl-seed-input {
  flex: 1;
  min-width: 0;
  height: 20px;
  padding: 0 5px;
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 800;
  color: #fde047;
  background: rgba(0, 0, 0, 0.7);
  border: 1px solid #8a723a;
  outline: none;
}
.rl-seed-input:focus { border-color: #fde047; }
.rl-seed-input::placeholder { color: #7a7260; font-weight: 700; }
.rl-boss-pill {
  display: inline-block;
  padding: 0 4px;
  margin-left: 4px;
  font-size: 9px;
  font-weight: 900;
  line-height: 13px;
  border: 1px solid currentColor;
  background: rgba(0, 0, 0, 0.55);
}
`;

let zoomInstalled = false;

/** Keeps `--rl-zoom` in sync so each 640x480 screen fills the overlay root (same scale as the canvas). */
function installZoom(): void {
  if (zoomInstalled || typeof ResizeObserver === 'undefined') return;
  const root = document.getElementById('mod-overlay-root');
  if (!root) return;
  zoomInstalled = true;
  const apply = () => {
    const z = Math.min(root.clientWidth / 640, root.clientHeight / 480);
    if (z > 0) root.style.setProperty('--rl-zoom', String(z));
  };
  new ResizeObserver(apply).observe(root);
  apply();
}

export function ensureRoguelikeStyles(): void {
  if (typeof document === 'undefined') return;
  installZoom();
  installRoguelikeTooltips();
  const existing = document.getElementById(STYLE_EL_ID);
  if (existing) {
    existing.textContent = CSS_TEXT;
    return;
  }
  const style = document.createElement('style');
  style.id = STYLE_EL_ID;
  style.textContent = CSS_TEXT;
  document.head.appendChild(style);
}
