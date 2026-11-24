const STYLE_EL_ID = 'rl-iron-protocol-styles';

/**
 * Full-Screen Native Battle Tank v1.2.2 Visual Language (directly honoring StageScore.png & StageWin.png):
 * - Full 100%x100% 4:3 arcade screen with native map/victory backdrops & radial vignette
 * - Double-rimmed metallic gold beveled frames (#fef08a -> #d49a2a -> #fde047 -> #b87d14)
 * - Signature orange-gold-orange gradient dividers (#c2410c -> #fde047 -> #c2410c)
 * - Lavender section titles & jade-green stat highlights
 * - Crisp pixel-art Tank/Cookie/Flag sprites (`image-rendering: pixelated`)
 */
const CSS_TEXT = `
.rl-screen {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: #f1f5f9;
  font-family: "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", system-ui, sans-serif;
  user-select: none;
  background-color: #090b12;
  background-size: cover;
  background-position: center;
}

.rl-screen::before {
  content: "";
  position: absolute;
  inset: 0;
  background: radial-gradient(circle at 50% 45%, rgba(8, 11, 18, 0.34) 0%, rgba(5, 7, 12, 0.78) 100%);
  pointer-events: none;
  z-index: 0;
}

.rl-screen > * {
  position: relative;
  z-index: 1;
}

.rl-bg-win { background-image: url('./assets/map/StageWin.png'); }
.rl-bg-lose { background-image: url('./assets/map/StageLose.png'); }
.rl-bg-hiscore { background-image: url('./assets/map/Hiscore.jpg'); }
.rl-bg-act1 { background-image: url('./assets/map/SI01.jpg'); }
.rl-bg-act2 { background-image: url('./assets/map/SI05.jpg'); }
.rl-bg-act3 { background-image: url('./assets/map/SI08.jpg'); }
.rl-bg-depot { background-image: url('./assets/map/SI02.jpg'); }

/* ---------- Top StageScore-Style Hero Header ---------- */
.rl-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: clamp(6px, 1.3vh, 11px) 16px clamp(4px, 0.9vh, 7px);
  flex-shrink: 0;
}

.rl-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 2px 14px;
  border-radius: 999px;
  background: rgba(12, 16, 24, 0.78);
  border: 1px solid rgba(250, 204, 21, 0.45);
  color: #e2e8f0;
  font-size: clamp(11px, 1.55vh, 12.5px);
  font-weight: 700;
  letter-spacing: 0.04em;
  margin-bottom: 3px;
}

.rl-hero-title-wrap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
}

.rl-hero-title {
  margin: 0;
  font-size: clamp(20px, 3.8vh, 29px);
  font-weight: 900;
  letter-spacing: 0.06em;
  background: linear-gradient(180deg, #fffbeb 0%, #fde047 46%, #d97706 100%);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  filter: drop-shadow(0 2px 0 rgba(12, 10, 8, 0.95)) drop-shadow(0 0 10px rgba(250, 204, 21, 0.4));
  text-align: center;
  line-height: 1.15;
}

.rl-hero-title.danger {
  background: linear-gradient(180deg, #fee2e2 0%, #fb923c 48%, #dc2626 100%);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  filter: drop-shadow(0 2px 0 rgba(12, 8, 8, 0.95)) drop-shadow(0 0 10px rgba(239, 68, 68, 0.45));
}

/* ---------- Signature StageScore Gold-Beveled Frame ---------- */
.rl-gold-frame {
  background: linear-gradient(180deg, rgba(20, 24, 34, 0.90) 0%, rgba(14, 18, 28, 0.87) 50%, rgba(10, 13, 20, 0.93) 100%);
  border: 2.5px solid #d49a2a;
  border-radius: 12px;
  box-shadow:
    0 0 0 2px rgba(18, 11, 2, 0.92),
    inset 0 0 0 1px rgba(255, 250, 210, 0.32),
    0 10px 28px rgba(0, 0, 0, 0.65);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.rl-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 14px;
  background: linear-gradient(180deg, rgba(255, 236, 179, 0.11), rgba(255, 236, 179, 0.02));
  border-bottom: 2px solid #d49a2a;
  flex-shrink: 0;
}

.rl-lavender-title {
  font-size: clamp(14px, 2.1vh, 16.5px);
  font-weight: 800;
  background: linear-gradient(180deg, #fae8ff 0%, #d8b4fe 55%, #a855f7 100%);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  filter: drop-shadow(0 1.5px 1px rgba(0, 0, 0, 0.9));
}

.rl-jade-title {
  font-size: clamp(14px, 2.1vh, 16.5px);
  font-weight: 800;
  background: linear-gradient(180deg, #ecfdf5 0%, #86efac 55%, #22c55e 100%);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  filter: drop-shadow(0 1.5px 1px rgba(0, 0, 0, 0.9));
}

.rl-head-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 10px;
  border-radius: 6px;
  background: rgba(8, 12, 20, 0.72);
  border: 1px solid rgba(250, 204, 21, 0.4);
  font-size: clamp(12px, 1.7vh, 13.5px);
  font-weight: 800;
  color: #fde047;
}

.rl-orange-bar {
  height: 3px;
  border-radius: 2px;
  background: linear-gradient(90deg, #c2410c 0%, #fde047 50%, #c2410c 100%);
  box-shadow: 0 0 6px rgba(250, 204, 21, 0.35);
  margin: 7px 0;
  flex-shrink: 0;
}

/* ---------- Main Workspace & Bottom Command Console ---------- */
.rl-stage-main {
  flex: 1;
  min-height: 0;
  padding: 4px 16px 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow: hidden;
}

.rl-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 14px;
}

.rl-scroll::-webkit-scrollbar,
.rl-map-viewport::-webkit-scrollbar {
  width: 7px;
}
.rl-scroll::-webkit-scrollbar-track,
.rl-map-viewport::-webkit-scrollbar-track {
  background: rgba(8, 10, 18, 0.65);
  border-left: 1px solid rgba(255, 255, 255, 0.06);
}
.rl-scroll::-webkit-scrollbar-thumb,
.rl-map-viewport::-webkit-scrollbar-thumb {
  background: linear-gradient(180deg, rgba(253, 224, 71, 0.65), rgba(180, 125, 20, 0.75));
  border-radius: 4px;
}
.rl-scroll::-webkit-scrollbar-thumb:hover,
.rl-map-viewport::-webkit-scrollbar-thumb:hover {
  background: linear-gradient(180deg, rgba(254, 240, 138, 0.85), rgba(212, 154, 42, 0.9));
}

.rl-console-bar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 16px;
  background: linear-gradient(180deg, rgba(16, 20, 30, 0.92), rgba(8, 10, 16, 0.96));
  border-top: 2px solid #c58f24;
  box-shadow: inset 0 1px 0 rgba(255, 245, 190, 0.28);
}

.rl-status-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 7px;
  font-size: clamp(12px, 1.65vh, 13.5px);
  font-weight: 700;
}

.rl-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border-radius: 6px;
  background: rgba(7, 10, 16, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.14);
}

/* ---------- Native Pixel Sprite Rendering ---------- */
.rl-sprite {
  image-rendering: pixelated;
  image-rendering: crisp-edges;
  flex-shrink: 0;
  filter: drop-shadow(0 2px 3px rgba(0, 0, 0, 0.85));
}

.rl-sprite-mystery {
  filter: brightness(0.18) contrast(1.45) drop-shadow(0 0 2px rgba(148, 163, 184, 0.4));
}

/* ---------- Arcade Buttons & Tabs ---------- */
.rl-btn {
  padding: 6px 14px;
  border-radius: 7px;
  border: 1.5px solid rgba(255, 255, 255, 0.24);
  background: linear-gradient(180deg, rgba(38, 47, 66, 0.94), rgba(20, 26, 38, 0.96));
  color: #f8fafc;
  font-size: clamp(12px, 1.7vh, 13.5px);
  font-weight: 700;
  cursor: pointer;
  letter-spacing: 0.03em;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.85);
  transition: transform 0.08s ease, border-color 0.12s ease, filter 0.12s ease;
}
.rl-btn:hover:not(:disabled) {
  border-color: #fde047;
  filter: brightness(1.12);
}
.rl-btn:active:not(:disabled) { transform: scale(0.97); }
.rl-btn:disabled { opacity: 0.45; cursor: not-allowed; }

.rl-btn-gold {
  background: linear-gradient(180deg, #fef08a 0%, #eab308 42%, #b45309 100%);
  border-color: #fef9c3;
  color: #1c1404;
  text-shadow: 0 1px 0 rgba(255, 255, 255, 0.35);
  box-shadow: 0 0 12px rgba(250, 204, 21, 0.32);
}

.rl-tabs {
  display: flex;
  gap: 6px;
}

.rl-tab {
  padding: 5px 13px;
  border-radius: 6px;
  border: 1.5px solid rgba(255, 255, 255, 0.18);
  background: rgba(12, 16, 26, 0.78);
  color: #cbd5e1;
  font-size: clamp(12px, 1.65vh, 13.5px);
  font-weight: 700;
  cursor: pointer;
}
.rl-tab.active {
  color: #fef08a;
  border-color: #fde047;
  background: linear-gradient(180deg, rgba(217, 160, 33, 0.34), rgba(146, 94, 18, 0.28));
}

/* ---------- Card Grids & Interactive Cards ---------- */
.rl-grid-3 {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 11px;
}

.rl-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 11px;
}

.rl-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 12px 13px;
  border-radius: 10px;
  border: 2px solid rgba(212, 154, 42, 0.48);
  background: linear-gradient(180deg, rgba(24, 30, 44, 0.92), rgba(13, 17, 26, 0.95));
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.08);
  cursor: pointer;
  transition: transform 0.1s ease, border-color 0.12s ease, box-shadow 0.12s ease;
}

.rl-card:hover:not(.disabled) {
  transform: translateY(-2px);
  border-color: #fde047;
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.6), 0 0 16px rgba(250, 204, 21, 0.3);
}

.rl-card.selected {
  border-color: #fef08a;
  box-shadow: 0 0 0 2px rgba(250, 204, 21, 0.45), 0 8px 22px rgba(0, 0, 0, 0.65);
  background: linear-gradient(180deg, rgba(46, 42, 26, 0.92), rgba(20, 24, 36, 0.95));
}

.rl-card.disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.rl-card.locked-readable {
  opacity: 0.78;
  cursor: not-allowed;
  background: linear-gradient(180deg, rgba(20, 24, 34, 0.85), rgba(11, 14, 22, 0.92));
}

.rl-card.static-card {
  opacity: 1;
  cursor: default;
}

.rl-card.showcase-card {
  min-height: 278px;
  padding: 16px 16px 14px;
  gap: 10px;
}

.rl-empty-slot {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 76px;
  border-radius: 10px;
  border: 1.5px dashed rgba(148, 163, 184, 0.32);
  background: rgba(10, 14, 22, 0.45);
  color: #64748b;
  font-size: 13px;
  font-weight: 700;
}

.rl-shop-banner {
  grid-column: 1 / -1;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  padding: 11px 16px;
  gap: 14px;
}

.rl-card-cta {
  margin-top: auto;
  padding: 6px 10px;
  border-radius: 6px;
  background: rgba(250, 204, 21, 0.14);
  border: 1px solid rgba(250, 204, 21, 0.4);
  color: #fef08a;
  font-size: 12.5px;
  font-weight: 800;
  text-align: center;
  letter-spacing: 0.04em;
}

.rl-card-top {
  display: flex;
  align-items: center;
  gap: 10px;
}

.rl-icon-well {
  width: 46px;
  height: 46px;
  border-radius: 8px;
  background: radial-gradient(circle, rgba(255, 255, 255, 0.12), rgba(6, 9, 16, 0.85));
  border: 1.5px solid rgba(250, 204, 21, 0.38);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.rl-icon-well.lg {
  width: 56px;
  height: 56px;
  border-radius: 10px;
}

.rl-card-title {
  font-size: clamp(13.5px, 2vh, 15.5px);
  font-weight: 800;
  color: #f8fafc;
  line-height: 1.25;
}

.rl-tag {
  display: inline-block;
  font-size: 11px;
  font-weight: 800;
  padding: 1.5px 7px;
  border-radius: 4px;
  letter-spacing: 0.03em;
}

.rl-card-desc {
  font-size: clamp(12px, 1.7vh, 13.5px);
  line-height: 1.52;
  color: #dbe4f0;
}

.rl-card-meta {
  font-size: clamp(11.5px, 1.55vh, 12.5px);
  color: #94a3b8;
  margin-top: auto;
  padding-top: 6px;
  border-top: 1px solid rgba(255, 255, 255, 0.09);
}

/* ---------- Full-Screen Split Sector Map ---------- */
.rl-map-split {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 1.52fr 1fr;
  gap: 10px;
}

.rl-map-viewport {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  position: relative;
  background: radial-gradient(circle at 50% 25%, rgba(28, 36, 54, 0.45), rgba(7, 10, 18, 0.86));
}

.rl-map-canvas {
  position: relative;
  width: 100%;
  height: 680px;
}

.rl-map-svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  pointer-events: none;
}

.rl-map-node {
  position: absolute;
  width: 42px;
  height: 42px;
  margin-left: -21px;
  margin-top: -21px;
  border-radius: 50%;
  border: 2px solid rgba(148, 163, 184, 0.5);
  background: radial-gradient(circle, rgba(24, 32, 48, 0.97), rgba(10, 14, 24, 0.97));
  color: #e2e8f0;
  font-size: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: default;
  z-index: 2;
  transition: transform 0.12s ease, box-shadow 0.12s ease;
}

.rl-map-node.visited {
  opacity: 0.72;
  background: rgba(20, 83, 45, 0.72);
  border-color: #4ade80;
}

.rl-map-node.selectable {
  cursor: pointer;
  border-color: #fef08a;
  box-shadow: 0 0 14px rgba(250, 204, 21, 0.78);
  animation: rlPulse 1.3s ease-in-out infinite;
}
.rl-map-node.selectable:hover { transform: scale(1.18); }

.rl-map-node.boss-node {
  width: 54px;
  height: 54px;
  margin-left: -27px;
  margin-top: -27px;
  font-size: 24px;
  border-width: 2.5px;
}

.rl-map-floor-lbl {
  position: absolute;
  left: 10px;
  font-size: 12px;
  font-weight: 800;
  color: #94a3b8;
  font-family: "Cascadia Mono", Consolas, monospace;
  transform: translateY(-50%);
  z-index: 1;
}

/* ---------- Command Dossier (Right Pane of Sector Map) ---------- */
.rl-dossier-sec-title {
  font-size: 13.5px;
  font-weight: 800;
  margin-bottom: 7px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.rl-dossier-stat-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 6px;
  margin-bottom: 9px;
}

.rl-dossier-stat {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 5px 9px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.08);
  font-size: 12.5px;
  color: #cbd5e1;
}

.rl-dossier-mod-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.055);
  border: 1px solid rgba(255, 255, 255, 0.08);
  font-size: 13px;
}

.rl-relic-tile {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 6px;
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.07);
  border: 1.5px solid rgba(250, 204, 21, 0.35);
}

.rl-legend-item {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  font-weight: 600;
  color: #dbe4f0;
  padding: 3px 4px;
}

.rl-legend-dot {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 1.5px solid rgba(148, 163, 184, 0.45);
  background: rgba(15, 23, 42, 0.9);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  flex-shrink: 0;
}

/* ---------- StageScore Tally Rows (Run Summary) ---------- */
.rl-tally-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 5px 8px;
  border-radius: 5px;
  font-size: 14px;
  color: #cbd5e1;
}
.rl-tally-row:nth-child(odd) {
  background: rgba(255, 255, 255, 0.04);
}
.rl-tally-val {
  font-family: "Cascadia Mono", Consolas, monospace;
  font-weight: 800;
  font-size: 15px;
  color: #fef08a;
}

@keyframes rlPulse {
  0%, 100% { box-shadow: 0 0 8px rgba(250, 204, 21, 0.5); }
  50% { box-shadow: 0 0 20px rgba(250, 204, 21, 0.98); }
}

.rl-gold-coin {
  display: inline-block;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, #fef9c3 0%, #facc15 55%, #b45309 100%);
  border: 1px solid #fef08a;
  box-shadow: 0 0 5px rgba(250, 204, 21, 0.55);
  flex-shrink: 0;
}

.rl-chassis-grid .rl-card {
  padding: 9px 11px;
  gap: 5px;
}

.rl-chassis-grid .rl-card-desc {
  line-height: 1.38;
  font-size: 12px;
}

.rl-chassis-grid .rl-card-meta {
  padding-top: 4px;
}

.rl-dossier-pane {
  padding: 9px 11px;
}

.rl-dossier-pane .rl-orange-bar {
  margin: 5px 0;
}

.rl-dossier-pane .rl-dossier-sec-title {
  margin-bottom: 5px;
}

.rl-dossier-pane .rl-legend-item {
  padding: 1.5px 3px;
  font-size: 12.5px;
}

.rl-dossier-pane .rl-legend-dot {
  width: 22px;
  height: 22px;
  font-size: 12px;
}

.rl-event-dossier {
  padding: 16px 18px;
  border-radius: 9px;
  background: rgba(8, 12, 20, 0.78);
  border-left: 4px solid #fde047;
  font-size: clamp(14px, 2.05vh, 15.5px);
  line-height: 1.65;
  color: #e2e8f0;
  margin-bottom: 14px;
}

.rl-choice-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
`;

export function ensureRoguelikeStyles(): void {
  if (typeof document === 'undefined') return;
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
