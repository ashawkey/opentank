import type { Lang } from '../../../../i18n';
import { ModApi, resolveLocalizedText } from '../../../modHost';
import { BOSS_SPECS, PROTOCOL_LEVELS } from '../content/affixes';
import { CHASSIS_LIST, getChassisDef } from '../content/chassis';
import { RELICS, getRelicDef } from '../content/relics';
import { MAIN_GUNS, SUB_WEAPONS, getMainGunDef, getSubWeaponLevelText } from '../content/weapons';
import { getSelectableNodeIds } from '../core/runDirector';
import {
  CHASSIS_TANK_SPRITE_COL,
  NODE_VISUALS,
  getLocalizedWeaponName,
} from '../render/visualRegistry';
import { isChassisUnlocked, loadMetaProfile } from '../systems/metaProgression';
import type { ChassisId, PlayerBuildState, RelicDef, RunState, SectorNode } from '../types';
import { RARITY_TONE, bmp, coin, escapeAttr, glyph, nodeSprite, pips, sprite, weaponGlyphKey } from './pixelUi';
import { ensureRoguelikeStyles } from './styles';

function mainGunLabel(b: PlayerBuildState, lang: Lang): string {
  return `${resolveLocalizedText(getMainGunDef(b.mainGun).name, lang)} Lv${b.mainLevel}`;
}

function subWeaponLabel(b: PlayerBuildState, lang: Lang): string {
  return `${getLocalizedWeaponName(b.subWeapon, lang)} Lv${b.subLevel}`;
}

const RARITY_ROW: Readonly<Record<string, string>> = { common: '', rare: 'r-rare', boss: 'r-boss', cursed: 'r-cursed' };
const RARITY_NAME_COLOR: Readonly<Record<string, string>> = {
  common: '#f3e7c0',
  rare: '#7dd3fc',
  boss: '#fde047',
  cursed: '#fda4af',
};

/** Compact relic row: icon + name + one-line effect */
export function relicRowHtml(def: RelicDef, lang: Lang, locked = false): string {
  const name = locked ? '???' : resolveLocalizedText(def.name, lang);
  const desc = locked ? (lang === 'zh' ? '尚未发现' : 'Undiscovered') : resolveLocalizedText(def.description, lang);
  return `<div class="rl-row ${locked ? 'r-locked' : RARITY_ROW[def.rarity]}">
    <span class="rl-icon-well sm w-${locked ? 'silver' : RARITY_TONE[def.rarity]}" style="width:30px;height:30px;">${glyph(def.id, 1, locked ? 'rl-sprite-mystery' : '')}</span>
    <div class="rl-row-text">
      <span class="rl-row-name" style="color:${locked ? '#7a7260' : RARITY_NAME_COLOR[def.rarity]}">${name}</span>
      <span class="rl-row-desc">${desc}</span>
    </div>
  </div>`;
}

/** Relic icon chip with hover tooltip (name + effect) */
export function relicChipHtml(def: RelicDef, lang: Lang): string {
  const tip = `${resolveLocalizedText(def.name, lang)}\n${resolveLocalizedText(def.description, lang)}`;
  return `<span class="rl-icon-well w-${RARITY_TONE[def.rarity]}" style="width:30px;height:30px;border-width:3px;" data-tip="${escapeAttr(tip)}">${glyph(def.id, 1)}</span>`;
}

export function buildConsoleStatusHtml(run: RunState, lang: Lang): string {
  const b = run.players['1'];
  const zh = lang === 'zh';
  return `
    <div class="rl-status-strip">
      ${sprite('Tank', CHASSIS_TANK_SPRITE_COL[b.chassisId] ?? 0, 0.75)}
      <span class="rl-stat"><span class="rl-stat-lbl">${zh ? '船体' : 'HULL'}</span>${pips(b.hull, b.maxHull, 'hull')}</span>
      ${b.maxShield > 0 ? `<span class="rl-stat"><span class="rl-stat-lbl">${zh ? '护盾' : 'SH'}</span>${pips(b.maxShield, b.maxShield, 'shield')}</span>` : ''}
      <span class="rl-stat-sep"></span>
      <span class="rl-stat">${sprite('Flag', 0, 0.5)}${pips(run.flagHp, run.flagMaxHp, 'hull')}</span>
      <span class="rl-stat-sep"></span>
      <span class="rl-stat">${coin()}<span style="color:#fde047;font-weight:900">${run.gold}</span></span>
      <span class="rl-stat-sep"></span>
      <span class="rl-stat">${glyph(`gun_${b.mainGun}`, 1)}<span>${bmp(`L${b.mainLevel}`, 'Text2')}</span></span>
      <span class="rl-stat">${glyph(weaponGlyphKey(b.subWeapon), 1)}<span>${bmp(`L${b.subLevel}`, 'Text2')}</span><span class="rl-stat-lbl">×${b.specialAmmo}</span></span>
    </div>
  `;
}

/** Chassis Picker (left: chassis list, right: briefing) & Codex */
export function openChassisPickerOverlay(
  api: ModApi,
  twoPlayers: boolean,
  onConfirm: (p1Chassis: ChassisId, p2Chassis: ChassisId, protocol: number) => void,
  onCancel: () => void
): void {
  ensureRoguelikeStyles();
  const lang = api.getLang();
  const zh = lang === 'zh';
  const meta = loadMetaProfile();
  let p1Chassis: ChassisId = 'vanguard';
  let p2Chassis: ChassisId = 'bastion';
  let pickingPlayer: 1 | 2 = 1;
  let selectedProtocol = 0;
  let activeTab: 'deploy' | 'codex' = 'deploy';

  api.ui.openOverlay(
    'chassis_picker',
    (root, close) => {
      const render = () => {
        const selectedChassis = pickingPlayer === 1 ? p1Chassis : p2Chassis;
        const sel = getChassisDef(selectedChassis);
        const protoInfo = PROTOCOL_LEVELS[selectedProtocol] ?? PROTOCOL_LEVELS[0];
        const heroTitle =
          activeTab === 'codex'
            ? zh ? '黑匣子图鉴' : 'BLACK-BOX CODEX'
            : twoPlayers
              ? zh ? `选择 P${pickingPlayer} 战车` : `SELECT P${pickingPlayer} CHASSIS`
              : zh ? '铁血轮回 · 战车整备' : 'IRON PROTOCOL';

        let body = '';
        if (activeTab === 'codex') {
          const disc = new Set(meta.discoveredRelics);
          const weaponRow = (iconHtml: string, name: string, levels: string[]) => `
            <div class="rl-row r-weapon">
              ${iconHtml}
              <div class="rl-row-text">
                <span class="rl-row-name" style="color:#fde047">${name}</span>
                ${levels.map((t, i) => `<span class="rl-row-desc">${bmp(`L${i + 1}`, 'Text2')} ${t}</span>`).join('')}
              </div>
            </div>`;
          body = `
            <div class="rl-scroll">
              <div class="rl-dossier-sec-title"><span>${zh ? '主炮' : 'MAIN CANNONS'}</span></div>
              <div class="rl-row-list">
                ${MAIN_GUNS.map((g) => weaponRow(glyph(`gun_${g.id}`, 1), resolveLocalizedText(g.name, lang), g.levels.map((t) => resolveLocalizedText(t, lang)))).join('')}
              </div>
              <div class="rl-orange-bar"></div>
              <div class="rl-dossier-sec-title"><span>${zh ? '副武器' : 'SUB-WEAPONS'}</span></div>
              <div class="rl-row-list">
                ${SUB_WEAPONS.map((w) => weaponRow(glyph(weaponGlyphKey(w), 1), getLocalizedWeaponName(w, lang), [1, 2, 3].map((lv) => resolveLocalizedText(getSubWeaponLevelText(w, lv), lang)))).join('')}
              </div>
              <div class="rl-orange-bar"></div>
              <div class="rl-dossier-sec-title"><span>${zh ? '遗物' : 'RELICS'}</span><span class="rl-head-badge">${disc.size}/${RELICS.length}</span></div>
              <div class="rl-row-list">
                ${RELICS.map((r) => relicRowHtml(r, lang, !disc.has(r.id))).join('')}
              </div>
            </div>`;
        } else {
          const list = CHASSIS_LIST.map((c) => {
            const unlocked = isChassisUnlocked(meta, c.id);
            const isSel = selectedChassis === c.id;
            return `<div class="rl-card ${isSel ? 'selected' : 't-silver'}${unlocked ? '' : ' locked-readable'}" data-chassis="${c.id}">
              ${sprite('Tank', CHASSIS_TANK_SPRITE_COL[c.id] ?? 0, 1, unlocked ? '' : 'rl-sprite-mystery')}
              <div class="rl-card-head">
                <span class="rl-card-title" style="color:${unlocked ? c.accentColor : '#8a8270'}">${resolveLocalizedText(c.name, lang)}</span>
                <span class="rl-row-desc">${unlocked ? resolveLocalizedText(c.title, lang) : resolveLocalizedText(c.unlockRequirement, lang)}</span>
              </div>
              <span class="rl-stat" style="flex-direction:column;align-items:flex-end;gap:1px;">
                ${pips(c.baseHull, c.baseHull, 'hull')}
                ${c.baseShield > 0 ? pips(c.baseShield, c.baseShield, 'shield') : ''}
              </span>
            </div>`;
          }).join('');

          const startRelics = sel.startingRelics.map((id) => getRelicDef(id)).filter((r): r is RelicDef => Boolean(r));
          const spd = `${sel.speedBonusPct >= 0 ? '+' : ''}${sel.speedBonusPct}%`;
          body = `
            <div class="rl-chassis-layout">
              <div class="rl-chassis-list">${list}</div>
              <div class="rl-panel" style="padding:6px 8px;">
                <div class="rl-brief-hero">
                  <span class="rl-icon-well lg" style="width:84px;height:84px;">${sprite('Tank', CHASSIS_TANK_SPRITE_COL[sel.id] ?? 0, 2)}</span>
                  <div class="rl-card-head">
                    <span class="rl-gold-title" style="font-size:15px;color:${sel.accentColor}">${resolveLocalizedText(sel.name, lang)}</span>
                    <span class="rl-tag">${resolveLocalizedText(sel.title, lang)}</span>
                    <div class="rl-kv" style="margin-top:3px;">
                      <span>${zh ? '船体' : 'HULL'}</span><span>${pips(sel.baseHull, sel.baseHull, 'hull')}</span>
                      <span>${zh ? '护盾' : 'SHIELD'}</span><span>${sel.baseShield > 0 ? pips(sel.baseShield, sel.baseShield, 'shield') : `<span style="color:#8a8270">${zh ? '无' : 'NONE'}</span>`}</span>
                      <span>${zh ? '机动' : 'SPEED'}</span><span>${bmp(spd, 'Text2')}</span>
                    </div>
                  </div>
                </div>
                <div class="rl-orange-bar"></div>
                <div class="rl-card-desc">${resolveLocalizedText(sel.description, lang)}</div>
                <div class="rl-card-desc" style="margin-top:3px;"><b>★ ${resolveLocalizedText(sel.passiveName, lang)}</b>：${resolveLocalizedText(sel.passiveDesc, lang)}</div>
                <div class="rl-orange-bar"></div>
                <div class="rl-dossier-sec-title"><span>${zh ? '初始装备' : 'LOADOUT'}</span></div>
                <div style="display:flex;flex-direction:column;gap:3px;">
                  <div class="rl-dossier-mod-row">${glyph(`gun_${sel.startingMain}`, 1)}${resolveLocalizedText(getMainGunDef(sel.startingMain).name, lang)}<span class="sub">${zh ? '主炮' : 'MAIN'}</span></div>
                  <div class="rl-dossier-mod-row">${glyph(weaponGlyphKey(sel.startingSub), 1)}${getLocalizedWeaponName(sel.startingSub, lang)}<span class="sub">${zh ? '副武器' : 'SUB'}</span></div>
                  ${startRelics.map((r) => relicRowHtml(r, lang)).join('')}
                </div>
                <div class="rl-card-meta">${zh ? `累计击毁 ${meta.totalKills} · 通关 ${meta.runsWon}/${meta.runsPlayed}` : `KILLS ${meta.totalKills} · WINS ${meta.runsWon}/${meta.runsPlayed}`}</div>
              </div>
            </div>`;
        }

        root.innerHTML = `
          <div class="rl-screen rl-bg-title">
            <div class="rl-hero">
              <div class="rl-eyebrow">
                <span>${zh ? '三幕 · 十二层分支战役' : '3 ACTS · 12 FLOORS'}</span><span class="sep">◆</span>
                <span style="color:#fde047">${zh ? `黑匣子 ${meta.blackBoxPoints}` : `BLACK-BOX ${meta.blackBoxPoints}`}</span>
              </div>
              <h1 class="rl-hero-title">${heroTitle}</h1>
            </div>
            <div class="rl-stage-main">
              <div class="rl-gold-frame" style="flex:1;">
                <div class="rl-section-head">
                  <span class="rl-lavender-title">${activeTab === 'codex' ? (zh ? '武器与遗物' : 'WEAPONS & RELICS') : zh ? '选择底盘' : 'CHOOSE CHASSIS'}</span>
                  <div class="rl-tabs">
                    <button class="rl-tab${activeTab === 'deploy' ? ' active' : ''}" id="rl-cp-deploy">${zh ? '整备' : 'DEPLOY'}</button>
                    <button class="rl-tab${activeTab === 'codex' ? ' active' : ''}" id="rl-cp-codex">${zh ? '图鉴' : 'CODEX'}</button>
                  </div>
                </div>
                ${body}
              </div>
            </div>
            <div class="rl-console-bar">
              <button class="rl-btn" id="rl-chassis-cancel">◀ ${zh ? '标题' : 'TITLE'}</button>
              ${activeTab === 'deploy'
                ? `<div class="rl-status-strip" style="flex:1;justify-content:center;">
                    <button class="rl-btn sm" id="rl-proto-dec" ${selectedProtocol <= 0 ? 'disabled' : ''}>◀</button>
                    <span class="rl-stat" style="color:#e7a3fb;">${zh ? '协议' : 'PROTOCOL'} ${bmp(`P${selectedProtocol}`, 'Text2')}</span>
                    <button class="rl-btn sm" id="rl-proto-inc" ${selectedProtocol >= meta.maxProtocolUnlocked ? 'disabled' : ''}>▶</button>
                    <span style="overflow:hidden;text-overflow:ellipsis;">${resolveLocalizedText(protoInfo.desc, lang)}</span>
                  </div>
                  <div style="display:flex;gap:4px;">
                    ${twoPlayers && pickingPlayer === 2 ? `<button class="rl-btn" id="rl-chassis-prev">P1</button>` : ''}
                    <button class="rl-btn rl-btn-gold" id="rl-chassis-go">${twoPlayers && pickingPlayer === 1 ? (zh ? '下一步 ▶' : 'NEXT ▶') : zh ? '出击 ▶' : 'DEPLOY ▶'}</button>
                  </div>`
                : ''}
            </div>
          </div>
        `;

        root.querySelector('#rl-cp-deploy')?.addEventListener('click', () => {
          api.engine.playSfx('Select');
          activeTab = 'deploy';
          render();
        });
        root.querySelector('#rl-cp-codex')?.addEventListener('click', () => {
          api.engine.playSfx('Select');
          activeTab = 'codex';
          render();
        });
        root.querySelectorAll<HTMLElement>('[data-chassis]').forEach((el) => {
          const id = el.dataset.chassis as ChassisId;
          if (!isChassisUnlocked(meta, id)) return;
          el.addEventListener('click', () => {
            api.engine.playSfx('Select');
            if (pickingPlayer === 1) p1Chassis = id;
            else p2Chassis = id;
            render();
          });
        });
        root.querySelector('#rl-proto-dec')?.addEventListener('click', () => {
          if (selectedProtocol > 0) {
            api.engine.playSfx('Select');
            selectedProtocol--;
            render();
          }
        });
        root.querySelector('#rl-proto-inc')?.addEventListener('click', () => {
          if (selectedProtocol < meta.maxProtocolUnlocked) {
            api.engine.playSfx('Select');
            selectedProtocol++;
            render();
          }
        });
        root.querySelector('#rl-chassis-prev')?.addEventListener('click', () => {
          api.engine.playSfx('Select');
          pickingPlayer = 1;
          render();
        });
        root.querySelector('#rl-chassis-cancel')?.addEventListener('click', () => {
          api.engine.playSfx('Select');
          close();
          onCancel();
        });
        root.querySelector('#rl-chassis-go')?.addEventListener('click', () => {
          if (twoPlayers && pickingPlayer === 1) {
            api.engine.playSfx('Select');
            pickingPlayer = 2;
            render();
            return;
          }
          api.engine.playSfx('SignIn');
          close();
          onConfirm(p1Chassis, p2Chassis, selectedProtocol);
        });
      };

      render();
    },
    { pauseGame: true, fullscreen: true }
  );
}

// ---------- Sector map ----------

const MAP_W = 316; // inner width of the map viewport (CSS px on the 640x480 grid, minus scrollbar)
const MAP_ROW = 34; // vertical spacing between floors
const MAP_PAD_TOP = 26;
const MAP_PAD_BOT = 18;
const MAP_LEFT = 24; // keeps the floor-label gutter clear

function mapColX(c: number): number {
  return Math.round(MAP_LEFT + 20 + c * ((MAP_W - MAP_LEFT - 40) / 4));
}

/** Draws pixel-art route lines (1px dotted for unexplored, 2px solid for travelled / available). */
function drawMapLines(cv: HTMLCanvasElement, run: RunState, floorY: (f: number) => number, selectable: Set<string>, tick: number): void {
  const ctx = cv.getContext('2d');
  const map = run.sectorMap;
  if (!ctx || !map) return;
  ctx.clearRect(0, 0, cv.width, cv.height);
  const byId = new Map(map.nodes.map((n) => [n.id, n]));
  const plot = (x0: number, y0: number, x1: number, y1: number, color: string, size: number, dash: number, gap: number, phase: number) => {
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    let i = phase;
    ctx.fillStyle = color;
    for (let g = 0; g < 1000; g++) {
      if (gap === 0 || i % (dash + gap) < dash) ctx.fillRect(x0 - (size >> 1), y0 - (size >> 1), size, size);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
      i++;
    }
  };
  for (const n of map.nodes) {
    for (const nid of n.nextIds) {
      const next = byId.get(nid);
      if (!next) continue;
      const x0 = mapColX(n.col);
      const y0 = floorY(n.floor);
      const x1 = mapColX(next.col);
      const y1 = floorY(next.floor);
      const available = n.id === run.lastCompletedNodeId && selectable.has(next.id);
      const travelled = n.visited && next.visited;
      if (travelled) {
        plot(x0 + 1, y0 + 1, x1 + 1, y1 + 1, '#000', 2, 0, 0, 0);
        plot(x0, y0, x1, y1, '#a3e635', 2, 0, 0, 0);
      } else if (available) {
        plot(x0 + 1, y0 + 1, x1 + 1, y1 + 1, '#000', 2, 0, 0, 0);
        plot(x0, y0, x1, y1, '#fde047', 2, 4, 3, -tick);
      } else {
        plot(x0, y0, x1, y1, '#6c5e3b', 1, 2, 3, 0);
      }
    }
  }
}

/** Sector Map + Dossier */
export function openSectorMapOverlay(
  api: ModApi,
  run: RunState,
  onSelectNode: (node: SectorNode) => void,
  onReturnTitle?: () => void
): void {
  ensureRoguelikeStyles();
  const lang = api.getLang();
  const zh = lang === 'zh';
  let activeTab: 'map' | 'loadout' = 'map';
  let lineTimer: ReturnType<typeof setInterval> | null = null;

  const actBgClass = run.act % 3 === 1 ? 'rl-bg-act1' : run.act % 3 === 2 ? 'rl-bg-act2' : 'rl-bg-act3';

  api.ui.openOverlay(
    'sector_map',
    (root, close) => {
      const finish = (fn: () => void) => {
        if (lineTimer) clearInterval(lineTimer);
        close();
        fn();
      };

      const render = () => {
        if (lineTimer) {
          clearInterval(lineTimer);
          lineTimer = null;
        }
        const map = run.sectorMap;
        const selectable = new Set(getSelectableNodeIds(run));
        const actTitle =
          run.act <= 3
            ? zh ? `第 ${run.act} 战区` : `ACT ${run.act}`
            : zh ? `无尽深渊 · 第 ${run.act} 战区` : `ENDLESS · ACT ${run.act}`;
        const bossName = map ? resolveLocalizedText(BOSS_SPECS[map.nodes.find((n) => n.type === 'boss')?.bossId ?? 'inferno_juggernaut'].name, lang) : '';

        root.innerHTML = `
          <div class="rl-screen ${actBgClass}">
            <div class="rl-hero">
              <div class="rl-eyebrow">
                <span>${zh ? `协议 P${run.protocol}` : `PROTOCOL P${run.protocol}`}</span><span class="sep">◆</span>
                <span>${zh ? `已攻克 ${run.stats.floorsCleared} 层` : `${run.stats.floorsCleared} FLOORS`}</span><span class="sep">◆</span>
                <span>${zh ? `击毁 ${run.stats.kills}` : `${run.stats.kills} KILLS`}</span>
              </div>
              <h1 class="rl-hero-title">${actTitle}</h1>
            </div>
            <div class="rl-stage-main" id="rl-sector-main"></div>
            <div class="rl-console-bar">
              ${buildConsoleStatusHtml(run, lang)}
              <div style="display:flex;gap:3px;flex-shrink:0;">
                <button class="rl-tab${activeTab === 'map' ? ' active' : ''}" id="rl-tab-map">${zh ? '路线' : 'MAP'}</button>
                <button class="rl-tab${activeTab === 'loadout' ? ' active' : ''}" id="rl-tab-loadout">${zh ? '配装' : 'BUILD'}</button>
                ${onReturnTitle ? `<button class="rl-btn" id="rl-map-title">${zh ? '菜单' : 'MENU'}</button>` : ''}
              </div>
            </div>
          </div>
        `;

        root.querySelector('#rl-tab-map')?.addEventListener('click', () => {
          api.engine.playSfx('Select');
          activeTab = 'map';
          render();
        });
        root.querySelector('#rl-tab-loadout')?.addEventListener('click', () => {
          api.engine.playSfx('Select');
          activeTab = 'loadout';
          render();
        });
        root.querySelector('#rl-map-title')?.addEventListener('click', () => {
          api.engine.playSfx('Select');
          finish(() => onReturnTitle?.());
        });

        const main = root.querySelector('#rl-sector-main') as HTMLElement;

        if (activeTab === 'loadout') {
          main.innerHTML = `
            <div class="rl-gold-frame" style="flex:1;">
              <div class="rl-section-head"><span class="rl-lavender-title">${zh ? '战车配装' : 'LOADOUT'}</span></div>
              <div class="rl-scroll" id="rl-loadout-scroll"></div>
            </div>`;
          renderLoadoutInspector(main.querySelector('#rl-loadout-scroll') as HTMLElement, run, lang, api.engine.twoPlayerMode);
          return;
        }
        if (!map) return;

        const H = MAP_PAD_TOP + MAP_PAD_BOT + (map.floors - 1) * MAP_ROW;
        const floorY = (f: number) => H - MAP_PAD_BOT - f * MAP_ROW;
        const lastNode = map.nodes.find((n) => n.id === run.lastCompletedNodeId);
        const nextFloor = lastNode ? lastNode.floor + 1 : 0;

        main.innerHTML = `
          <div class="rl-map-split">
            <div class="rl-gold-frame" style="padding:6px 4px 6px 6px;">
              <div class="rl-section-head">
                <span class="rl-lavender-title">${zh ? '战区路线' : 'SECTOR ROUTE'}</span>
                <span class="rl-head-badge" style="color:#fca5a5">${nodeSprite('boss', 0.6)}${bossName}</span>
              </div>
              <div class="rl-map-viewport" id="rl-map-vp"></div>
            </div>
            <div class="rl-gold-frame">
              <div class="rl-section-head"><span class="rl-jade-title">${zh ? '战备速览' : 'DOSSIER'}</span></div>
              <div class="rl-scroll rl-dossier-pane" id="rl-dossier-pane"></div>
            </div>
          </div>`;

        const vp = main.querySelector('#rl-map-vp') as HTMLElement;
        const canvasEl = document.createElement('div');
        canvasEl.className = 'rl-map-canvas';
        canvasEl.style.height = `${H}px`;

        const cv = document.createElement('canvas');
        cv.className = 'rl-map-lines';
        cv.width = MAP_W;
        cv.height = H;
        cv.style.width = `${MAP_W}px`;
        cv.style.height = `${H}px`;
        canvasEl.appendChild(cv);

        for (let f = 0; f < map.floors; f++) {
          const lbl = document.createElement('div');
          lbl.className = `rl-map-floor-lbl${f === nextFloor ? ' here' : ''}`;
          lbl.style.top = `${floorY(f)}px`;
          lbl.innerHTML = bmp(f === map.floors - 1 ? 'B' : String(f + 1).padStart(2, '0'), 'Text2');
          lbl.style.opacity = f < nextFloor ? '0.45' : '1';
          canvasEl.appendChild(lbl);
        }

        let scrollTargetY = H;
        for (const n of map.nodes) {
          const vis = NODE_VISUALS[n.type];
          const isSel = selectable.has(n.id);
          const isCurrent = n.id === run.lastCompletedNodeId;
          const btn = document.createElement('button');
          btn.type = 'button';
          const passed = !n.visited && n.floor < nextFloor;
          btn.className = `rl-map-node${n.visited ? ' visited' : ''}${isCurrent ? ' current' : ''}${isSel ? ' selectable' : ''}${passed ? ' dim' : ''}${n.type === 'boss' ? ' boss-node' : ''}`;
          btn.style.left = `${mapColX(n.col)}px`;
          btn.style.top = `${floorY(n.floor)}px`;
          btn.classList.add(`n-${vis.tone}`);
          btn.innerHTML = nodeSprite(n.type, n.type === 'boss' ? 1.4 : 1);
          btn.dataset.tip = `${zh ? vis.labelZh : vis.labelEn}`;
          if (isSel) {
            scrollTargetY = Math.min(scrollTargetY, floorY(n.floor));
            btn.addEventListener('click', () => {
              api.engine.playSfx('Select');
              finish(() => onSelectNode(n));
            });
          }
          canvasEl.appendChild(btn);
        }

        vp.appendChild(canvasEl);
        let tick = 0;
        drawMapLines(cv, run, floorY, selectable, tick);
        lineTimer = setInterval(() => {
          if (!cv.isConnected) {
            if (lineTimer) clearInterval(lineTimer);
            return;
          }
          tick++;
          drawMapLines(cv, run, floorY, selectable, tick);
        }, 120);

        // Dossier
        const dossier = main.querySelector('#rl-dossier-pane') as HTMLElement;
        const p1 = run.players['1'];
        const relics = Object.keys(p1.relics).map((id) => getRelicDef(id)).filter((r): r is RelicDef => Boolean(r));
        const legend = (['skirmish', 'elite', 'blitz', 'vault', 'event', 'depot', 'shop', 'boss'] as const)
          .map((t) => {
            const v = NODE_VISUALS[t];
            return `<div class="rl-legend-item"><span class="rl-map-node rl-legend-dot n-${v.tone}">${nodeSprite(t, 0.7)}</span><span>${zh ? v.labelZh : v.labelEn}</span></div>`;
          })
          .join('');

        dossier.innerHTML = `
          <div class="rl-dossier-stat-grid">
            <div class="rl-dossier-stat"><span>${zh ? '船体' : 'HULL'}</span>${pips(p1.hull, p1.maxHull, 'hull')}</div>
            <div class="rl-dossier-stat"><span>${zh ? '护盾' : 'SHIELD'}</span>${p1.maxShield > 0 ? pips(p1.maxShield, p1.maxShield, 'shield') : '<span style="color:#6f6a5c">—</span>'}</div>
            <div class="rl-dossier-stat"><span>${zh ? '基地' : 'BASE'}</span>${pips(run.flagHp, run.flagMaxHp, 'hull')}</div>
            <div class="rl-dossier-stat"><span>${zh ? '金币' : 'GOLD'}</span><span class="rl-stat">${coin()}<b style="color:#fde047">${run.gold}</b></span></div>
          </div>
          <div class="rl-orange-bar"></div>
          <div class="rl-dossier-sec-title"><span>${zh ? '武器' : 'WEAPONS'}</span></div>
          <div style="display:flex;flex-direction:column;gap:2px;">
            <div class="rl-dossier-mod-row">${glyph(`gun_${p1.mainGun}`, 1)}${mainGunLabel(p1, lang)}<span class="sub">${zh ? '主炮' : 'MAIN'}</span></div>
            <div class="rl-dossier-mod-row">${glyph(weaponGlyphKey(p1.subWeapon), 1)}${subWeaponLabel(p1, lang)}<span class="sub">×${p1.specialAmmo}</span></div>
          </div>
          <div class="rl-orange-bar"></div>
          <div class="rl-dossier-sec-title"><span>${zh ? '遗物' : 'RELICS'}</span><span class="rl-head-badge">${relics.length}</span></div>
          <div class="rl-relic-grid">${relics.map((r) => relicChipHtml(r, lang)).join('') || `<span class="rl-row-desc">—</span>`}</div>
          <div class="rl-orange-bar"></div>
          <div class="rl-legend">${legend}</div>
        `;

        requestAnimationFrame(() => {
          vp.scrollTop = Math.max(0, scrollTargetY - vp.clientHeight + 60);
        });
      };

      render();
    },
    { pauseGame: true, fullscreen: true }
  );
}

function renderLoadoutInspector(container: HTMLElement, run: RunState, lang: Lang, twoPlayers: boolean): void {
  const zh = lang === 'zh';
  const players = twoPlayers ? [run.players['1'], run.players['2']] : [run.players['1']];

  container.innerHTML = players
    .map((b) => {
      const c = getChassisDef(b.chassisId);
      const gun = getMainGunDef(b.mainGun);
      const relics = Object.keys(b.relics).map((id) => getRelicDef(id)).filter((r): r is RelicDef => Boolean(r));
      const weaponRow = (iconHtml: string, name: string, slot: string, desc: string) => `
        <div class="rl-row r-weapon">
          ${iconHtml}
          <div class="rl-row-text">
            <span class="rl-row-name" style="color:#fde047">${name} <span style="color:#b3a57a;font-size:9px">${slot}</span></span>
            <span class="rl-row-desc">${desc}</span>
          </div>
        </div>`;
      return `
        <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
          ${sprite('Tank', CHASSIS_TANK_SPRITE_COL[b.chassisId] ?? 0, 1)}
          <span class="rl-jade-title">P${b.playerNum} · ${resolveLocalizedText(c.name, lang)}</span>
          <span class="rl-stat" style="margin-left:auto;"><span class="rl-stat-lbl">${zh ? '船体' : 'HULL'}</span>${pips(b.hull, b.maxHull, 'hull')}</span>
          ${b.maxShield > 0 ? `<span class="rl-stat"><span class="rl-stat-lbl">${zh ? '护盾' : 'SH'}</span>${pips(b.maxShield, b.maxShield, 'shield')}</span>` : ''}
        </div>
        <div class="rl-row-list" style="margin-bottom:4px;">
          ${weaponRow(glyph(`gun_${b.mainGun}`, 1), mainGunLabel(b, lang), zh ? '主炮' : 'MAIN', resolveLocalizedText(gun.levels[b.mainLevel - 1], lang))}
          ${weaponRow(glyph(weaponGlyphKey(b.subWeapon), 1), subWeaponLabel(b, lang), zh ? '副武器' : 'SUB', resolveLocalizedText(getSubWeaponLevelText(b.subWeapon, b.subLevel), lang))}
        </div>
        <div class="rl-orange-bar"></div>
        <div class="rl-dossier-sec-title"><span>${zh ? '遗物' : 'RELICS'}</span><span class="rl-head-badge">${relics.length}</span></div>
        <div class="rl-row-list">${relics.map((r) => relicRowHtml(r, lang)).join('') || `<div class="rl-empty-slot">${zh ? '暂无遗物' : 'NONE'}</div>`}</div>
      `;
    })
    .join('<div class="rl-orange-bar" style="margin:8px 0;"></div>');
}

