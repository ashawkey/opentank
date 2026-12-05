/**
 * All out-of-battle Iron Protocol screens, rendered from RunState (single source of truth) and
 * acting only through `CoopFlow.dispatch()`. Works the same for solo, local 2P and online 2P:
 * - The screen shows the *acting* player's own reward / shop / depot / event (P1 then P2 locally;
 *   the local seat online) and a party strip with each player's progress.
 * - The sector map is shared; online it shows both players' votes and advances on agreement.
 */
import type { Lang } from '../../../../i18n';
import { ModApi, resolveLocalizedText } from '../../../modHost';
import { PROTOCOL_LEVELS } from '../content/affixes';
import { BOSS_LIST, getBossSpec } from '../content/bosses';
import { getBriefingOption } from '../content/briefings';
import { getVaultVariant } from '../content/vaults';
import { CHASSIS_LIST, getChassisDef } from '../content/chassis';
import { FIELD_EVENT_MAP } from '../content/events';
import { getChainDefByFollowUp, pendingChains } from '../content/events/chains';
import { RELICS, getRelicDef } from '../content/relics';
import { MAIN_GUNS, SUB_WEAPONS, getMainGunDef, getSubWeaponLevelText } from '../content/weapons';
import { ACT_LAW_MAP } from '../content/actLaws';
import { getActiveMarket, getMarketVariant } from '../content/markets';
import { CoopFlow, DRAFT_SKIP_GOLD, getDepotRepairAmount, isHeldPhase } from '../core/coopFlow';
import { getSelectableNodeIds } from '../core/runDirector';
import { CHASSIS_TANK_SPRITE_COL, NODE_VISUALS, getLocalizedWeaponName } from '../render/visualRegistry';
import { formatSeedCode, getMenu, getPlayerBuild, getWeaponLevel, maxAmmoFor, runPlayerNums, totalGold } from '../state';
import { DEPOT_BASE_REPAIR, DEPOT_SUPPLY_GOLD, describeDepotChoice, getDepotChoices } from '../systems/depotSystem';
import { canRerollShopStock, getEventChoiceBlock } from '../systems/lootSystem';
import {
  formatChassisUnlockProgress,
  formatUnlockLabel,
  isChassisUnlocked,
  loadMetaProfile,
  recordRunCompletion,
  resetMetaForDebug,
  spendBlackBoxPoints,
  unlockAllMetaForDebug,
} from '../systems/metaProgression';
import type { ChassisId, DepotChoiceId, RelicDef, RoguelikeMetaProfile, RunState } from '../types';
import {
  MAP_PAD_BOT,
  MAP_PAD_TOP,
  MAP_ROW,
  MAP_W,
  buildConsoleStatusHtml,
  drawMapLines,
  mainGunLabel,
  mainReloadLabel,
  moveSpeedLabel,
  mapColX,
  ownedRelics,
  relicChipHtml,
  relicRowHtml,
  renderLoadoutInspector,
  subWeaponLabel,
} from './chassisAndMapUi';
import { EVENT_ART, OfferTone, offerCardHtml, offerIconHtml } from './intermissionUi';
import { KeyNav } from './keyNav';
import { bmp, coin, escapeAttr, glyph, nodeSprite, pips, sprite, weaponGlyphKey } from './pixelUi';
import { ensureRoguelikeStyles } from './styles';

const OVERLAY_ID = 'run_screen';

/** Purely local view state (tabs, scroll, selections that are not decisions) */
interface LocalView {
  mapTab: 'map' | 'loadout';
  chassisTab: 'deploy' | 'codex';
  chassisSel: Record<'1' | '2', ChassisId>;
  protocol: number;
  /** Lets a finished player browse their partner's shop/reward while waiting (read-only) */
  peek: 1 | 2 | null;
  summaryRecorded: { key: string; unlocks: string[]; points: number } | null;
  lineTimer: ReturnType<typeof setInterval> | null;
  lastKey: string;
}

/** Retro cheat codes on the chassis screen (only letters outside WASD / U / J / digits to avoid KeyNav conflicts) */
const DEBUG_CODE_UNLOCK = 'ironbox';
const DEBUG_CODE_RESET = 'ironzero';

export class RunScreens {
  private root: HTMLElement | null = null;
  private view: LocalView = {
    mapTab: 'map',
    chassisTab: 'deploy',
    chassisSel: { '1': 'vanguard', '2': 'bastion' },
    protocol: 0,
    peek: null,
    summaryRecorded: null,
    lineTimer: null,
    lastKey: '',
  };

  /** Retro cheat-code key buffer (active only on chassis_pick) */
  private cheatBuf = '';
  private cheatListening = false;

  /** Keyboard / gamepad focus navigation over the current screen */
  private readonly nav = new KeyNav(
    () => this.sfx('Select'),
    (el) => this.onNavFocus(el)
  );

  constructor(private readonly api: ModApi, private readonly flow: CoopFlow) {}

  private get lang(): Lang {
    return this.api.getLang();
  }

  /** Show / refresh / hide the overlay to match the current run phase */
  sync(): void {
    if (typeof document === 'undefined') return;
    const run = this.flow.run;
    const held = this.api.engine.simulationHeld;
    const menu = held && run.active && isHeldPhase(run.phase);
    const waitingForHost = !this.flow.isHost && held && !menu;
    if (!menu && !waitingForHost) {
      this.close();
      return;
    }
    ensureRoguelikeStyles();
    if (!this.root || !this.root.isConnected) {
      this.root = null;
      this.api.ui.openOverlay(
        OVERLAY_ID,
        (root) => {
          this.root = root;
        },
        { pauseGame: true, fullscreen: true }
      );
    }
    // Reset transient view state when the phase changes
    const key = `${run.phase}:${run.act}:${run.currentNodeId}`;
    if (key !== this.view.lastKey) {
      this.view.lastKey = key;
      this.view.peek = null;
      this.view.mapTab = 'map';
    }
    this.nav.attach(this.root!);
    this.attachCheatListener();
    this.render(waitingForHost);
    this.nav.refresh(`${key}:${this.flow.actingPlayer()}:${this.view.peek}:${waitingForHost}`);
  }

  close(): void {
    this.stopLineTimer();
    this.detachCheatListener();
    this.nav.detach();
    if (this.root) {
      this.api.ui.closeOverlay(OVERLAY_ID);
      this.root = null;
    }
  }

  private attachCheatListener(): void {
    if (this.cheatListening || typeof window === 'undefined') return;
    this.cheatListening = true;
    this.cheatBuf = '';
    window.addEventListener('keydown', this.onCheatKeyDown);
  }

  private detachCheatListener(): void {
    if (!this.cheatListening || typeof window === 'undefined') return;
    this.cheatListening = false;
    this.cheatBuf = '';
    window.removeEventListener('keydown', this.onCheatKeyDown);
  }

  private onCheatKeyDown = (e: KeyboardEvent): void => {
    if (this.flow.run.phase !== 'chassis_pick') return;
    if (e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
    if ((e.target as Element | null)?.closest?.('input, textarea, select')) return;
    const ch = e.key.length === 1 ? e.key.toLowerCase() : '';
    if (ch < 'a' || ch > 'z') return;
    this.cheatBuf = (this.cheatBuf + ch).slice(-12);
    if (this.cheatBuf.endsWith(DEBUG_CODE_UNLOCK)) {
      this.cheatBuf = '';
      unlockAllMetaForDebug();
      this.sfx('Reware');
      this.sync();
    } else if (this.cheatBuf.endsWith(DEBUG_CODE_RESET)) {
      this.cheatBuf = '';
      resetMetaForDebug();
      this.view.chassisSel = { '1': 'vanguard', '2': 'bastion' };
      this.view.protocol = 0;
      this.sfx('Select');
      this.sync();
    }
  };

  /** Arrow-key / D-pad focus on a chassis card updates the right-hand dossier live */
  private onNavFocus(el: HTMLElement): void {
    const run = this.flow.run;
    if (run.phase !== 'chassis_pick' || this.view.chassisTab !== 'deploy') return;
    const id = el.dataset.chassis as ChassisId | undefined;
    if (!id) return;
    const meta = loadMetaProfile();
    if (!isChassisUnlocked(meta, id)) return;
    const myKey = this.flow.actingPlayer() === 2 ? '2' : '1';
    if (this.view.chassisSel[myKey] === id) return;
    this.view.chassisSel[myKey] = id;
    this.sync();
  }

  private stopLineTimer(): void {
    if (this.view.lineTimer) clearInterval(this.view.lineTimer);
    this.view.lineTimer = null;
  }

  private render(waitingForHost: boolean): void {
    const root = this.root;
    if (!root) return;
    this.stopLineTimer();
    const run = this.flow.run;
    if (waitingForHost) {
      root.innerHTML = this.waitingScreen();
      return;
    }
    switch (run.phase) {
      case 'chassis_pick':
        return this.renderChassis(root, run);
      case 'briefing':
        return this.renderBriefing(root, run);
      case 'sector_map':
        return this.renderMap(root, run);
      case 'reward_draft':
      case 'boss_reward':
        return this.renderDraft(root, run);
      case 'shop':
        return this.renderShop(root, run);
      case 'depot':
        return this.renderDepot(root, run);
      case 'event':
        return this.renderEvent(root, run);
      case 'victory':
      case 'defeat':
        return this.renderSummary(root, run);
    }
  }

  // ---------------------------------------------------------------- shared pieces

  private sfx(name: string): void {
    this.api.engine.playSfx(name);
  }

  private bind(root: HTMLElement, sel: string, fn: () => void): void {
    root.querySelectorAll<HTMLElement>(sel).forEach((el) => el.addEventListener('click', fn));
  }

  /** "P1 ✓  P2 …" progress pills for co-op phases */
  private partyStrip(run: RunState): string {
    if (run.playerCount !== 2) return '';
    const zh = this.lang === 'zh';
    const acting = this.flow.actingPlayer();
    return `<div class="rl-party">${runPlayerNums(run)
      .map((pn) => {
        const m = getMenu(run, pn);
        const you = this.flow.online && pn === acting ? (zh ? '（你）' : ' (YOU)') : '';
        const state = m.done ? (run.phase === 'sector_map' ? (zh ? '已选定' : 'VOTED') : zh ? '已完成' : 'READY') : pn === acting && this.flow.canAct() ? (zh ? '选择中' : 'CHOOSING') : zh ? '等待中' : 'WAITING';
        return `<span class="rl-party-pill p${pn}${m.done ? ' done' : ''}">${bmp(`P${pn}`, 'Text2')}<span>${you}${state}</span></span>`;
      })
      .join('')}</div>`;
  }

  /** Banner shown on a finished player's screen while the partner is still choosing */
  private waitBanner(run: RunState): string {
    if (run.playerCount !== 2 || this.flow.canAct()) return '';
    const zh = this.lang === 'zh';
    const left = this.flow.waitingOn();
    if (left.length === 0) return '';
    return `<div class="rl-wait-banner">${zh ? `等待 P${left.join('/P')} 完成选择…` : `Waiting for P${left.join('/P')}…`}</div>`;
  }

  /** Which player's personal screen to show (acting player, or the one being peeked at) */
  private shownPlayer(): 1 | 2 {
    return this.view.peek ?? this.flow.actingPlayer();
  }

  private peekTabs(run: RunState): string {
    if (run.playerCount !== 2) return '';
    const shown = this.shownPlayer();
    return `<div class="rl-tabs">${runPlayerNums(run)
      .map((pn) => `<button class="rl-tab${shown === pn ? ' active' : ''}" data-peek="${pn}">P${pn}</button>`)
      .join('')}</div>`;
  }

  private bindPeek(root: HTMLElement): void {
    root.querySelectorAll<HTMLElement>('[data-peek]').forEach((el) =>
      el.addEventListener('click', () => {
        const pn = Number(el.dataset.peek) as 1 | 2;
        this.view.peek = pn === this.flow.actingPlayer() ? null : pn;
        this.sfx('Select');
        this.sync();
      })
    );
  }

  /** The shown player's screen is interactive only if it is the acting seat and not finished */
  private interactive(): boolean {
    return this.view.peek === null && this.flow.canAct();
  }

  private screen(bg: string, eyebrow: string, title: string, titleCls: string, body: string, consoleRight: string, run: RunState): string {
    return `
      <div class="rl-screen ${bg}">
        <div class="rl-hero">
          <div class="rl-eyebrow">${eyebrow}</div>
          <h1 class="rl-hero-title ${titleCls}">${title}</h1>
        </div>
        ${this.partyStrip(run)}
        <div class="rl-stage-main">${body}</div>
        <div class="rl-console-bar">
          ${buildConsoleStatusHtml(run, this.lang, this.shownPlayer())}
          <div style="display:flex;gap:4px;flex-shrink:0;">${consoleRight}</div>
        </div>
      </div>`;
  }

  private waitingScreen(): string {
    const zh = this.lang === 'zh';
    return `
      <div class="rl-screen rl-bg-title">
        <div class="rl-hero"><h1 class="rl-hero-title">${zh ? '铁血轮回' : 'IRON PROTOCOL'}</h1></div>
        <div class="rl-stage-main rl-center" style="align-items:center;">
          <div class="rl-panel" style="padding:12px 20px;">
            <div class="rl-gold-title" style="text-align:center;">${zh ? '正在同步主机数据…' : 'Syncing with host…'}</div>
          </div>
        </div>
      </div>`;
  }

  // ---------------------------------------------------------------- chassis pick

  private renderChassis(root: HTMLElement, run: RunState): void {
    const prevListScroll = root.querySelector<HTMLElement>('.rl-chassis-list')?.scrollTop ?? 0;
    const prevCodexScroll = root.querySelector<HTMLElement>('.rl-scroll')?.scrollTop ?? 0;
    const zh = this.lang === 'zh';
    const lang = this.lang;
    const meta = loadMetaProfile();
    const acting = this.flow.actingPlayer();
    const myKey = acting === 2 ? '2' : '1';
    const myMenu = getMenu(run, acting);
    const canAct = this.flow.canAct();
    const selId = this.view.chassisSel[myKey];
    const sel = getChassisDef(selId);
    const allPicked = this.flow.waitingOn().length === 0;
    const viewingDifferent = myMenu.done && myMenu.chassis !== selId;
    // Protocol & deploy are P1's call (P1 is the host online)
    const canDeploy = acting === 1 && allPicked && !viewingDifferent && (this.flow.isHost || !this.flow.online);
    const protoInfo = PROTOCOL_LEVELS[this.view.protocol] ?? PROTOCOL_LEVELS[0];

    const clearBadge = (id: ChassisId): string => {
      const best = meta.chassisBestProtocol?.[id];
      if (best === undefined) return '';
      const tier = best >= 8 ? 'gold' : best >= 4 ? 'silver' : 'bronze';
      const icon = best >= 8 ? '♛' : '★';
      const tip = zh ? `最高通关协议：P${best}` : `Highest cleared: P${best}`;
      return `<span class="rl-clear-badge ${tier}" data-tip="${escapeAttr(tip)}">${icon} P${best}</span>`;
    };

    let body: string;
    if (this.view.chassisTab === 'codex') {
      body = this.codexBody(meta);
    } else {
      const takenBy = (id: ChassisId) =>
        runPlayerNums(run)
          .filter((pn) => getMenu(run, pn).chassis === id)
          .map((pn) => `<span class="rl-pbadge p${pn}">P${pn}</span>`)
          .join('');
      const list = CHASSIS_LIST.map((c) => {
        const unlocked = isChassisUnlocked(meta, c.id);
        const hidden = Boolean(c.secret && !unlocked);
        const isSel = selId === c.id;
        const progress = !unlocked && !hidden ? formatChassisUnlockProgress(meta, c.id, lang) : null;
        const titleText = hidden ? '???' : `${resolveLocalizedText(c.name, lang)} ${clearBadge(c.id)} ${takenBy(c.id)}`;
        const descText = unlocked
          ? resolveLocalizedText(c.title, lang)
          : hidden
            ? '???'
            : `${resolveLocalizedText(c.unlockRequirement, lang)}${progress ? ` (${progress})` : ''}`;
        return `<div class="rl-card ${isSel ? 'selected' : 't-silver'}${unlocked ? '' : ' locked-readable'}" data-chassis="${c.id}">
          ${sprite('Tank', CHASSIS_TANK_SPRITE_COL[c.id] ?? 0, 1, unlocked ? '' : 'rl-sprite-mystery')}
          <div class="rl-card-head">
            <span class="rl-card-title" style="color:${unlocked ? c.accentColor : '#8a8270'}">${titleText}</span>
            <span class="rl-row-desc">${descText}</span>
          </div>
          <span class="rl-stat" style="flex-direction:column;align-items:flex-end;gap:1px;">
            ${hidden ? '' : pips(c.baseHull, c.baseHull, 'hull')}
            ${!hidden && c.baseShield > 0 ? pips(c.baseShield, c.baseShield, 'shield') : ''}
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
                <span class="rl-gold-title" style="font-size:15px;color:${sel.accentColor}">${resolveLocalizedText(sel.name, lang)} ${clearBadge(sel.id)}</span>
                <span class="rl-tag">${resolveLocalizedText(sel.title, lang)}</span>
                <div class="rl-kv" style="margin-top:3px;">
                  <span>${zh ? '车体' : 'HULL'}</span><span>${pips(sel.baseHull, sel.baseHull, 'hull')}</span>
                  <span>${zh ? '护盾' : 'SHIELD'}</span><span>${sel.baseShield > 0 ? pips(sel.baseShield, sel.baseShield, 'shield') : `<span style="color:#8a8270">${zh ? '无' : 'NONE'}</span>`}</span>
                  <span>${zh ? '机动' : 'SPEED'}</span><span>${bmp(spd, 'Text2')}</span>
                </div>
              </div>
            </div>
            <div class="rl-orange-bar"></div>
            <div class="rl-card-desc">${resolveLocalizedText(sel.description, lang)}</div>
            ${sel.passiveName && sel.passiveDesc ? `<div class="rl-card-desc" style="margin-top:3px;"><b>★ ${resolveLocalizedText(sel.passiveName, lang)}</b>：${resolveLocalizedText(sel.passiveDesc, lang)}</div>` : ''}
            <div class="rl-orange-bar"></div>
            <div class="rl-dossier-sec-title"><span>${zh ? '初始装备' : 'LOADOUT'}</span></div>
            <div style="display:flex;flex-direction:column;gap:3px;">
              <div class="rl-dossier-mod-row">${glyph(`gun_${sel.startingMain}`, 1)}${resolveLocalizedText(getMainGunDef(sel.startingMain).name, lang)}<span class="sub">${zh ? '主炮' : 'MAIN'}</span></div>
              <div class="rl-dossier-mod-row">${glyph(weaponGlyphKey(sel.startingSub), 1)}${getLocalizedWeaponName(sel.startingSub, lang)}<span class="sub">${zh ? '副武器' : 'SUB'}</span></div>
              ${startRelics.map((r) => relicRowHtml(r, lang)).join('')}
            </div>
            ${this.waitBanner(run)}
          </div>
        </div>`;
    }

    const title =
      this.view.chassisTab === 'codex'
        ? zh ? '黑匣子图鉴' : 'BLACK-BOX CODEX'
        : run.playerCount === 2
          ? zh ? `P${acting} 选择战车` : `P${acting} · CHOOSE CHASSIS`
          : zh ? '铁血轮回 · 战车整备' : 'IRON PROTOCOL';

    const protoCtl = canDeploy || (acting === 1 && !this.flow.online)
      ? `<button class="rl-btn sm" id="rl-proto-dec" ${this.view.protocol <= 0 ? 'disabled' : ''}>◀</button>
         <span class="rl-stat" style="color:#e7a3fb;">${zh ? '协议' : 'PROTOCOL'} ${bmp(`P${this.view.protocol}`, 'Text2')}</span>
         <button class="rl-btn sm" id="rl-proto-inc" ${this.view.protocol >= meta.maxProtocolUnlocked ? 'disabled' : ''}>▶</button>
         <span style="overflow:hidden;text-overflow:ellipsis;">${resolveLocalizedText(protoInfo.desc, lang)}</span>`
      : `<span class="rl-row-desc">${zh ? '由 P1 设定协议并出击' : 'P1 sets the protocol and deploys'}</span>`;

    const right = canAct || viewingDifferent
      ? `<button class="rl-btn rl-btn-gold" id="rl-chassis-confirm">${viewingDifferent ? (zh ? '更换战车 ✓' : 'SWITCH ✓') : zh ? '确认战车 ✓' : 'CONFIRM ✓'}</button>`
      : canDeploy
        ? `<button class="rl-btn rl-btn-gold" id="rl-chassis-go">${zh ? '出击 ▶' : 'DEPLOY ▶'}</button>`
        : '';

    root.innerHTML = `
      <div class="rl-screen rl-bg-title">
        <div class="rl-hero">
          <div class="rl-eyebrow">
            <span>${zh ? '三幕 · 十二层分支战役' : '3 ACTS · 12 FLOORS'}</span><span class="sep">◆</span>
            <span style="color:#fde047">${zh ? `黑匣子 ${meta.blackBoxPoints}` : `BLACK-BOX ${meta.blackBoxPoints}`}</span>
            ${run.customSeed && run.seed !== undefined ? `<span class="sep">◆</span><span>${zh ? `种子 ${formatSeedCode(run.seed)}` : `SEED ${formatSeedCode(run.seed)}`}</span>` : ''}
          </div>
          <h1 class="rl-hero-title">${title}</h1>
        </div>
        ${this.partyStrip(run)}
        <div class="rl-stage-main">
          <div class="rl-gold-frame" style="flex:1;">
            <div class="rl-section-head">
              <span class="rl-lavender-title">${this.view.chassisTab === 'codex' ? (zh ? '武器与遗物' : 'WEAPONS & RELICS') : zh ? '选择底盘' : 'CHOOSE CHASSIS'}</span>
              <div class="rl-tabs">
                <button class="rl-tab${this.view.chassisTab === 'deploy' ? ' active' : ''}" id="rl-cp-deploy">${zh ? '整备' : 'DEPLOY'}</button>
                <button class="rl-tab${this.view.chassisTab === 'codex' ? ' active' : ''}" id="rl-cp-codex">${zh ? '图鉴' : 'CODEX'}</button>
              </div>
            </div>
            ${body}
          </div>
        </div>
        <div class="rl-console-bar">
          ${this.flow.isHost ? `<button class="rl-btn" id="rl-chassis-cancel">◀ ${zh ? '标题' : 'TITLE'}</button>` : '<span></span>'}
          <div class="rl-status-strip" style="flex:1;justify-content:center;">${protoCtl}</div>
          <div style="display:flex;gap:4px;">${right}</div>
        </div>
      </div>`;

    const newList = root.querySelector<HTMLElement>('.rl-chassis-list');
    if (newList && prevListScroll > 0) newList.scrollTop = prevListScroll;
    const newCodex = root.querySelector<HTMLElement>('.rl-scroll');
    if (newCodex && prevCodexScroll > 0) newCodex.scrollTop = prevCodexScroll;

    this.bind(root, '#rl-cp-deploy', () => {
      this.view.chassisTab = 'deploy';
      this.sync();
    });
    this.bind(root, '#rl-cp-codex', () => {
      this.view.chassisTab = 'codex';
      this.sync();
    });
    root.querySelectorAll<HTMLElement>('[data-chassis]').forEach((el) => {
      const id = el.dataset.chassis as ChassisId;
      if (!isChassisUnlocked(meta, id)) return;
      el.addEventListener('click', () => {
        this.sfx('Select');
        if (this.view.chassisSel[myKey] !== id) {
          // First click selects & previews without locking or jumping focus
          this.view.chassisSel[myKey] = id;
          this.sync();
        } else if (myMenu.chassis !== id) {
          // Second click (or Enter on focused card) confirms / switches chassis
          this.nav.prefer('rl-chassis-go');
          this.flow.dispatch({ t: 'pick_chassis', chassis: id });
        }
      });
    });
    this.bind(root, '#rl-proto-dec', () => {
      this.view.protocol = Math.max(0, this.view.protocol - 1);
      this.sync();
    });
    this.bind(root, '#rl-proto-inc', () => {
      this.view.protocol = Math.min(meta.maxProtocolUnlocked, this.view.protocol + 1);
      this.sync();
    });
    this.bind(root, '#rl-chassis-confirm', () => {
      this.sfx('Select');
      this.nav.prefer('rl-chassis-go');
      this.flow.dispatch({ t: 'pick_chassis', chassis: this.view.chassisSel[myKey] });
    });
    this.bind(root, '#rl-chassis-go', () => {
      this.sfx('SignIn');
      this.flow.dispatch({ t: 'start_run', protocol: this.view.protocol });
    });
    this.bind(root, '#rl-chassis-cancel', () => {
      this.sfx('Select');
      this.flow.dispatch({ t: 'summary_title' });
    });
  }

  private codexBody(meta: RoguelikeMetaProfile): string {
    const zh = this.lang === 'zh';
    const lang = this.lang;
    const disc = new Set(meta.discoveredRelics);
    const bossStats = meta.bossStats ?? {};
    const seenBosses = BOSS_LIST.filter((b) => (bossStats[b.spec.id]?.seen ?? 0) > 0 || (bossStats[b.spec.id]?.kills ?? 0) > 0).length;
    const weaponRow = (iconHtml: string, name: string, levels: string[]) => `
      <div class="rl-row r-weapon">
        ${iconHtml}
        <div class="rl-row-text">
          <span class="rl-row-name" style="color:#fde047">${name}</span>
          ${levels.map((t, i) => `<span class="rl-row-desc">${bmp(`L${i + 1}`, 'Text2')} ${t}</span>`).join('')}
        </div>
      </div>`;
    const bossRows = BOSS_LIST.map((b) => {
      const st = bossStats[b.spec.id];
      const known = Boolean(st && (st.seen > 0 || st.kills > 0));
      const sig = b.rewardRelic ? getRelicDef(b.rewardRelic) : undefined;
      const actTag = b.spec.acts.map((a) => `ACT ${a}`).join('/');
      const name = known ? resolveLocalizedText(b.spec.name, lang) : '???';
      const sub = known
        ? `${resolveLocalizedText(b.spec.subtitle, lang)}${sig ? ` · ${zh ? '专属遗物' : 'Sig'}: ${resolveLocalizedText(sig.name, lang)}` : ''}`
        : zh ? '尚未遭遇' : 'Not yet encountered';
      const killsPill = known
        ? `<span class="rl-boss-pill" style="color:${st!.kills > 0 ? '#b7f07c' : '#94a3b8'}">${zh ? `击败 ${st!.kills}` : `KILLS ${st!.kills}`}</span>`
        : '';
      const perfPill = st?.perfect
        ? `<span class="rl-boss-pill" style="color:#fde047">★ ${zh ? '无伤' : 'PERFECT'}</span>`
        : '';
      return `<div class="rl-row ${known ? 'r-boss' : 'r-locked'}">
        <span class="rl-icon-well sm w-${known ? 'red' : 'silver'}" style="width:30px;height:30px;">${sig ? glyph(sig.id, 1, known ? '' : 'rl-sprite-mystery') : nodeSprite('boss', 1)}</span>
        <div class="rl-row-text">
          <span class="rl-row-name" style="color:${known ? '#fca5a5' : '#7a7260'}">${name} <span style="color:#b3a57a;font-size:9px">${actTag}</span>${killsPill}${perfPill}</span>
          <span class="rl-row-desc">${sub}</span>
        </div>
      </div>`;
    }).join('');
    return `
      <div class="rl-scroll">
        <div class="rl-dossier-sec-title"><span>${zh ? '首领档案' : 'BOSS ARCHIVE'}</span><span class="rl-head-badge">${seenBosses}/${BOSS_LIST.length}</span></div>
        <div class="rl-row-list">${bossRows}</div>
        <div class="rl-orange-bar"></div>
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
        <div class="rl-row-list">${RELICS.map((r) => relicRowHtml(r, lang, !disc.has(r.id))).join('')}</div>
      </div>`;
  }

  // ---------------------------------------------------------------- quartermaster briefing

  private renderBriefing(root: HTMLElement, run: RunState): void {
    const zh = this.lang === 'zh';
    const lang = this.lang;
    const meta = loadMetaProfile();
    const pn = this.shownPlayer();
    const m = getMenu(run, pn);
    const canAct = this.interactive();
    const ids = m.briefing ?? [];
    const cards = ids
      .map((id) => {
        const opt = getBriefingOption(id);
        if (!opt) return '';
        const afford = meta.blackBoxPoints >= opt.cost;
        const clickable = canAct && afford;
        const costLabel = zh ? `消耗 ${opt.cost} 黑匣子` : `SPEND ${opt.cost} PTS`;
        const footer = canAct
          ? `<div class="rl-card-cta" style="${afford ? '' : 'color:#f87171;opacity:0.85;'}">${afford ? costLabel : zh ? `黑匣子不足 (${opt.cost})` : `NEED ${opt.cost} PTS`}</div>`
          : '';
        return `<div class="rl-card showcase-card t-${opt.tone}${clickable ? '' : canAct ? ' disabled' : ' static-card'}" data-brief="${opt.id}">
          <div style="display:flex;flex-direction:column;align-items:center;gap:4px;text-align:center;">
            <span class="rl-icon-well lg w-${opt.tone}" style="width:56px;height:56px;">${glyph(opt.glyphKey, 2)}</span>
            <span class="rl-card-title c-${opt.tone}" style="font-size:13px;white-space:normal;">${resolveLocalizedText(opt.title, lang)}</span>
            <span class="rl-tag g-${opt.tone}" style="align-self:center;">${zh ? '开局特批' : 'REQUISITION'}</span>
          </div>
          <div class="rl-orange-bar"></div>
          <div class="rl-card-desc" style="text-align:center;font-size:11.5px;">${resolveLocalizedText(opt.desc, lang)}</div>
          ${footer}
        </div>`;
      })
      .join('');
    const doneNote = m.done ? `<div class="rl-wait-banner done">${zh ? '已就绪' : 'READY'}</div>` : '';
    const body = `
      <div class="rl-gold-frame" style="flex:1;">
        <div class="rl-section-head">
          <span class="rl-lavender-title">${zh ? '初始特批三选一' : 'PICK 1 PACKAGE'}</span>
          <span class="rl-head-badge" style="color:#fde047">${zh ? `黑匣子 ${meta.blackBoxPoints}` : `${meta.blackBoxPoints} PTS`}</span>
          ${this.peekTabs(run)}
        </div>
        <div class="rl-scroll rl-center"><div class="rl-grid-3">${cards}</div></div>
        ${doneNote || this.waitBanner(run)}
      </div>`;
    const seedTag = run.seed !== undefined ? `<span class="sep">◆</span><span>${zh ? `种子 ${formatSeedCode(run.seed)}` : `SEED ${formatSeedCode(run.seed)}`}</span>` : '';
    const eyebrow = `<span>${zh ? `协议 P${run.protocol}` : `PROTOCOL P${run.protocol}`}</span>${seedTag}`;
    const right = canAct
      ? `<button class="rl-btn rl-btn-gold" id="rl-brief-skip">${zh ? '免费出发 ▶' : 'DEPLOY FREE ▶'}</button>`
      : '';
    root.innerHTML = this.screen('rl-bg-title', eyebrow, zh ? '军需官简报' : 'QUARTERMASTER BRIEFING', '', body, right, run);
    this.bindPeek(root);
    if (!canAct) return;
    let submitted = false;
    root.querySelectorAll<HTMLElement>('[data-brief]').forEach((el) => {
      if (el.classList.contains('disabled')) return;
      el.addEventListener('click', () => {
        if (submitted) return;
        const opt = getBriefingOption(el.dataset.brief!);
        if (!opt || !spendBlackBoxPoints(opt.cost)) return;
        submitted = true;
        el.classList.add('disabled');
        this.flow.dispatch({ t: 'briefing_take', optionId: opt.id });
      });
    });
    this.bind(root, '#rl-brief-skip', () => {
      if (submitted) return;
      submitted = true;
      this.sfx('Select');
      this.flow.dispatch({ t: 'briefing_skip' });
    });
  }

  // ---------------------------------------------------------------- sector map

  private renderMap(root: HTMLElement, run: RunState): void {
    const zh = this.lang === 'zh';
    const lang = this.lang;
    const map = run.sectorMap;
    const selectable = new Set(getSelectableNodeIds(run));
    const canAct = this.flow.canAct();
    const actTitle = run.act <= 3 ? (zh ? `第 ${run.act} 战区` : `ACT ${run.act}`) : zh ? `无尽深渊 · 第 ${run.act} 战区` : `ENDLESS · ACT ${run.act}`;
    const bossName = map ? resolveLocalizedText(getBossSpec(map.nodes.find((n) => n.type === 'boss')?.bossId).name, lang) : '';
    const votes = runPlayerNums(run).map((pn) => ({ pn, node: getMenu(run, pn).vote }));
    const split = run.playerCount === 2 && votes.every((v) => v.node) && votes[0].node !== votes[1].node;
    const laws = (run.actLaws ?? []).map((id) => ACT_LAW_MAP[id]).filter(Boolean);
    const lawRow = laws.length
      ? `<div class="rl-law-row"><span class="rl-law-label">${zh ? '战区法则' : 'ACT LAWS'}</span>${laws
          .map(
            (l) =>
              `<span class="rl-law-chip" style="--law:${l.color}" data-tip="${escapeAttr(`${resolveLocalizedText(l.name, lang)}\n${resolveLocalizedText(l.desc, lang)}`)}">${resolveLocalizedText(l.name, lang)}</span>`
          )
          .join('')}</div>`
      : '';
    const shownPn = this.shownPlayer();
    const promises = pendingChains(run, shownPn);
    const promiseRow = promises.length
      ? `<div class="rl-law-row"><span class="rl-law-label">${zh ? '待兑现承诺' : 'PROMISES'}</span>${promises
          .map(
            (p) =>
              `<span class="rl-law-chip" style="--law:#fbbf24" data-tip="${escapeAttr(`${resolveLocalizedText(p.def.name, lang)}\n${zh ? `最迟第 ${p.openedAct + 1} 战区结束前兑现` : `Resolves by the end of Act ${p.openedAct + 1}`}`)}">${resolveLocalizedText(p.def.name, lang)} · ${zh ? `第 ${p.openedAct + 1} 战区前` : `BY ACT ${p.openedAct + 1}`}</span>`
          )
          .join('')}</div>`
      : '';
    const notices = (run.chainNotices ?? []).filter((n) => n.playerNum === shownPn);
    const noticeRow = notices.length
      ? `<div class="rl-wait-banner">${notices.map((n) => (zh ? n.text.zh : n.text.en)).join(' ')}</div>`
      : '';

    const hint = !this.flow.online || run.playerCount === 1
      ? ''
      : split
        ? `<div class="rl-wait-banner warn">${zh ? '意见不一致：需要双方选择同一个目标' : 'Votes differ — both must pick the same node'}</div>`
        : !canAct
          ? this.waitBanner(run)
          : `<div class="rl-wait-banner">${zh ? '选择下一个目标，双方一致后出发' : 'Pick the next node — you move when both agree'}</div>`;

    const body = this.view.mapTab === 'loadout'
      ? `<div class="rl-gold-frame" style="flex:1;">
           <div class="rl-section-head"><span class="rl-lavender-title">${zh ? '战车配装' : 'LOADOUT'}</span></div>
           <div class="rl-scroll" id="rl-loadout-scroll"></div>
         </div>`
      : `<div class="rl-map-split">
           <div class="rl-gold-frame" style="padding:6px 4px 6px 6px;">
             <div class="rl-section-head">
               <span class="rl-lavender-title">${zh ? '战区路线' : 'SECTOR ROUTE'}</span>
               <span class="rl-head-badge" style="color:#fca5a5">${nodeSprite('boss', 0.6)}${bossName}</span>
             </div>
             <div class="rl-map-viewport" id="rl-map-vp"></div>
             ${lawRow}
             ${promiseRow}
             ${noticeRow}
             ${hint}
           </div>
           <div class="rl-gold-frame">
             <div class="rl-section-head"><span class="rl-jade-title">${zh ? '战备速览' : 'DOSSIER'}</span>${this.peekTabs(run)}</div>
             <div class="rl-scroll rl-dossier-pane" id="rl-dossier-pane"></div>
           </div>
         </div>`;

    const consoleRight = `
      <button class="rl-tab${this.view.mapTab === 'map' ? ' active' : ''}" id="rl-tab-map">${zh ? '路线' : 'MAP'}</button>
      <button class="rl-tab${this.view.mapTab === 'loadout' ? ' active' : ''}" id="rl-tab-loadout">${zh ? '配装' : 'BUILD'}</button>
      ${this.flow.isHost ? `<button class="rl-btn" id="rl-map-title">${zh ? '菜单' : 'MENU'}</button>` : ''}`;
    const seedChip = run.seed !== undefined ? `<span class="sep">◆</span><span>${zh ? `种子 ${formatSeedCode(run.seed)}` : `SEED ${formatSeedCode(run.seed)}`}</span>` : '';
    const eyebrow = `<span>${zh ? `协议 P${run.protocol}` : `PROTOCOL P${run.protocol}`}</span><span class="sep">◆</span><span>${zh ? `已攻克 ${run.stats.floorsCleared} 层` : `${run.stats.floorsCleared} FLOORS`}</span><span class="sep">◆</span><span>${zh ? `击毁 ${run.stats.kills}` : `${run.stats.kills} KILLS`}</span>${seedChip}`;
    const actBg = run.act % 3 === 1 ? 'rl-bg-act1' : run.act % 3 === 2 ? 'rl-bg-act2' : 'rl-bg-act3';
    root.innerHTML = this.screen(actBg, eyebrow, actTitle, '', body, consoleRight, run);

    this.bind(root, '#rl-tab-map', () => {
      this.view.mapTab = 'map';
      this.sync();
    });
    this.bind(root, '#rl-tab-loadout', () => {
      this.view.mapTab = 'loadout';
      this.sync();
    });
    this.bind(root, '#rl-map-title', () => {
      this.sfx('Select');
      this.flow.dispatch({ t: 'summary_title' });
    });
    this.bindPeek(root);

    if (this.view.mapTab === 'loadout') {
      renderLoadoutInspector(root.querySelector('#rl-loadout-scroll') as HTMLElement, run, lang, run.playerCount === 2);
      return;
    }
    if (!map) return;

    const vp = root.querySelector('#rl-map-vp') as HTMLElement;
    const H = MAP_PAD_TOP + MAP_PAD_BOT + (map.floors - 1) * MAP_ROW;
    const floorY = (f: number) => H - MAP_PAD_BOT - f * MAP_ROW;
    const lastNode = map.nodes.find((n) => n.id === run.lastCompletedNodeId);
    const nextFloor = lastNode ? lastNode.floor + 1 : 0;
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
      const btn = document.createElement('button');
      btn.type = 'button';
      const passed = !n.visited && n.floor < nextFloor;
      const isCurrent = n.id === run.lastCompletedNodeId;
      btn.className = `rl-map-node n-${vis.tone}${n.visited ? ' visited' : ''}${isCurrent ? ' current' : ''}${isSel && canAct ? ' selectable' : ''}${passed ? ' dim' : ''}${n.type === 'boss' ? ' boss-node' : ''}`;
      btn.style.left = `${mapColX(n.col)}px`;
      btn.style.top = `${floorY(n.floor)}px`;
      btn.dataset.node = n.id;
      btn.innerHTML = nodeSprite(n.type, n.type === 'boss' ? 1.4 : 1);
      const voters = votes.filter((v) => v.node === n.id && run.playerCount === 2 && this.flow.online);
      if (voters.length > 0) {
        btn.insertAdjacentHTML('beforeend', `<span class="rl-vote">${voters.map((v) => `<i class="rl-pbadge p${v.pn}">P${v.pn}</i>`).join('')}</span>`);
      }
      btn.dataset.tip = zh ? vis.labelZh : vis.labelEn;
      if (n.type === 'boss' && n.bossId) {
        const spec = getBossSpec(n.bossId);
        btn.dataset.tip = `${resolveLocalizedText(spec.name, lang)} — ${resolveLocalizedText(spec.tip, lang)}`;
      } else if (n.type === 'vault' && n.envTag) {
        const v = getVaultVariant(n.envTag);
        btn.dataset.tip = `${zh ? vis.labelZh : vis.labelEn} · ${resolveLocalizedText(v.name, lang)} — ${resolveLocalizedText(v.desc, lang)}`;
      } else if (n.type === 'shop') {
        const v = getMarketVariant(n.envTag);
        btn.dataset.tip = `${resolveLocalizedText(v.name, lang)} — ${resolveLocalizedText(v.blurb, lang)}`;
      }
      if (isSel) {
        scrollTargetY = Math.min(scrollTargetY, floorY(n.floor));
        if (canAct && getMenu(run, this.flow.actingPlayer()).vote !== n.id) {
          btn.classList.add('selectable');
          btn.addEventListener('click', () => {
            this.sfx('Select');
            this.flow.dispatch({ t: 'vote_node', nodeId: n.id });
          });
        }
      }
      canvasEl.appendChild(btn);
    }
    vp.appendChild(canvasEl);
    let tick = 0;
    drawMapLines(cv, run, floorY, selectable, tick);
    this.view.lineTimer = setInterval(() => {
      if (!cv.isConnected) return this.stopLineTimer();
      tick++;
      drawMapLines(cv, run, floorY, selectable, tick);
    }, 120);

    // Dossier for the shown player
    const pn = this.shownPlayer();
    const b = getPlayerBuild(run, pn);
    const relics = ownedRelics(b);
    const legend = (['skirmish', 'elite', 'blitz', 'vault', 'event', 'depot', 'shop', 'boss'] as const)
      .map((t) => {
        const v = NODE_VISUALS[t];
        return `<div class="rl-legend-item"><span class="rl-map-node rl-legend-dot n-${v.tone}">${nodeSprite(t, 0.7)}</span><span>${zh ? v.labelZh : v.labelEn}</span></div>`;
      })
      .join('');
    (root.querySelector('#rl-dossier-pane') as HTMLElement).innerHTML = `
      <div class="rl-dossier-stat-grid">
        <div class="rl-dossier-stat"><span>${zh ? '车体' : 'HULL'}</span>${pips(b.hull, b.maxHull, 'hull')}</div>
        <div class="rl-dossier-stat"><span>${zh ? '护盾' : 'SHIELD'}</span>${b.maxShield > 0 ? pips(b.maxShield, b.maxShield, 'shield') : '<span style="color:#6f6a5c">—</span>'}</div>
        <div class="rl-dossier-stat"><span>${zh ? '基地' : 'BASE'}</span>${pips(run.flagHp, run.flagMaxHp, 'hull')}</div>
        <div class="rl-dossier-stat"><span>${zh ? '金币' : 'GOLD'}</span><span class="rl-stat">${coin()}<b style="color:#fde047">${b.gold}</b></span></div>
        <div class="rl-dossier-stat"><span>${zh ? '机动' : 'SPEED'}</span><b style="color:var(--rl-jade)">${moveSpeedLabel(run, b)}</b></div>
      </div>
      <div class="rl-orange-bar"></div>
      <div class="rl-dossier-sec-title"><span>${zh ? '武器' : 'WEAPONS'}</span></div>
      <div style="display:flex;flex-direction:column;gap:2px;">
        <div class="rl-dossier-mod-row">${glyph(`gun_${b.mainGun}`, 1)}${mainGunLabel(b, lang)}<span class="sub">${mainReloadLabel(run, b, lang)}</span></div>
        <div class="rl-dossier-mod-row">${glyph(weaponGlyphKey(b.subWeapon), 1)}${subWeaponLabel(b, lang)}<span class="sub">×${b.specialAmmo}</span></div>
      </div>
      <div class="rl-orange-bar"></div>
      <div class="rl-dossier-sec-title"><span>${zh ? '遗物' : 'RELICS'}</span><span class="rl-head-badge">${relics.length}</span></div>
      <div class="rl-relic-grid">${relics.map((r) => relicChipHtml(r.def, lang, r.stacks)).join('') || `<span class="rl-row-desc">—</span>`}</div>
      <div class="rl-orange-bar"></div>
      <div class="rl-legend">${legend}</div>`;

    requestAnimationFrame(() => {
      vp.scrollTop = Math.max(0, scrollTargetY - vp.clientHeight + 60);
    });
  }

  // ---------------------------------------------------------------- reward

  private renderDraft(root: HTMLElement, run: RunState): void {
    const zh = this.lang === 'zh';
    const pn = this.shownPlayer();
    const b = getPlayerBuild(run, pn);
    const m = getMenu(run, pn);
    const interactive = this.interactive();
    const perfect = run.battlePerfect && !run.draftIsBoss ? `<span class="rl-head-badge">★ ${zh ? '完美战斗 · 保底稀有' : 'PERFECT · RARE GUARANTEED'}</span>` : '';
    const doneNote = m.done ? `<div class="rl-wait-banner done">${zh ? `P${pn} 已选择` : `P${pn} has chosen`}</div>` : '';

    const body = `
      <div class="rl-gold-frame" style="flex:1;margin:0 20px;">
        <div class="rl-section-head">
          <span class="rl-lavender-title">${run.playerCount === 2 ? `P${pn} · ` : ''}${zh ? '三选一' : 'CHOOSE ONE'}</span>
          ${perfect}${this.peekTabs(run)}
        </div>
        <div class="rl-scroll rl-center"><div class="rl-grid-3" id="rl-draft-grid"></div></div>
        ${doneNote || this.waitBanner(run)}
      </div>`;
    const right = interactive
      ? `<button class="rl-btn" id="rl-draft-reroll" ${m.draftRerolls <= 0 || run.draftIsBoss ? 'disabled' : ''}>${zh ? '刷新' : 'REROLL'} ${bmp(String(m.draftRerolls), 'Text2')}</button>
         <button class="rl-btn" id="rl-draft-skip">${zh ? '跳过' : 'SKIP'} ${coin()}+${DRAFT_SKIP_GOLD}</button>`
      : '';
    const title = run.draftIsBoss ? (zh ? '首领遗物' : 'BOSS RELIC') : zh ? '战利品' : 'SPOILS';
    root.innerHTML = this.screen(
      'rl-bg-win',
      `<span>${zh ? `第 ${run.act} 战区` : `ACT ${run.act}`}</span><span class="sep">◆</span><span>${zh ? '战斗胜利' : 'VICTORY'}</span>`,
      title,
      'lav',
      body,
      right,
      run
    );

    const grid = root.querySelector('#rl-draft-grid') as HTMLElement;
    for (const opt of m.draft ?? []) {
      const card = document.createElement('div');
      const cta = interactive ? `<div class="rl-card-cta">${zh ? '选择' : 'TAKE'}</div>` : '';
      const { html, tone } = offerCardHtml(b, opt.kind, opt.refId, this.lang, cta, opt.goldAmount ?? 0, true);
      card.className = `rl-card showcase-card t-${tone}${interactive ? '' : ' static-card'}`;
      card.dataset.uid = opt.uid;
      card.innerHTML = html;
      if (interactive) {
        card.addEventListener('click', () => this.flow.dispatch({ t: 'draft_take', uid: opt.uid }));
      }
      grid.appendChild(card);
    }
    this.bindPeek(root);
    this.bind(root, '#rl-draft-reroll', () => {
      this.sfx('Select');
      this.flow.dispatch({ t: 'draft_reroll' });
    });
    this.bind(root, '#rl-draft-skip', () => {
      this.sfx('Select');
      this.flow.dispatch({ t: 'draft_skip' });
    });
  }

  // ---------------------------------------------------------------- shop

  private renderShop(root: HTMLElement, run: RunState): void {
    const zh = this.lang === 'zh';
    const lang = this.lang;
    const pn = this.shownPlayer();
    const b = getPlayerBuild(run, pn);
    const m = getMenu(run, pn);
    const interactive = this.interactive();
    const market = getActiveMarket(run);
    const body = `
      <div class="rl-gold-frame" style="flex:1;">
        <div class="rl-section-head">
          <span class="rl-lavender-title">${run.playerCount === 2 ? `P${pn} · ` : ''}${zh ? '货架' : 'STOCK'}</span>
          <span class="rl-row-desc" style="flex:1;min-width:0;color:${market.color}">${resolveLocalizedText(market.blurb, lang)}</span>
          <span style="display:flex;gap:6px;align-items:center;">${this.peekTabs(run)}<span class="rl-head-badge">${coin()} ${bmp(String(b.gold), 'Text')}</span></span>
        </div>
        <div class="rl-scroll"><div class="rl-grid-3" id="rl-shop-grid"></div><div class="rl-orange-bar"></div><div class="rl-grid-2" id="rl-shop-services"></div></div>
        ${m.done ? this.waitBanner(run) || `<div class="rl-wait-banner done">${zh ? `P${pn} 已离开黑市` : `P${pn} left the market`}</div>` : this.waitBanner(run)}
      </div>`;
    const canReroll = b.gold >= m.shopRerollCost && canRerollShopStock(m.shop);
    const rerollPrice = m.shopRerollCost === 0 ? (zh ? '免费' : 'FREE') : `${coin()}${m.shopRerollCost}`;
    const right = interactive
      ? `<button class="rl-btn" id="rl-shop-reroll" ${canReroll ? '' : 'disabled'}>${zh ? '刷新' : 'REROLL'} ${rerollPrice}</button>
         <button class="rl-btn rl-btn-gold" id="rl-shop-leave">${zh ? '完成' : 'DONE'} ▶</button>`
      : '';
    root.innerHTML = this.screen(
      'rl-bg-shop',
      `<span>${zh ? `第 ${run.act} 战区` : `ACT ${run.act}`}</span><span class="sep">◆</span><span>${zh ? '地下军火交易' : 'UNDERGROUND ARMORY'}</span>`,
      `<span style="color:${market.color}">${resolveLocalizedText(market.name, lang)}</span>`,
      '',
      body,
      right,
      run
    );
    const grid = root.querySelector('#rl-shop-grid') as HTMLElement;
    const services = root.querySelector('#rl-shop-services') as HTMLElement;
    for (const item of m.shop ?? []) {
      const isService = item.kind === 'repair_hull' || item.kind === 'repair_base' || item.kind === 'reroll_law';
      const canAfford = !item.sold && b.gold >= item.price;
      const card = document.createElement('div');
      const priceTag = item.sold
        ? `<div class="rl-card-meta rl-sold">${zh ? '已售出' : 'SOLD'}</div>`
        : `<div class="rl-card-meta"><span class="rl-price">${coin()}${bmp(String(item.price), 'Text', canAfford ? '' : 'rl-cant')}</span></div>`;
      const { html, tone } = offerCardHtml(b, item.kind, item.refId, this.lang, priceTag);
      card.className = `rl-card t-${tone}${isService ? ' rl-service' : ''}${item.sold || !canAfford || !interactive ? ' disabled' : ''}`;
      card.dataset.uid = item.uid;
      card.innerHTML = html;
      if (canAfford && interactive) {
        card.addEventListener('click', () => this.flow.dispatch({ t: 'shop_buy', uid: item.uid }));
      }
      (isService ? services : grid).appendChild(card);
    }
    this.bindPeek(root);
    this.bind(root, '#rl-shop-reroll', () => {
      this.sfx('Select');
      this.flow.dispatch({ t: 'shop_reroll' });
    });
    this.bind(root, '#rl-shop-leave', () => {
      this.sfx('Select');
      this.flow.dispatch({ t: 'shop_leave' });
    });
  }

  // ---------------------------------------------------------------- depot

  private renderDepot(root: HTMLElement, run: RunState): void {
    const zh = this.lang === 'zh';
    const lang = this.lang;
    const pn = this.shownPlayer();
    const b = getPlayerBuild(run, pn);
    const m = getMenu(run, pn);
    const interactive = this.interactive();
    const choices = getDepotChoices(run, pn);
    const arrow = (color: string) => ` <span style="color:${color}">▶</span> `;
    const iconFor = (c: DepotChoiceId): string => {
      switch (c) {
        case 'heal':
          return glyph('repair_hull', 1.5);
        case 'base':
          return sprite('Flag', 0, 1);
        case 'main':
        case 'sub':
          return offerIconHtml(b, 'upgrade', c, 1.5);
        case 'refill':
          return glyph('ammo_scavenger', 1.5);
        case 'supply':
          return offerIconHtml(b, 'gold_pack', 'gold_pack', 1.5);
      }
    };
    const previewFor = (c: DepotChoiceId): string => {
      switch (c) {
        case 'heal': {
          const amt = getDepotRepairAmount(run, pn);
          return `${pips(b.hull, b.maxHull, 'hull')}${arrow('#a3e635')}${pips(Math.min(b.maxHull, b.hull + amt), b.maxHull, 'hull')}`;
        }
        case 'base':
          return `${pips(run.flagHp, run.flagMaxHp, 'hull')}${arrow('#7dd3fc')}${pips(Math.min(run.flagMaxHp, run.flagHp + DEPOT_BASE_REPAIR), run.flagMaxHp, 'hull')}`;
        case 'main':
        case 'sub': {
          const lvl = getWeaponLevel(b, c);
          return `${bmp(`L${lvl}`, 'Text2')}${arrow('#fde047')}${bmp(`L${lvl + 1}`, 'Text2')}`;
        }
        case 'refill':
          return `${bmp(`×${b.specialAmmo}`, 'Text2')}${arrow('#fde047')}${bmp(`×${maxAmmoFor(b.subWeapon, b)}`, 'Text2')}`;
        case 'supply':
          return `<span class="rl-stat">${coin()}<b style="color:#fde047">${b.gold}</b></span>${arrow('#fde047')}<span class="rl-stat">${coin()}<b style="color:#fde047">${b.gold + DEPOT_SUPPLY_GOLD}</b></span>`;
      }
    };
    const cards = choices
      .map((c) => {
        const d = describeDepotChoice(run, pn, c, lang);
        return `
      <div class="rl-card showcase-card t-${d.tone}${interactive ? '' : ' static-card'}" data-depot="${c}" style="min-height:104px;">
        <div class="rl-card-top">
          <span class="rl-icon-well lg w-${d.tone}">${iconFor(c)}</span>
          <div class="rl-card-head">
            <span class="rl-card-title c-${d.tone === 'silver' ? 'gold' : d.tone}" style="font-size:13px;white-space:normal;">${d.title}</span>
            <span class="rl-tag g-${d.tone}">${d.tag}</span>
          </div>
        </div>
        <div class="rl-card-desc">${d.desc}</div>
        <div style="margin-top:auto;display:flex;align-items:center;gap:4px;flex-wrap:wrap;">${previewFor(c)}</div>
      </div>`;
      })
      .join('');
    const body = `
      <div class="rl-gold-frame jade" style="flex:1;margin:0 12px;">
        <div class="rl-section-head">
          <span class="rl-jade-title">${run.playerCount === 2 ? `P${pn} · ` : ''}${zh ? '只能选择 1 项' : 'CHOOSE ONLY ONE'}</span>
          ${this.peekTabs(run)}
        </div>
        <div class="rl-scroll${choices.length <= 4 ? ' rl-center' : ''}"><div class="${choices.length <= 4 ? 'rl-grid-2' : 'rl-grid-3'}">${cards}</div></div>
        ${m.done ? this.waitBanner(run) || `<div class="rl-wait-banner done">${zh ? `P${pn} 已完成整备` : `P${pn} is done`}</div>` : this.waitBanner(run)}
      </div>`;
    const right = interactive ? `<button class="rl-btn" id="rl-depot-leave">${zh ? '跳过' : 'SKIP'} ▶</button>` : '';
    root.innerHTML = this.screen(
      'rl-bg-depot',
      `<span>${zh ? `第 ${run.act} 战区` : `ACT ${run.act}`}</span><span class="sep">◆</span><span>${zh ? '休整据点' : 'OUTPOST'}</span>`,
      zh ? '战地修理厂' : 'REPAIR DEPOT',
      '',
      body,
      right,
      run
    );
    this.bindPeek(root);
    if (interactive) {
      root.querySelectorAll<HTMLElement>('[data-depot]').forEach((el) => {
        el.addEventListener('click', () => this.flow.dispatch({ t: 'depot', choice: el.dataset.depot as DepotChoiceId }));
      });
    }
    this.bind(root, '#rl-depot-leave', () => {
      this.sfx('Select');
      this.flow.dispatch({ t: 'depot', choice: 'leave' });
    });
  }

  // ---------------------------------------------------------------- event

  private renderEvent(root: HTMLElement, run: RunState): void {
    const zh = this.lang === 'zh';
    const lang = this.lang;
    const pn = this.shownPlayer();
    const m = getMenu(run, pn);
    const eventId = m.eventId ?? run.activeEventId;
    const ev = eventId ? FIELD_EVENT_MAP[eventId] : undefined;
    if (!ev) return;
    const eb = getPlayerBuild(run, pn);
    const interactive = this.interactive();
    const art = EVENT_ART[Math.max(0, Object.keys(FIELD_EVENT_MAP).indexOf(ev.id)) % EVENT_ART.length];
    const chainDef = getChainDefByFollowUp(ev.id);
    const chainBanner = chainDef
      ? `<div class="rl-wait-banner" style="color:#fbbf24">${zh ? '承诺兑现' : 'PROMISE KEPT'} · ${resolveLocalizedText(chainDef.name, lang)}</div>`
      : '';
    const outcome = m.outcome ? (zh ? m.outcome.zh : m.outcome.en) : null;
    const choices = outcome
      ? `<div class="rl-outcome">★ ${run.playerCount === 2 ? `P${pn}：` : ''}${outcome}</div>
         ${interactive ? `<button class="rl-btn rl-btn-gold" id="rl-ev-continue" style="align-self:flex-end;">${zh ? '继续' : 'CONTINUE'} ▶</button>` : ''}`
      : `<div class="rl-choice-list">${ev.choices
          .map((ch, i) => {
            const block = getEventChoiceBlock(eb, ch, run);
            const cls = block ? ' locked-readable' : interactive ? '' : ' static-card';
            return `<div class="rl-card t-silver${cls}" data-choice="${ch.id}">
              <span class="rl-choice-key">${i + 1}</span>
              <div class="rl-card-head">
                <span class="rl-card-title c-gold">${resolveLocalizedText(ch.label, lang)}</span>
                <span class="rl-row-desc">${resolveLocalizedText(ch.hint, lang)}</span>
                ${block ? `<span class="rl-row-desc" style="color:#f87171">✖ ${zh ? block.zh : block.en}</span>` : ''}
              </div>
            </div>`;
          })
          .join('')}</div>`;
    const body = `
      <div class="rl-gold-frame" style="flex:1;">
        <div class="rl-event-layout">
          <div class="rl-event-art" style="background-image:url('./assets/map/${art}')"></div>
          <div class="rl-scroll" style="display:flex;flex-direction:column;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <span class="rl-lavender-title">${run.playerCount === 2 ? `P${pn}` : ''}</span>${this.peekTabs(run)}
            </div>
            ${chainBanner}
            <div class="rl-event-dossier">${resolveLocalizedText(ev.body, lang)}</div>
            <div class="rl-orange-bar"></div>
            ${choices}
            ${m.done ? '' : this.waitBanner(run)}
          </div>
        </div>
      </div>`;
    root.innerHTML = this.screen(
      'rl-bg-event',
      `<span>${zh ? `第 ${run.act} 战区` : `ACT ${run.act}`}</span><span class="sep">◆</span><span>${zh ? '战地奇遇' : 'FIELD EVENT'}</span>`,
      resolveLocalizedText(ev.title, lang),
      'lav',
      body,
      '',
      run
    );
    this.bindPeek(root);
    if (interactive) {
      root.querySelectorAll<HTMLElement>('[data-choice]').forEach((el) =>
        el.addEventListener('click', () => {
          if (el.classList.contains('locked-readable')) return;
          this.sfx('Select');
          this.nav.prefer('rl-ev-continue');
          this.flow.dispatch({ t: 'event_choose', choiceId: el.dataset.choice! });
        })
      );
    }
    this.bind(root, '#rl-ev-continue', () => {
      this.sfx('Select');
      this.flow.dispatch({ t: 'event_continue' });
    });
  }

  // ---------------------------------------------------------------- summary

  private renderSummary(root: HTMLElement, run: RunState): void {
    const zh = this.lang === 'zh';
    const lang = this.lang;
    const won = run.phase === 'victory';
    const key = `${run.phase}:${run.act}:${run.stats.floorsCleared}`;
    if (!this.view.summaryRecorded || this.view.summaryRecorded.key !== key) {
      let unlocks: string[] = [];
      let points: number;
      if (!run.metaRecorded) {
        // Meta progression is per machine (each peer records its own profile)
        run.metaRecorded = true;
        const res = recordRunCompletion(run, won);
        unlocks = res.newUnlocks;
        points = res.earnedPoints;
      } else {
        points = Math.max(10, run.stats.floorsCleared * 10 + run.stats.elitesKilled * 25 + run.stats.bossesKilled * 60 + (won ? 150 : 0));
      }
      this.view.summaryRecorded = { key, unlocks, points };
    }
    const { unlocks, points } = this.view.summaryRecorded;
    const tally = (labelText: string, value: string) => `<div class="rl-tally-row"><span>${labelText}</span><span class="rl-tally-val">${bmp(value, 'Text2')}</span></div>`;
    const playerBlock = (pn: 1 | 2) => {
      const b = getPlayerBuild(run, pn);
      const chassis = getChassisDef(b.chassisId);
      const relics = ownedRelics(b);
      return `
        <div style="display:flex;align-items:center;gap:6px;margin:4px 0;">
          ${run.playerCount === 2 ? `<span class="rl-pbadge p${pn}">P${pn}</span>` : ''}
          ${sprite('Tank', CHASSIS_TANK_SPRITE_COL[b.chassisId] ?? 0, 1)}
          <span class="rl-card-title" style="color:${chassis.accentColor}">${resolveLocalizedText(chassis.name, lang)}</span>
          <span class="rl-stat">${pips(b.hull, b.maxHull, 'hull')}</span>
          <span class="rl-stat" style="margin-left:auto;">${glyph(`gun_${b.mainGun}`, 1)}${bmp(`L${b.mainLevel}`, 'Text2')}</span>
          <span class="rl-stat">${glyph(weaponGlyphKey(b.subWeapon), 1)}${bmp(`L${b.subLevel}`, 'Text2')}</span>
        </div>
        <div class="rl-relic-grid">${relics.map((r) => relicChipHtml(r.def, lang, r.stacks)).join('')}</div>`;
    };
    const chainNotices = (run.chainNotices ?? []).map((n) =>
      run.playerCount === 2 ? `P${n.playerNum}: ${zh ? n.text.zh : n.text.en}` : zh ? n.text.zh : n.text.en
    );
    const canDecide = this.flow.canAct();
    const body = `
      <div class="rl-gold-frame" style="flex:1;margin:0 28px;">
        <div class="rl-section-head">
          <span class="rl-lavender-title">${zh ? '战斗成绩' : 'BATTLE REPORT'}</span>
          <span class="rl-head-badge" style="color:#b7f07c">+${points} ${zh ? '黑匣子' : 'PTS'}</span>
        </div>
        <div class="rl-scroll">
          <div class="rl-grid-2">
            <div>
              ${tally(zh ? '抵达战区' : 'Act Reached', `ACT ${run.act}`)}
              ${tally(zh ? '攻克节点' : 'Floors', String(run.stats.floorsCleared))}
              ${tally(zh ? '击毁敌军' : 'Kills', String(run.stats.kills))}
              ${tally(zh ? '精英 / 首领' : 'Elites / Bosses', `${run.stats.elitesKilled}/${run.stats.bossesKilled}`)}
            </div>
            <div>
              ${tally(zh ? '累计金币' : 'Gold Earned', String(run.stats.goldEarned))}
              ${tally(zh ? '剩余金币' : 'Gold Left', String(totalGold(run)))}
              ${tally(zh ? '造成伤害' : 'Damage', String(run.stats.damageDealt))}
              ${tally(zh ? '黑匣子积分' : 'Black-Box', `+${points}`)}
            </div>
          </div>
          <div class="rl-orange-bar"></div>
          ${runPlayerNums(run).map(playerBlock).join('<div class="rl-orange-bar"></div>')}
          ${chainNotices.length > 0 ? `<div class="rl-outcome" style="margin-top:6px;">★ ${chainNotices.join(' ')}</div>` : ''}
          ${unlocks.length > 0 ? `<div class="rl-outcome" style="margin-top:6px;color:#fde047;border-left-color:#fde047;">★ ${zh ? '新解锁：' : 'UNLOCKED: '}${unlocks.map((u) => formatUnlockLabel(u, lang)).join(', ')}</div>` : ''}
          ${!canDecide && this.flow.online ? `<div class="rl-wait-banner">${zh ? '等待 P1 决定…' : 'Waiting for P1…'}</div>` : ''}
        </div>
      </div>`;
    const right = canDecide
      ? `<button class="rl-btn" id="rl-sum-title">◀ ${zh ? '主菜单' : 'TITLE'}</button>
         ${won ? `<button class="rl-btn rl-btn-gold" id="rl-sum-endless">${zh ? '无尽深渊' : 'ENDLESS ABYSS'} ▶</button>` : ''}`
      : '';
    root.innerHTML = `
      <div class="rl-screen ${won ? 'rl-bg-win' : 'rl-bg-lose'}">
        <div class="rl-hero">
          <div class="rl-eyebrow"><span>${zh ? '铁血轮回' : 'IRON PROTOCOL'}</span><span class="sep">◆</span><span>${bmp(`P${run.protocol}`, 'Text2')}</span>${run.seed !== undefined ? `<span class="sep">◆</span><span>${zh ? `种子 ${formatSeedCode(run.seed)}` : `SEED ${formatSeedCode(run.seed)}`}</span>` : ''}</div>
          <div class="rl-hero-title-wrap">
            ${sprite('Flag', won ? 0 : 8, 0.75)}
            <h1 class="rl-hero-title${won ? '' : ' danger'}">${won ? (zh ? '战役胜利' : 'MISSION COMPLETE') : zh ? '战车损毁' : 'MISSION FAILED'}</h1>
            ${sprite('Flag', won ? 0 : 8, 0.75)}
          </div>
        </div>
        <div class="rl-stage-main">${body}</div>
        <div class="rl-console-bar"><span></span><div style="display:flex;gap:4px;">${right}</div></div>
      </div>`;
    this.bind(root, '#rl-sum-title', () => {
      this.sfx('Select');
      this.flow.dispatch({ t: 'summary_title' });
    });
    this.bind(root, '#rl-sum-endless', () => {
      this.sfx('SignIn');
      this.flow.dispatch({ t: 'summary_endless' });
    });
  }
}

