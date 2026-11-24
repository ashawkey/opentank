import type { Lang } from '../../../../i18n';
import { ModApi, resolveLocalizedText } from '../../../modHost';
import { PROTOCOL_LEVELS } from '../content/affixes';
import { CHASSIS_LIST, getChassisDef } from '../content/chassis';
import { FLAG_MODULE_MAP, RELICS, getRelicDef } from '../content/relics';
import { WEAPON_MODS, getWeaponModDef } from '../content/weaponMods';
import { getSelectableNodeIds } from '../core/runDirector';
import { hydrateNativeSpriteIcons, spriteImgTag } from '../render/spriteIcons';
import {
  CHASSIS_TANK_SPRITE_COL,
  NODE_VISUALS,
  RARITY_COLORS,
  WEAPON_MOD_COOKIE_ICON,
  getLocalizedWeaponName,
} from '../render/visualRegistry';
import { isChassisUnlocked, loadMetaProfile } from '../systems/metaProgression';
import type { ChassisId, RunState, SectorNode } from '../types';
import { ensureRoguelikeStyles } from './styles';

export function buildConsoleStatusHtml(run: RunState, lang: Lang): string {
  const b = run.players['1'];
  const c = getChassisDef(b.chassisId);
  const wName = getLocalizedWeaponName(b.specialWeapon, lang);
  return `
    <div class="rl-status-strip">
      ${spriteImgTag('Tank', CHASSIS_TANK_SPRITE_COL[b.chassisId] ?? 0, 26)}
      <span class="rl-pill" style="color:${c.accentColor}">${resolveLocalizedText(c.name, lang)}</span>
      <span class="rl-pill" style="color:#4ade80">${lang === 'zh' ? '装甲' : 'HP'} ${b.armor}/${b.maxArmor}</span>
      <span class="rl-pill" style="color:#38bdf8">${lang === 'zh' ? '护盾' : 'SH'} ${b.shield}/${b.maxShield}</span>
      <span class="rl-pill" style="color:#fde047"><span class="rl-gold-coin"></span> ${run.gold}G</span>
      <span class="rl-pill" style="color:#fbbf24">${lang === 'zh' ? '基地' : 'BASE'} ${run.flagHp}/${run.flagMaxHp}</span>
      <span class="rl-pill" style="color:#e2e8f0">${wName} ×${b.specialAmmo}</span>
    </div>
  `;
}

/** Full-Screen Native Art Chassis Picker & Black-Box Codex */
export function openChassisPickerOverlay(
  api: ModApi,
  twoPlayers: boolean,
  onConfirm: (p1Chassis: ChassisId, p2Chassis: ChassisId, protocol: number) => void,
  onCancel: () => void
): void {
  ensureRoguelikeStyles();
  const lang = api.getLang();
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
        const selectedDef = getChassisDef(selectedChassis);
        const protoInfo = PROTOCOL_LEVELS[selectedProtocol] ?? PROTOCOL_LEVELS[0];
        const heroTitle =
          activeTab === 'codex'
            ? lang === 'zh'
              ? '黑匣子战备图鉴'
              : 'BLACK-BOX CODEX'
            : twoPlayers
              ? lang === 'zh'
                ? `铁血轮回 · 选择 P${pickingPlayer} 战车底盘`
                : `IRON PROTOCOL · SELECT P${pickingPlayer} CHASSIS`
              : lang === 'zh'
                ? '铁血轮回 · 战车整备'
                : 'IRON PROTOCOL · DEPLOYMENT';

        root.innerHTML = `
          <div class="rl-screen rl-bg-hiscore">
            <div class="rl-hero">
              <div class="rl-eyebrow">
                <span>${lang === 'zh' ? '三幕 12 层分支策略战役' : '3-ACT · 12-FLOOR STRATEGY DAG'}</span>
                <span>·</span>
                <span style="color:#fde047">${lang === 'zh' ? `黑匣子积分 ${meta.blackBoxPoints}` : `BLACK-BOX ${meta.blackBoxPoints}`}</span>
                <span>·</span>
                <span style="color:#86efac">${lang === 'zh' ? `通关 ${meta.runsWon}/${meta.runsPlayed}` : `WINS ${meta.runsWon}/${meta.runsPlayed}`}</span>
              </div>
              <h1 class="rl-hero-title">${heroTitle}</h1>
            </div>

            <div class="rl-stage-main">
              <div class="rl-gold-frame" style="flex:1;min-height:0;">
                <div class="rl-section-head">
                  <span class="rl-lavender-title">
                    ${activeTab === 'codex'
                      ? lang === 'zh' ? '武器模组与遗物档案馆' : 'WEAPON MODS & RELIC ARCHIVE'
                      : lang === 'zh' ? '选择主力战车底盘 (5 款特色职业)' : 'SELECT TANK CHASSIS (5 ARCHETYPES)'}
                  </span>
                  <div class="rl-tabs">
                    <button class="rl-tab${activeTab === 'deploy' ? ' active' : ''}" id="rl-cp-deploy">${lang === 'zh' ? '整备出击' : 'Deploy'}</button>
                    <button class="rl-tab${activeTab === 'codex' ? ' active' : ''}" id="rl-cp-codex">${lang === 'zh' ? '图鉴' : 'Codex'}</button>
                  </div>
                </div>
                <div class="rl-scroll" id="rl-cp-body"></div>
              </div>
            </div>

            <div class="rl-console-bar">
              <div style="display:flex;align-items:center;gap:8px;flex:1;min-width:0;">
                <button class="rl-btn" id="rl-chassis-cancel">${lang === 'zh' ? '← 返回标题' : '← Title'}</button>
                ${activeTab === 'deploy'
                  ? `<div class="rl-pill" style="border-color:rgba(192,132,252,0.5);color:#f3e8ff;flex:1;min-width:0;justify-content:space-between;font-size:13px;">
                      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                        <strong style="color:#fde047;">${lang === 'zh' ? '协议' : 'PROTO'} P${selectedProtocol}</strong>/${meta.maxProtocolUnlocked} · ${resolveLocalizedText(protoInfo.desc, lang)}
                      </span>
                      <span style="display:inline-flex;gap:5px;margin-left:8px;flex-shrink:0;">
                        <button class="rl-btn" style="padding:2px 9px;" id="rl-proto-dec" ${selectedProtocol <= 0 ? 'disabled' : ''}>−</button>
                        <button class="rl-btn" style="padding:2px 9px;" id="rl-proto-inc" ${selectedProtocol >= meta.maxProtocolUnlocked ? 'disabled' : ''}>+</button>
                      </span>
                    </div>`
                  : ''}
              </div>
              ${activeTab === 'deploy'
                ? `<div style="display:flex;gap:6px;flex-shrink:0;">
                    ${twoPlayers && pickingPlayer === 2 ? `<button class="rl-btn" id="rl-chassis-prev">${lang === 'zh' ? '重选 P1' : 'Back P1'}</button>` : ''}
                    <button class="rl-btn rl-btn-gold" id="rl-chassis-go">
                      ${twoPlayers && pickingPlayer === 1
                        ? lang === 'zh' ? '下一步：P2 底盘 →' : 'NEXT: P2 →'
                        : lang === 'zh' ? '部署出击 →' : 'DEPLOY →'}
                    </button>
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

        const body = root.querySelector('#rl-cp-body') as HTMLElement;

        if (activeTab === 'codex') {
          const discRelics = new Set(meta.discoveredRelics);
          const discMods = new Set(meta.discoveredMods);
          body.innerHTML = `
            <div class="rl-jade-title" style="margin-bottom:8px;">
              ${lang === 'zh' ? `武器模组 (${discMods.size}/${WEAPON_MODS.length})` : `Weapon Mods (${discMods.size}/${WEAPON_MODS.length})`}
            </div>
            <div class="rl-grid-3" style="margin-bottom:14px;">
              ${WEAPON_MODS.map((m) => {
                const seen = discMods.has(m.id);
                const col = RARITY_COLORS[m.rarity];
                const iconIdx = WEAPON_MOD_COOKIE_ICON[m.id] ?? 2;
                return `<div class="rl-card ${seen ? 'static-card' : 'locked-readable'}" style="border-color:${seen ? col.border : 'rgba(148,163,184,0.28)'};padding:10px;">
                  <div class="rl-card-top">
                    <div class="rl-icon-well" style="width:38px;height:38px;border-color:${seen ? col.border : 'rgba(148,163,184,0.28)'};">${spriteImgTag('Cookie', iconIdx, 26, seen ? '' : 'rl-sprite-mystery')}</div>
                    <div class="rl-card-title" style="font-size:13.5px;color:${seen ? col.text : '#94a3b8'}">${seen ? resolveLocalizedText(m.name, lang) : '???'}</div>
                  </div>
                  <div class="rl-card-desc" style="font-size:12px;color:${seen ? '#dbe4f0' : '#94a3b8'};">${seen ? resolveLocalizedText(m.descLv1, lang) : (lang === 'zh' ? '尚未在战局中发现' : 'Undiscovered')}</div>
                </div>`;
              }).join('')}
            </div>
            <div class="rl-orange-bar"></div>
            <div class="rl-lavender-title" style="margin:8px 0;">
              ${lang === 'zh' ? `遗物与战术核心 (${discRelics.size}/${RELICS.length})` : `Relics & Cores (${discRelics.size}/${RELICS.length})`}
            </div>
            <div class="rl-grid-3">
              ${RELICS.map((r) => {
                const seen = discRelics.has(r.id);
                const col = RARITY_COLORS[r.rarity];
                return `<div class="rl-card ${seen ? 'static-card' : 'locked-readable'}" style="border-color:${seen ? col.border : 'rgba(148,163,184,0.28)'};padding:10px;">
                  <div class="rl-card-top">
                    <div class="rl-icon-well" style="width:38px;height:38px;border-color:${seen ? col.border : 'rgba(148,163,184,0.28)'};">${spriteImgTag('Cookie', r.cookieIcon ?? 3, 26, seen ? '' : 'rl-sprite-mystery')}</div>
                    <div class="rl-card-title" style="font-size:13.5px;color:${seen ? col.text : '#94a3b8'}">${seen ? resolveLocalizedText(r.name, lang) : '???'}</div>
                  </div>
                  <div class="rl-card-desc" style="font-size:12px;color:${seen ? '#dbe4f0' : '#94a3b8'};">${seen ? resolveLocalizedText(r.description, lang) : (lang === 'zh' ? '尚未在战局中发现' : 'Undiscovered')}</div>
                </div>`;
              }).join('')}
            </div>
          `;
        } else {
          const grid = document.createElement('div');
          grid.className = 'rl-grid-2 rl-chassis-grid';
          grid.style.gap = '8px';
          for (const c of CHASSIS_LIST) {
            const unlocked = isChassisUnlocked(meta, c.id);
            const wLabel = getLocalizedWeaponName(c.startingWeapon, lang);
            const card = document.createElement('div');
            card.className = `rl-card${selectedChassis === c.id ? ' selected' : ''}${unlocked ? '' : ' locked-readable'}`;
            card.style.borderColor = selectedChassis === c.id ? '#fef08a' : unlocked ? `${c.accentColor}99` : 'rgba(148,163,184,0.35)';
            card.innerHTML = `
              <div class="rl-card-top">
                <div class="rl-icon-well" style="border-color:${unlocked ? c.accentColor : 'rgba(148,163,184,0.4)'};">
                  ${spriteImgTag('Tank', CHASSIS_TANK_SPRITE_COL[c.id] ?? 0, 34, unlocked ? '' : 'rl-sprite-mystery')}
                </div>
                <div style="flex:1;min-width:0;">
                  <div class="rl-card-title" style="color:${unlocked ? c.accentColor : '#cbd5e1'}">${resolveLocalizedText(c.name, lang)}</div>
                  <span class="rl-tag" style="background:rgba(255,255,255,0.1);color:${unlocked ? '#e2e8f0' : '#fbbf24'};margin-top:3px;">
                    ${unlocked ? resolveLocalizedText(c.title, lang) : (lang === 'zh' ? '🔒 未解锁底盘' : '🔒 LOCKED')}
                  </span>
                </div>
              </div>
              <div class="rl-card-desc">${resolveLocalizedText(c.description, lang)}</div>
              <div class="rl-card-desc" style="color:${unlocked ? '#fde047' : '#cbd5e1'};">★ ${resolveLocalizedText(c.passiveName, lang)}：${resolveLocalizedText(c.passiveDesc, lang)}</div>
              <div class="rl-card-meta" style="color:${unlocked ? '#94a3b8' : '#fbbf24'};">
                ${unlocked
                  ? `${lang === 'zh' ? '装甲' : 'HP'} ${c.baseArmor} · ${lang === 'zh' ? '护盾' : 'SH'} ${c.baseShield} · ${lang === 'zh' ? '初始特武' : 'Weapon'}：${wLabel}`
                  : resolveLocalizedText(c.unlockRequirement, lang)}
              </div>
            `;
            if (unlocked) {
              card.addEventListener('click', () => {
                api.engine.playSfx('Select');
                if (pickingPlayer === 1) p1Chassis = c.id;
                else p2Chassis = c.id;
                render();
              });
            }
            grid.appendChild(card);
          }

          // 6th balanced grid slot: Live Selected Chassis Briefing Panel (eliminates empty hole!)
          const startModIds = [...selectedDef.startingNormalMods, ...selectedDef.startingSpecialMods];
          const startMods = startModIds.map((id) => getWeaponModDef(id)).filter((m): m is NonNullable<typeof m> => Boolean(m));
          const startRelics = selectedDef.startingRelics.map((id) => getRelicDef(id)).filter((r): r is NonNullable<typeof r> => Boolean(r));
          const spdTxt = `${selectedDef.speedBonusPct >= 0 ? '+' : ''}${selectedDef.speedBonusPct}%`;
          const brief = document.createElement('div');
          brief.className = 'rl-card static-card';
          brief.style.borderColor = 'rgba(250, 204, 21, 0.65)';
          brief.style.background = 'linear-gradient(180deg, rgba(34, 30, 22, 0.88), rgba(14, 18, 28, 0.94))';
          brief.innerHTML = `
            <div class="rl-card-top">
              <div class="rl-icon-well" style="border-color:#fde047;">
                ${spriteImgTag('Tank', CHASSIS_TANK_SPRITE_COL[selectedDef.id] ?? 0, 36)}
              </div>
              <div style="flex:1;min-width:0;">
                <div class="rl-card-title" style="color:#fef08a;">
                  ${lang === 'zh' ? `出击简报 · ${resolveLocalizedText(selectedDef.name, lang)}` : `BRIEFING · ${resolveLocalizedText(selectedDef.name, lang)}`}
                </div>
                <span class="rl-tag" style="background:rgba(250,204,21,0.18);color:#fde047;margin-top:3px;">
                  ${lang === 'zh' ? `初始特武：${getLocalizedWeaponName(selectedDef.startingWeapon, lang)}` : `Weapon: ${getLocalizedWeaponName(selectedDef.startingWeapon, lang)}`}
                </span>
              </div>
            </div>
            <div class="rl-orange-bar" style="margin:2px 0;"></div>
            <div class="rl-card-desc">
              ${startMods.length > 0 ? `• ${lang === 'zh' ? '自带模组' : 'Starting Mods'}：<strong style="color:#7dd3fc">${startMods.map((m) => resolveLocalizedText(m.name, lang)).join('、')}</strong><br/>` : ''}
              ${startRelics.length > 0 ? `• ${lang === 'zh' ? '自带核心' : 'Starting Cores'}：<strong style="color:#c084fc">${startRelics.map((r) => resolveLocalizedText(r.name, lang)).join('、')}</strong><br/>` : ''}
              • ${lang === 'zh' ? '基础配置' : 'Base Stats'}：${lang === 'zh' ? '装甲' : 'HP'} <strong style="color:#4ade80">${selectedDef.baseArmor}</strong> / ${lang === 'zh' ? '护盾' : 'SH'} <strong style="color:#38bdf8">${selectedDef.baseShield}</strong> / ${lang === 'zh' ? '机动' : 'SPD'} <strong>${spdTxt}</strong>
            </div>
            <div class="rl-card-meta" style="color:#86efac;">
              ${lang === 'zh'
                ? `累计击毁 ${meta.totalKills} 敌 · 已发现 ${meta.discoveredRelics.length}/${RELICS.length} 遗物`
                : `Total Kills ${meta.totalKills} · ${meta.discoveredRelics.length}/${RELICS.length} Relics`}
            </div>
          `;
          grid.appendChild(brief);
          body.appendChild(grid);
        }

        hydrateNativeSpriteIcons(root);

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

/** Full-Screen Native Art Split-Pane 12-Floor DAG Sector Map + Live Command Dossier */
export function openSectorMapOverlay(
  api: ModApi,
  run: RunState,
  onSelectNode: (node: SectorNode) => void,
  onReturnTitle?: () => void
): void {
  ensureRoguelikeStyles();
  const lang = api.getLang();
  let activeTab: 'map' | 'loadout' = 'map';

  const actBgClass =
    run.act % 3 === 1 ? 'rl-bg-act1' : run.act % 3 === 2 ? 'rl-bg-act2' : 'rl-bg-act3';

  api.ui.openOverlay(
    'sector_map',
    (root, close) => {
      const render = () => {
        const map = run.sectorMap;
        const selectable = new Set(getSelectableNodeIds(run));
        const actTitle =
          run.act <= 3
            ? lang === 'zh'
              ? `第 ${run.act} 战区 · 战术推进路线图`
              : `ACT ${run.act} · TACTICAL SECTOR MAP`
            : lang === 'zh'
              ? `无尽深渊 · 第 ${run.act} 战区`
              : `ENDLESS ABYSS · ACT ${run.act}`;

        root.innerHTML = `
          <div class="rl-screen ${actBgClass}">
            <div class="rl-hero">
              <div class="rl-eyebrow">
                <span>${lang === 'zh' ? `协议难度 P${run.protocol}` : `PROTOCOL P${run.protocol}`}</span>
                <span>·</span>
                <span>${lang === 'zh' ? `已攻克 ${run.stats.floorsCleared} 层` : `${run.stats.floorsCleared} FLOORS CLEARED`}</span>
                <span>·</span>
                <span>${lang === 'zh' ? `击毁 ${run.stats.kills} 敌` : `${run.stats.kills} KILLS`}</span>
              </div>
              <h1 class="rl-hero-title">${actTitle}</h1>
            </div>

            <div class="rl-stage-main" id="rl-sector-main"></div>

            <div class="rl-console-bar">
              ${buildConsoleStatusHtml(run, lang)}
              <div style="display:flex;gap:6px;flex-shrink:0;">
                <button class="rl-tab${activeTab === 'map' ? ' active' : ''}" id="rl-tab-map">${lang === 'zh' ? '路线图' : 'Map'}</button>
                <button class="rl-tab${activeTab === 'loadout' ? ' active' : ''}" id="rl-tab-loadout">${lang === 'zh' ? '完整配装' : 'Loadout'}</button>
                ${onReturnTitle
                  ? `<button class="rl-btn" id="rl-map-title">${lang === 'zh' ? '主菜单' : 'Title'}</button>`
                  : ''}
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
          close();
          onReturnTitle?.();
        });

        const main = root.querySelector('#rl-sector-main') as HTMLElement;

        if (activeTab === 'loadout') {
          main.innerHTML = `
            <div class="rl-gold-frame" style="flex:1;min-height:0;">
              <div class="rl-section-head">
                <span class="rl-lavender-title">${lang === 'zh' ? '主力战车配装清单' : 'TANK LOADOUT & RELICS'}</span>
              </div>
              <div class="rl-scroll" id="rl-loadout-scroll"></div>
            </div>
          `;
          renderLoadoutInspector(main.querySelector('#rl-loadout-scroll') as HTMLElement, run, lang, api.engine.twoPlayerMode);
          hydrateNativeSpriteIcons(root);
          return;
        }

        if (!map) return;

        // Split Pane: Left = Spacious 12-Floor DAG Map, Right = Readable Command Dossier & Legend
        main.innerHTML = `
          <div class="rl-map-split">
            <div class="rl-gold-frame" style="min-height:0;">
              <div class="rl-section-head">
                <span class="rl-lavender-title">${lang === 'zh' ? '战区节点网络 (点击闪光节点出击)' : 'SECTOR DAG (SELECT GLOWING NODE)'}</span>
              </div>
              <div class="rl-map-viewport" id="rl-map-vp"></div>
            </div>
            <div class="rl-gold-frame" style="min-height:0;">
              <div class="rl-section-head">
                <span class="rl-jade-title">${lang === 'zh' ? '战备速览' : 'COMMAND DOSSIER'}</span>
              </div>
              <div class="rl-scroll rl-dossier-pane" id="rl-dossier-pane"></div>
            </div>
          </div>
        `;

        const vp = main.querySelector('#rl-map-vp') as HTMLElement;
        const canvas = document.createElement('div');
        canvas.className = 'rl-map-canvas';

        const H = 680;
        const padTop = 46;
        const padBot = 40;
        const stepY = (H - padTop - padBot) / (map.floors - 1);
        // Exact horizontal percentage positions for columns 0..4 (keeps left margin clear for F1..BOSS labels)
        const colPct = (c: number) => 16 + c * 18;
        const floorY = (f: number) => Math.round(H - padBot - f * stepY);

        // SVG WITHOUT viewBox aspect-ratio squashing: percentage x1/x2 + exact pixel y1/y2 guarantees
        // 100% center-to-center alignment with every HTML node at EVERY viewport size!
        const svgNS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(svgNS, 'svg');
        svg.setAttribute('class', 'rl-map-svg');
        svg.setAttribute('width', '100%');
        svg.setAttribute('height', String(H));

        const nodeById = new Map(map.nodes.map((n) => [n.id, n]));

        for (const n of map.nodes) {
          const x1 = `${colPct(n.col)}%`;
          const y1 = String(floorY(n.floor));
          for (const nid of n.nextIds) {
            const next = nodeById.get(nid);
            if (!next) continue;
            const x2 = `${colPct(next.col)}%`;
            const y2 = String(floorY(next.floor));
            const line = document.createElementNS(svgNS, 'line');
            line.setAttribute('x1', x1);
            line.setAttribute('y1', y1);
            line.setAttribute('x2', x2);
            line.setAttribute('y2', y2);
            const highlight = n.id === run.lastCompletedNodeId && selectable.has(next.id);
            const traversed = n.visited && next.visited;
            line.setAttribute(
              'stroke',
              highlight ? '#fde047' : traversed ? '#4ade80' : 'rgba(148, 163, 184, 0.42)'
            );
            line.setAttribute('stroke-width', highlight || traversed ? '3' : '2');
            line.setAttribute('stroke-linecap', 'round');
            if (!highlight && !traversed) line.setAttribute('stroke-dasharray', '5 5');
            svg.appendChild(line);
          }
        }
        canvas.appendChild(svg);

        for (let f = 0; f < map.floors; f++) {
          const lbl = document.createElement('div');
          lbl.className = 'rl-map-floor-lbl';
          lbl.style.top = `${floorY(f)}px`;
          lbl.textContent = f === map.floors - 1 ? 'BOSS' : `F${f + 1}`;
          canvas.appendChild(lbl);
        }

        let scrollTargetY = H;
        for (const n of map.nodes) {
          const vis = NODE_VISUALS[n.type];
          const isSel = selectable.has(n.id);
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `rl-map-node${n.visited ? ' visited' : ''}${isSel ? ' selectable' : ''}${n.type === 'boss' ? ' boss-node' : ''}`;
          btn.style.left = `${colPct(n.col)}%`;
          btn.style.top = `${floorY(n.floor)}px`;
          btn.style.color = vis.color;
          btn.textContent = vis.icon;
          btn.title = `${lang === 'zh' ? vis.labelZh : vis.labelEn} (F${n.floor + 1})`;
          if (isSel) {
            scrollTargetY = Math.min(scrollTargetY, floorY(n.floor));
            btn.addEventListener('click', () => {
              api.engine.playSfx('Select');
              close();
              onSelectNode(n);
            });
          }
          canvas.appendChild(btn);
        }

        vp.appendChild(canvas);

        // Populate Right Command Dossier with large, crisp typography & complete tactical overview
        const dossier = main.querySelector('#rl-dossier-pane') as HTMLElement;
        const p1 = run.players['1'];
        const relicEntries = Object.entries(p1.relics).filter(([, s]) => s > 0);
        const relicChips = relicEntries
          .map(([id, s]) => {
            const def = getRelicDef(id);
            if (!def) return '';
            const col = RARITY_COLORS[def.rarity];
            return `<span class="rl-relic-tile" title="${resolveLocalizedText(def.name, lang)}：${resolveLocalizedText(def.description, lang)}" style="border-color:${col.border};">
              ${spriteImgTag('Cookie', def.cookieIcon ?? 3, 24)}
              <span style="font-size:12px;font-weight:700;color:${col.text};">${resolveLocalizedText(def.name, lang)}${s > 1 ? ` ×${s}` : ''}</span>
            </span>`;
          })
          .join('');

        const modRows = [
          ...p1.normalMods.map((m) => ({ m, slotLabel: lang === 'zh' ? '主炮' : 'NRM' })),
          ...p1.specialMods.map((m) => ({ m, slotLabel: lang === 'zh' ? '特武' : 'SPC' })),
        ]
          .map(({ m, slotLabel }) => {
            const d = getWeaponModDef(m.id);
            if (!d) return '';
            return `<div class="rl-dossier-mod-row">
              ${spriteImgTag('Cookie', WEAPON_MOD_COOKIE_ICON[d.id] ?? 2, 22)}
              <span style="color:${m.upgraded ? '#fde047' : '#f1f5f9'};font-weight:700;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                ${resolveLocalizedText(d.name, lang)}${m.upgraded ? ' +' : ''}
              </span>
              <span class="rl-tag" style="background:rgba(255,255,255,0.08);color:#94a3b8;">${slotLabel}</span>
            </div>`;
          })
          .join('');

        const flagModHtml =
          run.flagModules.length > 0
            ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">
                ${run.flagModules
                  .map((id) => {
                    const fm = FLAG_MODULE_MAP[id];
                    return fm
                      ? `<span class="rl-pill" style="color:#fde047;font-size:12px;">${spriteImgTag('Flag', 0, 16)} ${resolveLocalizedText(fm.name, lang)}</span>`
                      : '';
                  })
                  .join('')}
              </div>`
            : '';

        const legendHtml = (['skirmish', 'elite', 'blitz', 'vault', 'event', 'depot', 'shop', 'boss'] as const)
          .map((t) => {
            const v = NODE_VISUALS[t];
            return `<div class="rl-legend-item">
              <span class="rl-legend-dot" style="color:${v.color};border-color:${v.color}66;">${v.icon}</span>
              <span>${lang === 'zh' ? v.labelZh : v.labelEn}</span>
            </div>`;
          })
          .join('');

        dossier.innerHTML = `
          <div class="rl-dossier-stat-grid">
            <div class="rl-dossier-stat">
              <span>${lang === 'zh' ? '战车装甲' : 'Armor'}</span>
              <strong style="color:#4ade80;">${p1.armor}/${p1.maxArmor}</strong>
            </div>
            <div class="rl-dossier-stat">
              <span>${lang === 'zh' ? '能量护盾' : 'Shield'}</span>
              <strong style="color:#38bdf8;">${p1.shield}/${p1.maxShield}</strong>
            </div>
            <div class="rl-dossier-stat">
              <span>${lang === 'zh' ? '基地耐久' : 'Base HP'}</span>
              <strong style="color:#fbbf24;">${run.flagHp}/${run.flagMaxHp}</strong>
            </div>
            <div class="rl-dossier-stat">
              <span>${lang === 'zh' ? '主力特武' : 'Special'}</span>
              <strong style="color:#fde047;">${getLocalizedWeaponName(p1.specialWeapon, lang)}</strong>
            </div>
          </div>
          ${flagModHtml}

          <div class="rl-orange-bar"></div>
          <div class="rl-dossier-sec-title" style="color:#fde047;">
            <span>${lang === 'zh' ? '已装武器模组' : 'Installed Mods'}</span>
            <span style="font-size:12px;color:#94a3b8;">${lang === 'zh' ? `主${p1.normalMods.length}/${p1.normalSlotsMax} · 特${p1.specialMods.length}/${p1.specialSlotsMax}` : `${p1.normalMods.length}/${p1.normalSlotsMax} · ${p1.specialMods.length}/${p1.specialSlotsMax}`}</span>
          </div>
          <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:10px;">
            ${modRows || `<div style="font-size:13px;color:#64748b;padding:4px 2px;">${lang === 'zh' ? '暂未安装模组' : 'No mods installed'}</div>`}
          </div>

          <div class="rl-orange-bar"></div>
          <div class="rl-dossier-sec-title" style="color:#7dd3fc;">
            <span>${lang === 'zh' ? '遗物与战术核心' : 'Relics & Cores'}</span>
            <span style="font-size:12px;color:#94a3b8;">${relicEntries.length}</span>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;">
            ${relicChips || `<div style="font-size:13px;color:#64748b;">-</div>`}
          </div>

          <div class="rl-orange-bar"></div>
          <div class="rl-dossier-sec-title" style="color:#cbd5e1;">
            <span>${lang === 'zh' ? '节点图例' : 'NODE LEGEND'}</span>
          </div>
          <div class="rl-grid-2" style="gap:6px;">${legendHtml}</div>
        `;

        hydrateNativeSpriteIcons(root);

        requestAnimationFrame(() => {
          vp.scrollTop = Math.max(0, scrollTargetY - 150);
        });
      };

      render();
    },
    { pauseGame: true, fullscreen: true }
  );
}

function renderLoadoutInspector(
  container: HTMLElement,
  run: RunState,
  lang: Lang,
  twoPlayers: boolean
): void {
  const players = twoPlayers ? ([run.players['1'], run.players['2']] as const) : ([run.players['1']] as const);

  const blocks = players.map((b) => {
    const c = getChassisDef(b.chassisId);
    const renderModList = (title: string, mods: typeof b.normalMods, maxSlots: number) => {
      const items = mods
        .map((m) => {
          const def = getWeaponModDef(m.id);
          if (!def) return '';
          const col = RARITY_COLORS[def.rarity];
          return `
            <div class="rl-card static-card" style="border-color:${col.border};padding:10px;">
              <div class="rl-card-top">
                <div class="rl-icon-well" style="width:38px;height:38px;border-color:${col.border};">${spriteImgTag('Cookie', WEAPON_MOD_COOKIE_ICON[def.id] ?? 2, 26)}</div>
                <div class="rl-card-title" style="color:${m.upgraded ? '#fde047' : col.text};font-size:14px;">
                  ${resolveLocalizedText(def.name, lang)}${m.upgraded ? ' +' : ''}
                </div>
              </div>
              <div class="rl-card-desc" style="font-size:12.5px;">${resolveLocalizedText(m.upgraded ? def.descLv2 : def.descLv1, lang)}</div>
            </div>
          `;
        })
        .join('');
      const empties = Array.from({ length: Math.max(0, maxSlots - mods.length) })
        .map(() => `<div class="rl-empty-slot">+ ${lang === 'zh' ? '空模组槽' : 'Empty Slot'}</div>`)
        .join('');
      return `
        <div style="margin-bottom:12px;">
          <div style="font-size:14px;font-weight:800;color:#fde047;margin-bottom:7px;">${title} (${mods.length}/${maxSlots})</div>
          <div class="rl-grid-3">${items}${empties}</div>
        </div>
      `;
    };

    const relicHtml = Object.entries(b.relics)
      .filter(([, s]) => s > 0)
      .map(([id, stacks]) => {
        const def = getRelicDef(id);
        if (!def) return '';
        const col = RARITY_COLORS[def.rarity];
        return `
          <div class="rl-card static-card" style="border-color:${col.border};padding:10px;">
            <div class="rl-card-top">
              <div class="rl-icon-well" style="width:38px;height:38px;border-color:${col.border};">${spriteImgTag('Cookie', def.cookieIcon ?? 3, 26)}</div>
              <div class="rl-card-title" style="color:${col.text};font-size:14px;">
                ${resolveLocalizedText(def.name, lang)}${stacks > 1 ? ` ×${stacks}` : ''}
              </div>
            </div>
            <div class="rl-card-desc" style="font-size:12.5px;">${resolveLocalizedText(def.description, lang)}</div>
          </div>
        `;
      })
      .join('');

    return `
      <div style="margin-bottom:14px;">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">
          ${spriteImgTag('Tank', CHASSIS_TANK_SPRITE_COL[b.chassisId] ?? 0, 32)}
          <span class="rl-jade-title" style="font-size:16px;">P${b.playerNum} · ${resolveLocalizedText(c.name, lang)}</span>
        </div>
        ${renderModList(lang === 'zh' ? '主炮模组槽（常规主炮）' : 'Normal Cannon Mod Slots', b.normalMods, b.normalSlotsMax)}
        ${renderModList(
          lang === 'zh'
            ? `特武模组槽（${getLocalizedWeaponName(b.specialWeapon, lang)}）`
            : `Special Mod Slots (${getLocalizedWeaponName(b.specialWeapon, lang)})`,
          b.specialMods,
          b.specialSlotsMax
        )}
        <div style="font-size:14px;font-weight:800;color:#7dd3fc;margin-bottom:7px;">
          ${lang === 'zh' ? '已持有遗物与核心芯片' : 'Relics & Aux Cores'} (${Object.keys(b.relics).length})
        </div>
        <div class="rl-grid-3">${relicHtml || `<div class="rl-empty-slot">${lang === 'zh' ? '暂无遗物' : 'None'}</div>`}</div>
      </div>
    `;
  });

  const flagHtml = run.flagModules
    .map((id) => {
      const fm = FLAG_MODULE_MAP[id];
      return fm
        ? `<span class="rl-pill" style="color:#fde047;font-size:13px;">${spriteImgTag('Flag', 0, 20)} ${resolveLocalizedText(fm.name, lang)}</span>`
        : '';
    })
    .join('');

  container.innerHTML = `
    ${blocks.join('<div class="rl-orange-bar"></div>')}
    ${flagHtml ? `<div class="rl-orange-bar"></div><div style="font-size:14px;font-weight:800;color:#fbbf24;margin:8px 0 6px;">${lang === 'zh' ? '基地防御模块' : 'Base Defense Modules'}</div><div style="display:flex;flex-wrap:wrap;gap:8px;">${flagHtml}</div>` : ''}
  `;
}
