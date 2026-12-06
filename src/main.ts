import { isTauri } from '@tauri-apps/api/core';
import {
  BattleDefinition,
  BattleManager,
  OFFICIAL_BATTLE_ID,
  ROGUELIKE_BATTLE_ID,
  createBattleProvider,
} from './data/battleManager';
import {
  DEFAULT_OPTIONS,
  GameEngine,
  GameOptions,
  HighScoreEntry,
  OnlineMatchConfig,
  PlayerProfile,
  SaveSlotData,
} from './engine/gameEngine';
import { SoundManager } from './audio/soundManager';
import { InputManager, emptyInput } from './input/inputManager';
import { LockstepSession } from './net/lockstepSession';
import { OnlineLobbyConfig, computeStagesHash } from './net/protocol';
import { WebRtcTransport } from './net/webrtcTransport';
import { AssetLoader } from './render/assetLoader';
import { Renderer } from './render/renderer';
import { I18N, Lang } from './i18n';
import {
  ModHost,
  PersistedModState,
  ROGUELIKE_MOD_ID,
  STORAGE_MOD_STATE,
  ironProtocolMod,
  loadExternalMods,
  resolveLocalizedText,
} from './mods';

const STORAGE_OPTIONS = 'tank1d22_options_v1';
const STORAGE_HISCORE = 'tank1d22_hiscore_v1';
const STORAGE_SAVES = 'tank1d22_saves_v1';
const STORAGE_AUTOSAVE = 'tank1d22_autosave_v1';
const STORAGE_ONLINE_AUTOSAVE = 'tank1d22_online_autosave_v1';
const STORAGE_LANG = 'tank1d22_lang_v1';
const MANUAL_SLOT_COUNT = 6;

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // Ignore storage quota errors
  }
}

function detectDefaultLang(): Lang {
  const saved = loadJson<string | null>(STORAGE_LANG, null);
  if (saved === 'en' || saved === 'zh') return saved;
  return navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

function registerAssetServiceWorker(): void {
  const isProd = Boolean((import.meta as ImportMeta & { env?: { PROD?: boolean } }).env?.PROD);
  if (!isProd || isTauri() || !('serviceWorker' in navigator)) return;
  void navigator.serviceWorker.register('./sw.js').catch(() => {
    // Ignore registration errors (e.g. non-HTTPS origin or private browsing)
  });
}

async function bootstrap(): Promise<void> {
  registerAssetServiceWorker();
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const canvasFrame = document.getElementById('canvas-frame') as HTMLElement;
  const loadingOverlay = document.getElementById('loading-overlay') as HTMLElement;
  const loadingStatus = document.getElementById('loading-status') as HTMLElement;
  const loadingBar = document.getElementById('loading-bar') as HTMLElement;

  // Menu screens are laid out on the native 640x480 grid and zoomed as a whole to match the canvas scale
  const applyUiZoom = () => {
    const z = Math.min(canvasFrame.clientWidth / 640, canvasFrame.clientHeight / 480);
    if (z > 0) document.documentElement.style.setProperty('--ui-zoom', String(z));
  };
  new ResizeObserver(applyUiZoom).observe(canvasFrame);
  applyUiZoom();

  let currentLang: Lang = detectDefaultLang();
  const tr = () => I18N[currentLang];

  const setProgress = (pct: number, msg: string) => {
    loadingBar.style.width = `${Math.min(100, pct)}%`;
    loadingStatus.textContent = msg;
  };

  const assets = new AssetLoader();
  const manifest = await assets.loadAll(setProgress);

  setProgress(82, tr().loadingText);
  const sound = new SoundManager();
  await sound.preload(manifest.audio);

  setProgress(92, tr().loadingText);
  const battleManager = new BattleManager();
  await battleManager.loadBuiltInBattles();

  const getBattleName = (battle: BattleDefinition): string => {
    const t = tr();
    return battle.nameKey ? t[battle.nameKey] : resolveLocalizedText(battle.name, currentLang);
  };

  const getBattleNameById = (battleId?: string, fallback?: string): string => {
    const id = battleId || OFFICIAL_BATTLE_ID;
    const def = battleManager.getBattle(id);
    if (def) return getBattleName(def);
    return fallback || tr().battleMissing;
  };

  const getBattleDesc = (battle: BattleDefinition): string => {
    const t = tr();
    if (battle.descriptionKey) return t[battle.descriptionKey];
    if (battle.description) return resolveLocalizedText(battle.description, currentLang);
    return battle.mode === 'random' || battle.mode === 'roguelike'
      ? t.stageEndlessHint
      : t.battleStageCount(battle.stageCount);
  };

  const savedOpts: GameOptions = { ...DEFAULT_OPTIONS, ...loadJson<Partial<GameOptions>>(STORAGE_OPTIONS, {}) };
  const savedScores = loadJson<HighScoreEntry[]>(STORAGE_HISCORE, []);
  const rawSlots = loadJson<(SaveSlotData | null)[]>(STORAGE_SAVES, []);
  const saveSlots: (SaveSlotData | null)[] = Array.from(
    { length: MANUAL_SLOT_COUNT },
    (_, i) => rawSlots[i] ?? null
  );
  let autoSaveSlot: SaveSlotData | null = loadJson<SaveSlotData | null>(STORAGE_AUTOSAVE, null);
  let onlineAutoSave: SaveSlotData | null = loadJson<SaveSlotData | null>(STORAGE_ONLINE_AUTOSAVE, null);
  let activeManualSlotIdx: number | null = null;
  let inspectedBattleId: string = OFFICIAL_BATTLE_ID;

  /** Iron Protocol battle already lost (defeat curtain, score or game-over screen): no save may be written anymore */
  const isRoguelikeRunLost = (): boolean =>
    engine.battleMode === 'roguelike' &&
    (engine.state === 'game_over' ||
      (engine.state === 'stage_out' && engine.stageOut?.won === false) ||
      (engine.state === 'stage_score' && engine.stageScore?.won === false));

  /** Deletes every save (auto, online auto, manual) that belongs to the Iron Protocol run that was just lost */
  const purgeLostRoguelikeRunSaves = (): void => {
    const runIdOf = (slot: SaveSlotData | null | undefined) =>
      (slot?.modData?.[ROGUELIKE_MOD_ID] as { runId?: number } | undefined)?.runId;
    const lostRunId = runIdOf({ modData: engine.modData } as SaveSlotData);
    const isRoguelike = (slot: SaveSlotData | null) => slot?.battleId === ROGUELIKE_BATTLE_ID;
    // Runs saved before runIds existed: drop the slots this session was writing to
    const belongsToRun = (slot: SaveSlotData | null, isCurrentSlot: boolean) =>
      isRoguelike(slot) && (lostRunId ? runIdOf(slot) === lostRunId : isCurrentSlot);

    if (belongsToRun(autoSaveSlot, true)) {
      autoSaveSlot = null;
      saveJson(STORAGE_AUTOSAVE, null);
    }
    if (belongsToRun(onlineAutoSave, true)) {
      onlineAutoSave = null;
      saveJson(STORAGE_ONLINE_AUTOSAVE, null);
    }
    let manualChanged = false;
    for (let i = 0; i < MANUAL_SLOT_COUNT; i++) {
      if (belongsToRun(saveSlots[i], i === activeManualSlotIdx)) {
        saveSlots[i] = null;
        manualChanged = true;
      }
    }
    if (manualChanged) saveJson(STORAGE_SAVES, saveSlots);
    activeManualSlotIdx = null;
  };

  const input = new InputManager();
  const renderer = new Renderer(canvas, assets);
  renderer.hideLegacyTitleText = true;
  renderer.lang = currentLang;

  // ---------- Overlays & Modals ----------
  const startMenuOverlay = document.getElementById('start-menu-overlay') as HTMLElement;
  const pauseMenuOverlay = document.getElementById('pause-menu-overlay') as HTMLElement;

  const modalOptions = document.getElementById('modal-options') as HTMLElement;
  const modalHelp = document.getElementById('modal-help') as HTMLElement;
  const modalSaveLoad = document.getElementById('modal-saveload') as HTMLElement;
  const modalNewGame = document.getElementById('modal-new-game') as HTMLElement;
  const modalStage = document.getElementById('modal-stage') as HTMLElement;
  const modalOnline = document.getElementById('modal-online') as HTMLElement;
  const modalMods = document.getElementById('modal-mods') as HTMLElement;
  const modOverlayRoot = document.getElementById('mod-overlay-root') as HTMLElement;
  const allModals = [modalOptions, modalHelp, modalSaveLoad, modalNewGame, modalStage, modalOnline, modalMods];

  let pauseMenuOpen = false;
  let wasPausedBeforeModal = false;
  let reopenPauseMenuAfterModal = false;

  // ---------- Online Co-op State ----------
  let onlineSession: LockstepSession | null = null;
  let refreshOnlineLobbyWarnings: (() => void) | null = null;
  let pendingTransport: WebRtcTransport | null = null;
  let savedLocalOptionsBeforeOnline: GameOptions | null = null;
  let onlineDisconnectedInMatch = false;
  let onlineDisconnectReason = '';

  const isOnlinePlaying = () => Boolean(onlineSession && onlineSession.phase === 'playing');
  const isOnlineActive = () => Boolean(onlineSession && onlineSession.phase !== 'disconnected');

  const isModOverlayOpen = () => !modOverlayRoot.classList.contains('hidden');
  const anyModalOpen = () => allModals.some((m) => !m.classList.contains('hidden'));

  const persistAutoSave = (): void => {
    if (!engine.hasActiveRun || isRoguelikeRunLost()) return;
    const snap = engine.exportSaveSlot(getBattleNameById(engine.battleId));
    if (isOnlinePlaying()) {
      onlineAutoSave = snap;
      saveJson(STORAGE_ONLINE_AUTOSAVE, onlineAutoSave);
    } else {
      autoSaveSlot = snap;
      saveJson(STORAGE_AUTOSAVE, autoSaveSlot);
      if (activeManualSlotIdx !== null && activeManualSlotIdx >= 0 && activeManualSlotIdx < MANUAL_SLOT_COUNT) {
        saveSlots[activeManualSlotIdx] = snap;
        saveJson(STORAGE_SAVES, saveSlots);
      }
    }
  };

  const defaultBattle = battleManager.getDefaultBattle();
  const engine = new GameEngine(defaultBattle.stages, {
    onPlaySfx: (name, volumeScale) => sound.play(name, volumeScale),
    onAutoSaveRequest: () => persistAutoSave(),
    onStateChange: (state) => {
      if (state === 'hiscore' && !isOnlinePlaying()) {
        saveJson(STORAGE_HISCORE, engine.highScores);
      }
      // Iron Protocol is permadeath: once a battle is lost (results screen starts) the run's saves are gone
      if (isRoguelikeRunLost()) purgeLostRoguelikeRunSaves();
      // Vanilla/Random campaigns checkpoint at stage_intro; Roguelike checkpoints at the Sector Map / intermission screens
      if (state === 'stage_intro' && engine.hasActiveRun && engine.battleMode !== 'roguelike') {
        persistAutoSave();
      }
      if (engine.currentStage?.bgBitmap) void assets.ensureMapImage(engine.currentStage.bgBitmap);
      if (engine.currentStage?.siBitmap) void assets.ensureMapImage(engine.currentStage.siBitmap);
      syncOverlaysWithEngineState();
    },
  });

  engine.setBattle(defaultBattle);
  engine.splashStageFallback = battleManager.getOfficialSplashStage();
  engine.options = { ...savedOpts, startStage: 1, randomStages: false };
  engine.highScores = savedScores;
  sound.setVolume(savedOpts.volume / 100);
  canvas.style.imageRendering = engine.options.crispScaling ? 'pixelated' : 'auto';

  // ---------- ModHost Setup & Persistence ----------
  const modHost = new ModHost(engine, {
    overlayContainer: modOverlayRoot,
    battles: battleManager,
    getLang: () => currentLang,
    // A mod overlay closing on Title (e.g. leaving an Iron Protocol run) must bring the Start Menu back
    onOverlayChange: () => syncOverlaysWithEngineState(),
  });
  modHost.register(ironProtocolMod);
  // Desktop build: external mods from `mods/<folder>/manifest.json` next to the executable (no-op on web)
  const externalModScan = await loadExternalMods(modHost);
  modHost.applyPersistedState(loadJson<PersistedModState | null>(STORAGE_MOD_STATE, null));
  // Linked Roguelike battle mode starts inactive until a Roguelike battle is launched or loaded
  if (engine.battleMode !== 'roguelike' && modHost.get(ROGUELIKE_MOD_ID)?.enabled) {
    modHost.setEnabled(ROGUELIKE_MOD_ID, false);
  }
  modHost.onChange(() => {
    saveJson(STORAGE_MOD_STATE, modHost.exportPersistedState());
    refreshStartMenuContent();
    if (!modalMods.classList.contains('hidden')) renderModsModal();
    // Mods may add/remove battles (api.registerBattle)
    if (!modalNewGame.classList.contains('hidden')) populateNewGameModal();
    if (!modalStage.classList.contains('hidden')) renderBattlesModal();
  });

  /** Mod a battle cannot run without (both online peers must have the same version installed) */
  const requiredModForBattle = (battle: BattleDefinition | undefined): string | null =>
    battle?.ownerModId ?? (battle?.mode === 'roguelike' ? ROGUELIKE_MOD_ID : null);
  const modDisplayName = (modId: string): string => {
    const rec = modHost.get(modId);
    return rec ? resolveLocalizedText(rec.manifest.name, currentLang) : modId;
  };

  /** Dual-entry linking: automatically mount built-in Roguelike Mod for roguelike battles and unmount for vanilla campaigns */
  const syncRoguelikeModForBattle = (battle: BattleDefinition): void => {
    const shouldEnable = battle.mode === 'roguelike';
    const current = modHost.get(ROGUELIKE_MOD_ID)?.enabled ?? false;
    if (current !== shouldEnable) {
      modHost.setEnabled(ROGUELIKE_MOD_ID, shouldEnable);
    }
  };

  const loadSlotIntoEngine = (slot: SaveSlotData, manualIdx: number | null): boolean => {
    const battleId = slot.battleId || OFFICIAL_BATTLE_ID;
    const battle = battleManager.getBattle(battleId);
    if (!battle) return false;
    activeManualSlotIdx = manualIdx;
    syncRoguelikeModForBattle(battle);
    engine.setBattle(battle);
    engine.loadSaveSlot(slot);
    return true;
  };

  const unlockOnce = () => {
    void sound.unlock();
    window.removeEventListener('pointerdown', unlockOnce);
    window.removeEventListener('keydown', unlockOnce);
  };
  window.addEventListener('pointerdown', unlockOnce);
  window.addEventListener('keydown', unlockOnce);

  // ---------- i18n Application ----------
  const optLang = document.getElementById('opt-language') as HTMLSelectElement;
  const optDiff = document.getElementById('opt-difficulty') as HTMLSelectElement;
  const optCredits = document.getElementById('opt-credits') as HTMLSelectElement;
  const optSpeed = document.getElementById('opt-speed') as HTMLSelectElement;
  const optP1Name = document.getElementById('opt-p1-name') as HTMLInputElement;
  const optP2Name = document.getElementById('opt-p2-name') as HTMLInputElement;
  const optShadow = document.getElementById('opt-shadow') as HTMLInputElement;
  const optShadowVal = document.getElementById('opt-shadow-val') as HTMLElement;
  const optVolume = document.getElementById('opt-volume') as HTMLInputElement;
  const optVolVal = document.getElementById('opt-vol-val') as HTMLElement;
  const optMute = document.getElementById('opt-mute') as HTMLInputElement;
  const optFriendly = document.getElementById('opt-friendly-fire') as HTMLInputElement;
  const optFriendlyFlag = document.getElementById('opt-friendly-flag') as HTMLInputElement;
  const optShowFps = document.getElementById('opt-show-fps') as HTMLInputElement;
  const optCrisp = document.getElementById('opt-crt-filter') as HTMLInputElement;
  const optModeValue = document.getElementById('opt-mode-value') as HTMLElement;
  const btnDropToSingle = document.getElementById('btn-drop-to-single') as HTMLButtonElement;

  const newGameBattleSel = document.getElementById('new-game-battle') as HTMLSelectElement;
  const newGameBattleDesc = document.getElementById('new-game-battle-desc') as HTMLElement;
  const newGameSlotSel = document.getElementById('new-game-slot') as HTMLSelectElement;
  const newGamePlayersSel = document.getElementById('new-game-players') as HTMLSelectElement;
  const newGameDiffSel = document.getElementById('new-game-diff') as HTMLSelectElement;
  const newGameSeedField = document.getElementById('new-game-seed-field') as HTMLElement;
  const newGameSeedInput = document.getElementById('new-game-seed') as HTMLInputElement;
  const btnNewGameSeedRand = document.getElementById('btn-new-game-seed-rand') as HTMLButtonElement;

  const parseNewGameSeed = (raw: string): number | undefined => {
    const s = raw.trim();
    if (!s) return undefined;
    if (/^\d+$/.test(s)) {
      const n = Number(s);
      if (Number.isFinite(n)) return (n >>> 0) || 1;
    }
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0) || 1;
  };

  function applyLanguage(): void {
    const t = tr();
    renderer.lang = currentLang;
    document.documentElement.lang = currentLang === 'zh' ? 'zh-CN' : 'en';
    document.title = t.pageTitle;

    document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n') as keyof typeof t | null;
      if (key && typeof t[key] === 'string') {
        el.textContent = t[key] as string;
      }
    });

    // Update localized option labels inside Settings selects
    Array.from(optDiff.options).forEach((o, i) => {
      o.textContent = t.difficulties[i] ?? o.textContent;
    });
    Array.from(optSpeed.options).forEach((o, i) => {
      o.textContent = t.speeds[i] ?? o.textContent;
    });
    if (optCredits.options[0]) optCredits.options[0].textContent = t.creditsZero;
    const lastCred = optCredits.options[optCredits.options.length - 1];
    if (lastCred) lastCred.textContent = t.creditsUnlimited;

    // Update localized option labels inside New Game modal
    Array.from(newGameDiffSel.options).forEach((o, i) => {
      o.textContent = t.difficulties[i] ?? o.textContent;
    });
    if (newGamePlayersSel.options[0]) newGamePlayersSel.options[0].textContent = t.newGame1P;
    if (newGamePlayersSel.options[1]) newGamePlayersSel.options[1].textContent = t.newGame2P;
    newGameSeedInput.placeholder = t.newGameSeedPlaceholder;
    onlineOptSeed.placeholder = t.newGameSeedPlaceholder;

    // Update localized labels inside Online Lobby selects & placeholders
    Array.from(onlineOptDiff.options).forEach((o, i) => {
      o.textContent = t.difficulties[i] ?? o.textContent;
    });
    Array.from(onlineOptSpeed.options).forEach((o, i) => {
      o.textContent = t.speeds[i] ?? o.textContent;
    });
    if (onlineOptCredits.options[0]) onlineOptCredits.options[0].textContent = t.creditsZero;
    const lastOnlineCred = onlineOptCredits.options[onlineOptCredits.options.length - 1];
    if (lastOnlineCred) lastOnlineCred.textContent = t.creditsUnlimited;
    onlineHostAnswer.placeholder = t.onlinePasteReplyPlaceholder;
    onlineJoinOffer.placeholder = t.onlinePasteOfferPlaceholder;

    updateCoopModeAction();
    refreshStartMenuContent();
    if (pauseMenuOpen) refreshPauseMenuContent();
    if (!modalSaveLoad.classList.contains('hidden')) renderSaveSlots();
    if (!modalNewGame.classList.contains('hidden')) populateNewGameModal();
    if (!modalStage.classList.contains('hidden')) renderBattlesModal();
    if (!modalMods.classList.contains('hidden')) renderModsModal();
    if (onlineSession && onlineSession.phase === 'lobby') {
      const isHost = onlineSession.role === 'host';
      onlineLobbyRoleNote.textContent = isHost ? t.onlineHostOnlyNote : t.onlineGuestSyncNote;
      populateOnlineBattleSelect();
      populateOnlineSaveSelect();
      if (isHost) syncHostSaveSelectionUI();
      refreshOnlineLobbyWarnings?.();
    }
  }

  // ---------- Start Menu & Pause Menu State ----------
  const menuBtnContinue = document.getElementById('menu-btn-continue') as HTMLButtonElement;
  const continueMeta = document.getElementById('continue-meta') as HTMLElement;
  const modsActiveMeta = document.getElementById('mods-active-meta') as HTMLElement;

  let startMenuFocusIdx = 0;
  let pauseMenuFocusIdx = 0;

  function getVisibleMenuButtons(container: HTMLElement, selector: string): HTMLButtonElement[] {
    return Array.from(container.querySelectorAll<HTMLButtonElement>(selector)).filter(
      (btn) => !btn.classList.contains('hidden')
    );
  }

  function applyMenuFocus(container: HTMLElement, selector: string, index: number): number {
    const items = getVisibleMenuButtons(container, selector);
    if (items.length === 0) return 0;
    const clamped = ((index % items.length) + items.length) % items.length;
    items.forEach((btn, i) => btn.classList.toggle('focused', i === clamped));
    return clamped;
  }

  function refreshStartMenuContent(): void {
    const t = tr();
    if (engine.canContinueFromTitle()) {
      menuBtnContinue.classList.remove('hidden');
      const bName = getBattleNameById(engine.battleId);
      continueMeta.textContent = `(${bName} · ${t.slotStage(engine.stageNumber)})`;
    } else if (autoSaveSlot && battleManager.getBattle(autoSaveSlot.battleId || OFFICIAL_BATTLE_ID)) {
      menuBtnContinue.classList.remove('hidden');
      const bName = getBattleNameById(autoSaveSlot.battleId, autoSaveSlot.battleName);
      continueMeta.textContent = `(${bName} · ${t.slotStage(autoSaveSlot.stageNumber)})`;
    } else {
      menuBtnContinue.classList.add('hidden');
    }
    const activeModCount = modHost.getActiveModCount();
    modsActiveMeta.textContent = activeModCount > 0 ? `(${activeModCount})` : '';
    startMenuFocusIdx = applyMenuFocus(startMenuOverlay, '.title-menu-item', startMenuFocusIdx);
  }

  function refreshPauseMenuContent(): void {
    const t = tr();
    const info = document.getElementById('pause-stage-info') as HTMLElement;
    const diffName = t.difficulties[engine.difficulty] ?? '';
    const bName = getBattleNameById(engine.battleId);
    info.textContent = `${bName} · ${t.slotStage(engine.stageNumber)} · ${diffName}`;

    // In online mode, Save is allowed (Load is disabled in-match); Restart Stage is Host-only
    const online = isOnlinePlaying();
    const restartBtn = pauseMenuOverlay.querySelector<HTMLButtonElement>('[data-pause-action="restart"]');
    if (restartBtn) restartBtn.classList.toggle('hidden', online && onlineSession?.role !== 'host');

    pauseMenuFocusIdx = applyMenuFocus(pauseMenuOverlay, '.pause-menu-item', pauseMenuFocusIdx);
  }

  function openPauseMenu(): void {
    if (engine.state !== 'playing' && engine.state !== 'stage_intro') return;
    if (isOnlinePlaying()) {
      onlineSession?.requestPause();
    } else {
      engine.paused = true;
    }
    pauseMenuOpen = true;
    renderer.hideCanvasPauseBanner = true;
    pauseMenuFocusIdx = 0;
    refreshPauseMenuContent();
    pauseMenuOverlay.classList.remove('hidden');
  }

  function closePauseMenu(resumeGame = true): void {
    pauseMenuOpen = false;
    renderer.hideCanvasPauseBanner = false;
    pauseMenuOverlay.classList.add('hidden');
    if (resumeGame && (engine.state === 'playing' || engine.state === 'stage_intro')) {
      if (isOnlinePlaying()) {
        onlineSession?.requestResume();
      } else {
        engine.paused = false;
      }
    }
    canvas.focus();
  }

  function syncOverlaysWithEngineState(): void {
    const isTitle = engine.state === 'title';
    const isInGame =
      engine.state === 'playing' ||
      engine.state === 'stage_intro' ||
      engine.state === 'stage_out' ||
      engine.state === 'stage_score';

    if (isTitle && !anyModalOpen() && !isModOverlayOpen()) {
      refreshStartMenuContent();
      startMenuOverlay.classList.remove('hidden');
    } else {
      startMenuOverlay.classList.add('hidden');
    }

    if (!isInGame && pauseMenuOpen) {
      pauseMenuOpen = false;
      renderer.hideCanvasPauseBanner = false;
      pauseMenuOverlay.classList.add('hidden');
    }
  }

  // Clicking on canvas during attract mode (Splash/Hiscore) returns to Title
  canvas.addEventListener('pointerdown', () => {
    if (engine.state === 'splash' || engine.state === 'hiscore') {
      sound.play('Select');
      engine.returnToTitle();
    }
  });

  // ---------- Modals Management ----------
  const openModal = (modal: HTMLElement) => {
    if (!anyModalOpen()) {
      wasPausedBeforeModal = engine.paused;
      reopenPauseMenuAfterModal = pauseMenuOpen;
      if (engine.state === 'playing' || engine.state === 'stage_intro') {
        engine.paused = true;
      }
    }
    for (const m of allModals) m.classList.add('hidden');
    pauseMenuOverlay.classList.add('hidden');
    startMenuOverlay.classList.add('hidden');
    modal.classList.remove('hidden');
  };

  const closeAllModals = () => {
    for (const m of allModals) m.classList.add('hidden');
    if (reopenPauseMenuAfterModal && (engine.state === 'playing' || engine.state === 'stage_intro')) {
      pauseMenuOpen = true;
      engine.paused = true;
      renderer.hideCanvasPauseBanner = true;
      refreshPauseMenuContent();
      pauseMenuOverlay.classList.remove('hidden');
    } else if (engine.state === 'playing' || engine.state === 'stage_intro') {
      engine.paused = wasPausedBeforeModal;
    }
    reopenPauseMenuAfterModal = false;
    syncOverlaysWithEngineState();
    canvas.focus();
  };

  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.play('Select');
      // Restore saved language if cancelled from Options without saving
      const persistedLang = detectDefaultLang();
      if (currentLang !== persistedLang) {
        currentLang = persistedLang;
        applyLanguage();
      }
      closeAllModals();
    });
  });

  // ---------- Start Menu Actions ----------
  function executeStartMenuAction(action: string, twoPlayers = false): void {
    void sound.unlock();
    sound.play('Select');
    switch (action) {
      case 'continue':
        if (engine.canContinueFromTitle()) {
          engine.startOrContinueFromTitle(1);
        } else if (autoSaveSlot) {
          loadSlotIntoEngine(autoSaveSlot, null);
        }
        syncOverlaysWithEngineState();
        canvas.focus();
        break;
      case 'start-local':
        openNewGameModal(twoPlayers);
        break;
      case 'open-online':
        openOnlineModal();
        break;
      case 'open-load':
        renderSaveSlots();
        openModal(modalSaveLoad);
        break;
      case 'open-stages':
        renderBattlesModal();
        openModal(modalStage);
        break;
      case 'open-mods':
        renderModsModal();
        openModal(modalMods);
        break;
      case 'show-hiscore':
        engine.showHiscore();
        syncOverlaysWithEngineState();
        canvas.focus();
        break;
      case 'show-demo':
        engine.startSplashDemo();
        syncOverlaysWithEngineState();
        canvas.focus();
        break;
      case 'open-help':
        openModal(modalHelp);
        break;
      case 'open-options':
        populateOptionsModal();
        openModal(modalOptions);
        break;
    }
  }

  startMenuOverlay.querySelectorAll<HTMLButtonElement>('[data-menu-action]').forEach((btn) => {
    btn.addEventListener('pointerenter', () => {
      const items = getVisibleMenuButtons(startMenuOverlay, '.title-menu-item');
      const idx = items.indexOf(btn);
      if (idx >= 0 && idx !== startMenuFocusIdx) {
        startMenuFocusIdx = applyMenuFocus(startMenuOverlay, '.title-menu-item', idx);
      }
    });
    btn.addEventListener('click', () => {
      const act = btn.getAttribute('data-menu-action');
      if (act) executeStartMenuAction(act);
    });
  });

  // ---------- Mod Manager Modal ----------
  const modsListEl = document.getElementById('mods-list') as HTMLElement;
  const modsCountSub = document.getElementById('mods-count-sub') as HTMLElement;
  const modsStatusMsg = document.getElementById('mods-status-msg') as HTMLElement;
  const btnModsDisableAll = document.getElementById('btn-mods-disable-all') as HTMLButtonElement;

  // External mods that failed to load stay listed until the next launch
  modsStatusMsg.textContent = externalModScan.errors.join('\n');
  modsStatusMsg.classList.add('error');
  modsStatusMsg.classList.toggle('hidden', externalModScan.errors.length === 0);

  function renderModsModal(): void {
    const t = tr();
    const mods = modHost.listMods();
    const activeCount = modHost.getActiveModCount();
    modsCountSub.textContent = `(${t.modsActiveSummary(activeCount, mods.length)})`;
    btnModsDisableAll.disabled = activeCount === 0;

    modsListEl.innerHTML = '';
    if (mods.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'mods-empty';
      empty.textContent = t.modsEmpty;
      modsListEl.appendChild(empty);
      return;
    }

    mods.forEach((rec, idx) => {
      const card = document.createElement('div');
      card.className = `mod-card${rec.active ? ' active' : ''}`;

      const toggleWrap = document.createElement('label');
      toggleWrap.className = 'mod-card-toggle';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = rec.enabled;
      checkbox.addEventListener('change', () => {
        sound.play('Select');
        modHost.setEnabled(rec.manifest.id, checkbox.checked);
      });
      toggleWrap.appendChild(checkbox);

      const info = document.createElement('div');
      info.className = 'mod-card-info';

      const head = document.createElement('div');
      head.className = 'mod-card-head';

      const nameEl = document.createElement('span');
      nameEl.className = 'mod-card-name';
      nameEl.textContent = resolveLocalizedText(rec.manifest.name, currentLang) || rec.manifest.id;
      head.appendChild(nameEl);

      const verEl = document.createElement('span');
      verEl.className = 'mod-badge';
      verEl.textContent = `v${rec.manifest.version}`;
      head.appendChild(verEl);

      const srcEl = document.createElement('span');
      srcEl.className = `mod-badge${rec.manifest.source === 'custom' ? ' custom' : ''}`;
      srcEl.textContent =
        rec.manifest.source === 'custom' ? t.modsSourceCustom : t.modsSourceBuiltin;
      head.appendChild(srcEl);

      if (rec.manifest.author) {
        const authorEl = document.createElement('span');
        authorEl.className = 'mod-card-author';
        authorEl.textContent = `by ${rec.manifest.author}`;
        head.appendChild(authorEl);
      }

      info.appendChild(head);

      const descText = resolveLocalizedText(rec.manifest.description, currentLang);
      if (descText) {
        const descEl = document.createElement('div');
        descEl.className = 'mod-card-desc';
        descEl.textContent = descText;
        info.appendChild(descEl);
      }

      if (rec.manifest.dependencies && rec.manifest.dependencies.length > 0) {
        const depsEl = document.createElement('div');
        depsEl.className = 'mod-card-deps';
        depsEl.textContent = t.modsDepsLabel(rec.manifest.dependencies.join(', '));
        info.appendChild(depsEl);
      }

      if (rec.error) {
        const errEl = document.createElement('div');
        errEl.className = 'mod-card-error';
        errEl.textContent = rec.error;
        info.appendChild(errEl);
      }

      const actions = document.createElement('div');
      actions.className = 'mod-card-actions';

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'game-btn mod-order-btn';
      upBtn.textContent = '▲';
      upBtn.title = t.modsMoveUp;
      upBtn.disabled = idx === 0;
      upBtn.addEventListener('click', () => {
        sound.play('Select');
        modHost.moveOrder(rec.manifest.id, -1);
      });
      actions.appendChild(upBtn);

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'game-btn mod-order-btn';
      downBtn.textContent = '▼';
      downBtn.title = t.modsMoveDown;
      downBtn.disabled = idx === mods.length - 1;
      downBtn.addEventListener('click', () => {
        sound.play('Select');
        modHost.moveOrder(rec.manifest.id, 1);
      });
      actions.appendChild(downBtn);

      card.appendChild(toggleWrap);
      card.appendChild(info);
      card.appendChild(actions);
      modsListEl.appendChild(card);
    });
  }

  btnModsDisableAll.addEventListener('click', () => {
    sound.play('Select');
    modHost.disableAll();
  });

  // ---------- Pause Menu Actions ----------
  function executePauseMenuAction(action: string): void {
    sound.play('Select');
    switch (action) {
      case 'resume':
        closePauseMenu(true);
        break;
      case 'save':
        renderSaveSlots();
        openModal(modalSaveLoad);
        break;
      case 'restart':
        closePauseMenu(true);
        if (isOnlinePlaying()) {
          onlineSession?.hostRestartStage();
        } else {
          engine.restartCurrentStage();
        }
        syncOverlaysWithEngineState();
        canvas.focus();
        break;
      case 'help':
        openModal(modalHelp);
        break;
      case 'options':
        populateOptionsModal();
        openModal(modalOptions);
        break;
      case 'quit-title':
        closePauseMenu(false);
        if (isOnlineActive() || onlineDisconnectedInMatch) {
          if (isOnlinePlaying()) persistAutoSave();
          cleanupOnlineSession(true);
        } else {
          persistAutoSave();
          engine.returnToTitle();
          syncOverlaysWithEngineState();
        }
        break;
    }
  }

  pauseMenuOverlay.querySelectorAll<HTMLButtonElement>('[data-pause-action]').forEach((btn) => {
    btn.addEventListener('pointerenter', () => {
      const items = getVisibleMenuButtons(pauseMenuOverlay, '.pause-menu-item');
      const idx = items.indexOf(btn);
      if (idx >= 0 && idx !== pauseMenuFocusIdx) {
        pauseMenuFocusIdx = applyMenuFocus(pauseMenuOverlay, '.pause-menu-item', idx);
      }
    });
    btn.addEventListener('click', () => {
      const act = btn.getAttribute('data-pause-action');
      if (act) executePauseMenuAction(act);
    });
  });

  // ---------- Settings Dialog ----------
  document.querySelectorAll('[data-opt-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-opt-tab');
      document.querySelectorAll('[data-opt-tab]').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`opt-tab-${target}`)?.classList.add('active');
    });
  });

  /** Reflects the current run's player mode and gates the "revert to single player" settings action */
  function updateCoopModeAction(): void {
    const t = tr();
    const coop = engine.hasActiveRun && (engine.twoPlayerMode || engine.players[1].joined);
    optModeValue.textContent = !engine.hasActiveRun
      ? t.optModeNone
      : coop
        ? t.optModeCoop
        : t.optModeSolo;
    let blockedLabel = '';
    if (isOnlinePlaying()) blockedLabel = t.optDropOnlineBlocked;
    else if (engine.battleMode === 'roguelike' && coop) blockedLabel = t.optDropRogueBlocked;
    else if (!engine.hasActiveRun) blockedLabel = t.optDropNoRun;
    else if (!coop) blockedLabel = t.optDropSoloDone;
    btnDropToSingle.disabled = blockedLabel !== '';
    btnDropToSingle.textContent = blockedLabel || t.optDropToSingle;
  }

  const populateOptionsModal = () => {
    const o = engine.options;
    optLang.value = currentLang;
    optDiff.value = String(o.difficulty);
    optCredits.value = String(o.credits);
    optSpeed.value = String(o.gameSpeed);
    optP1Name.value = o.p1Name;
    optP2Name.value = o.p2Name;
    optShadow.value = String(o.shadowAlpha);
    optShadowVal.textContent = `${Math.round((o.shadowAlpha / 255) * 100)}%`;
    optVolume.value = String(o.volume);
    optVolVal.textContent = `${o.volume}%`;
    optMute.checked = sound.muted;
    optFriendly.checked = o.friendlyFire;
    optFriendlyFlag.checked = o.friendlyFlagDamage;
    optShowFps.checked = o.showFps;
    optCrisp.checked = o.crispScaling;
    updateCoopModeAction();
  };

  optLang.addEventListener('change', () => {
    const v = optLang.value;
    if (v === 'en' || v === 'zh') {
      currentLang = v;
      applyLanguage();
    }
  });

  optShadow.addEventListener('input', () => {
    optShadowVal.textContent = `${Math.round((Number(optShadow.value) / 255) * 100)}%`;
  });
  optVolume.addEventListener('input', () => {
    optVolVal.textContent = `${optVolume.value}%`;
  });

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      void canvasFrame.requestFullscreen?.();
    } else {
      void document.exitFullscreen?.();
    }
  };
  document.getElementById('btn-opt-fullscreen')!.addEventListener('click', toggleFullscreen);

  document.getElementById('btn-save-options')!.addEventListener('click', () => {
    const chosenLang = optLang.value === 'zh' ? 'zh' : 'en';
    currentLang = chosenLang;
    saveJson(STORAGE_LANG, currentLang);

    const nextLocalOpts: GameOptions = {
      difficulty: Number(optDiff.value),
      credits: Number(optCredits.value),
      gameSpeed: Number(optSpeed.value),
      startStage: 1,
      p1Name: optP1Name.value.trim() || 'Player 1',
      p2Name: optP2Name.value.trim() || 'Player 2',
      shadowAlpha: Number(optShadow.value),
      volume: Number(optVolume.value),
      friendlyFire: optFriendly.checked,
      friendlyFlagDamage: optFriendlyFlag.checked,
      showFps: optShowFps.checked,
      randomStages: engine.battleMode === 'random' || engine.battleMode === 'roguelike',
      crispScaling: optCrisp.checked,
    };

    if (isOnlinePlaying()) {
      // Never mutate simulation-affecting options mid-match in online lockstep; only apply local A/V & UI prefs
      engine.options.shadowAlpha = nextLocalOpts.shadowAlpha;
      engine.options.volume = nextLocalOpts.volume;
      engine.options.showFps = nextLocalOpts.showFps;
      engine.options.crispScaling = nextLocalOpts.crispScaling;
      if (savedLocalOptionsBeforeOnline) {
        savedLocalOptionsBeforeOnline = { ...nextLocalOpts };
      }
    } else {
      engine.options = nextLocalOpts;
    }
    sound.setVolume(nextLocalOpts.volume / 100);
    sound.setMuted(optMute.checked);
    canvas.style.imageRendering = nextLocalOpts.crispScaling ? 'pixelated' : 'auto';
    saveJson(STORAGE_OPTIONS, nextLocalOpts);
    applyLanguage();
    sound.play('Select');
    closeAllModals();
  });

  btnDropToSingle.addEventListener('click', () => {
    if (btnDropToSingle.disabled) return;
    // Engine removes P2 from the playfield; passing Fire/Join on P2 can still drop back in later
    if (engine.leaveCoopMode()) updateCoopModeAction();
  });

  document.getElementById('btn-reset-hiscore')!.addEventListener('click', () => {
    engine.highScores = [];
    saveJson(STORAGE_HISCORE, []);
    sound.play('Select');
  });

  // ---------- Help Dialog Tabs ----------
  document.querySelectorAll('[data-help-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-help-tab');
      document.querySelectorAll('[data-help-tab]').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.help-pane').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`help-tab-${target}`)?.classList.add('active');
    });
  });

  // ---------- Multi-Slot Save / Load ----------
  const canCurrentlySave = () => engine.state === 'playing' || engine.state === 'stage_intro';

  function formatPlayerSummary(p: PlayerProfile): string {
    const t = tr();
    const parts = [
      `${p.score}`,
      t.slotLives(p.lives),
      t.slotArmor(p.armor),
    ];
    if (p.specialWeapon > 0 && p.specialAmmo > 0) {
      parts.push(`${t.weapons[p.specialWeapon] ?? ''}:${p.specialAmmo}`);
    }
    if (p.auxItem > 0 && t.auxItems[p.auxItem]) {
      parts.push(t.auxItems[p.auxItem]);
    }
    return parts.join(' ');
  }

  const createSlotRow = (
    slot: SaveSlotData | null,
    label: string,
    isAuto: boolean,
    onSave?: () => void,
    onLoad?: () => void,
    onDelete?: () => void,
    onNew?: () => void
  ): HTMLElement => {
    const t = tr();
    const row = document.createElement('div');
    row.className = `save-slot${isAuto ? ' save-slot-auto' : ''}`;

    const info = document.createElement('div');
    info.className = 'save-slot-info';

    const head = document.createElement('div');
    head.className = 'save-slot-head';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'slot-name';
    nameSpan.textContent = label;
    head.append(nameSpan);

    let battleAvailable = true;
    if (slot) {
      const battleId = slot.battleId || OFFICIAL_BATTLE_ID;
      const battleDef = battleManager.getBattle(battleId);
      battleAvailable = Boolean(battleDef);

      const battleBadge = document.createElement('span');
      battleBadge.className = `slot-battle-tag${battleAvailable ? '' : ' slot-battle-missing'}`;
      battleBadge.textContent = getBattleNameById(battleId, slot.battleName);
      head.append(battleBadge);

      const diffName = t.difficulties[slot.difficulty] ?? '';
      const titleSpan = document.createElement('span');
      titleSpan.className = 'slot-title';
      const unlockedCount = slot.unlockedStages?.length ?? 1;
      const progressStr = battleDef && battleDef.mode === 'campaign' && battleDef.stageCount > 0
        ? ` (${t.slotUnlocked(unlockedCount, battleDef.stageCount)})`
        : '';
      titleSpan.textContent = `${t.slotStage(slot.stageNumber)}${progressStr} · ${diffName} · ${t.slotCredits(slot.creditsLeft)}`;
      head.append(titleSpan);

      const meta = document.createElement('div');
      meta.className = 'save-slot-meta';
      const p1Text = `P1 ${formatPlayerSummary(slot.players[0])}`;
      const p2Text = slot.twoPlayerMode || slot.players[1].joined
        ? ` | P2 ${formatPlayerSummary(slot.players[1])}`
        : '';
      meta.textContent = `${p1Text}${p2Text} · ${slot.savedAt}`;
      info.append(head, meta);
    } else {
      const empty = document.createElement('span');
      empty.className = 'slot-empty';
      empty.textContent = t.slotEmpty;
      head.append(empty);
      info.append(head);
    }

    const actions = document.createElement('div');
    actions.className = 'save-slot-actions';

    if (onNew && !slot && !canCurrentlySave()) {
      const newBtn = document.createElement('button');
      newBtn.className = 'game-btn game-btn-gold';
      newBtn.textContent = t.btnNewSlot;
      newBtn.addEventListener('click', onNew);
      actions.append(newBtn);
    }

    if (onSave) {
      const saveBtn = document.createElement('button');
      saveBtn.className = 'game-btn';
      saveBtn.textContent = t.btnSave;
      saveBtn.disabled = !canCurrentlySave();
      saveBtn.addEventListener('click', onSave);
      actions.append(saveBtn);
    }

    if (onLoad) {
      const loadBtn = document.createElement('button');
      loadBtn.className = 'game-btn game-btn-gold';
      loadBtn.textContent = t.btnLoad;
      loadBtn.disabled = !slot || !battleAvailable || isOnlinePlaying();
      loadBtn.addEventListener('click', onLoad);
      actions.append(loadBtn);
    }

    if (onDelete && slot) {
      const delBtn = document.createElement('button');
      delBtn.className = 'game-btn game-btn-danger';
      delBtn.textContent = t.btnDelete;
      delBtn.addEventListener('click', onDelete);
      actions.append(delBtn);
    }

    row.append(info, actions);
    return row;
  };

  const renderSaveSlots = () => {
    const t = tr();
    const container = document.getElementById('save-slots') as HTMLElement;
    container.innerHTML = '';

    container.append(
      createSlotRow(
        autoSaveSlot,
        t.slotAuto,
        true,
        undefined,
        () => {
          if (!autoSaveSlot) return;
          sound.play('Select');
          reopenPauseMenuAfterModal = false;
          pauseMenuOpen = false;
          renderer.hideCanvasPauseBanner = false;
          if (loadSlotIntoEngine(autoSaveSlot, null)) {
            closeAllModals();
          }
        }
      )
    );

    for (let i = 0; i < MANUAL_SLOT_COUNT; i++) {
      const slot = saveSlots[i];
      container.append(
        createSlotRow(
          slot,
          `${t.slotPrefix} ${i + 1}`,
          false,
          () => {
            activeManualSlotIdx = i;
            saveSlots[i] = engine.exportSaveSlot(getBattleNameById(engine.battleId));
            saveJson(STORAGE_SAVES, saveSlots);
            sound.play('Select');
            renderSaveSlots();
            refreshStartMenuContent();
          },
          () => {
            if (!slot) return;
            sound.play('Select');
            reopenPauseMenuAfterModal = false;
            pauseMenuOpen = false;
            renderer.hideCanvasPauseBanner = false;
            if (loadSlotIntoEngine(slot, i)) {
              closeAllModals();
            }
          },
          () => {
            saveSlots[i] = null;
            if (activeManualSlotIdx === i) activeManualSlotIdx = null;
            saveJson(STORAGE_SAVES, saveSlots);
            sound.play('Select');
            renderSaveSlots();
            refreshStartMenuContent();
          },
          () => {
            sound.play('Select');
            openNewGameModal(false, i);
          }
        )
      );
    }
  };

  // Export & Import JSON Backup
  document.getElementById('btn-export-saves')!.addEventListener('click', () => {
    const payload = { version: '1.2.2', autoSave: autoSaveSlot, slots: saveSlots };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tank1d22-saves.json';
    a.click();
    URL.revokeObjectURL(url);
  });

  const fileImportSaves = document.getElementById('file-import-saves') as HTMLInputElement;
  document.getElementById('btn-import-saves')!.addEventListener('click', () => fileImportSaves.click());
  fileImportSaves.addEventListener('change', async () => {
    const file = fileImportSaves.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as {
        autoSave?: SaveSlotData | null;
        slots?: (SaveSlotData | null)[];
      };
      if (Array.isArray(parsed.slots)) {
        for (let i = 0; i < MANUAL_SLOT_COUNT; i++) saveSlots[i] = parsed.slots[i] ?? null;
        saveJson(STORAGE_SAVES, saveSlots);
      }
      if (parsed.autoSave) {
        autoSaveSlot = parsed.autoSave;
        saveJson(STORAGE_AUTOSAVE, autoSaveSlot);
      }
      sound.play('Select');
      renderSaveSlots();
      refreshStartMenuContent();
    } catch {
      // Ignore malformed JSON
    }
    fileImportSaves.value = '';
  });

  // ---------- New Battle / Create Save Slot Modal ----------
  const updateNewGameBattleDesc = () => {
    const battle = battleManager.getBattle(newGameBattleSel.value) ?? battleManager.getDefaultBattle();
    newGameBattleDesc.textContent = getBattleDesc(battle);
    const usesSeed = battle.mode === 'roguelike' || battle.mode === 'random';
    newGameSeedField.classList.toggle('hidden', !usesSeed);
  };

  const populateNewGameModal = (preferredBattleId?: string, preferredSlot?: number | 'auto') => {
    const t = tr();
    const prevBattle = preferredBattleId ?? newGameBattleSel.value;
    const prevSlot = preferredSlot !== undefined ? String(preferredSlot) : newGameSlotSel.value;

    newGameBattleSel.innerHTML = '';
    for (const b of battleManager.getAllBattles()) {
      const opt = document.createElement('option');
      opt.value = b.id;
      const tag =
        b.mode === 'roguelike'
          ? t.battleRoguelikeTag
          : b.mode === 'random'
            ? t.battleEndlessTag
            : t.battleStageCount(b.stageCount);
      opt.textContent = `${getBattleName(b)} (${tag})`;
      newGameBattleSel.append(opt);
    }
    if (Array.from(newGameBattleSel.options).some((o) => o.value === prevBattle)) {
      newGameBattleSel.value = prevBattle;
    } else {
      newGameBattleSel.value = OFFICIAL_BATTLE_ID;
    }

    newGameSlotSel.innerHTML = '';
    let firstEmptySlot: string | null = null;
    for (let i = 0; i < MANUAL_SLOT_COUNT; i++) {
      const opt = document.createElement('option');
      opt.value = String(i);
      const baseLabel = `${t.slotPrefix} ${i + 1}`;
      if (saveSlots[i]) {
        opt.textContent = t.newGameSlotOverwrite(`${baseLabel} · ${getBattleNameById(saveSlots[i]!.battleId, saveSlots[i]!.battleName)}`);
      } else {
        opt.textContent = `${baseLabel} (${t.slotEmpty})`;
        if (firstEmptySlot === null) firstEmptySlot = String(i);
      }
      newGameSlotSel.append(opt);
    }
    const autoOpt = document.createElement('option');
    autoOpt.value = 'auto';
    autoOpt.textContent = t.newGameSlotAutoOnly;
    newGameSlotSel.append(autoOpt);

    if (preferredSlot !== undefined) {
      newGameSlotSel.value = String(preferredSlot);
    } else if (prevSlot && Array.from(newGameSlotSel.options).some((o) => o.value === prevSlot)) {
      newGameSlotSel.value = prevSlot;
    } else {
      newGameSlotSel.value = firstEmptySlot ?? 'auto';
    }

    updateNewGameBattleDesc();
  };

  function openNewGameModal(twoPlayers: boolean, targetSlot?: number | 'auto'): void {
    newGamePlayersSel.value = twoPlayers ? '2' : '1';
    newGameDiffSel.value = String(engine.options.difficulty);
    newGameSeedInput.value = '';
    populateNewGameModal(engine.battleId, targetSlot);
    openModal(modalNewGame);
  }

  newGameBattleSel.addEventListener('change', updateNewGameBattleDesc);
  btnNewGameSeedRand.addEventListener('click', () => {
    sound.play('Select');
    newGameSeedInput.value = String(((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 1);
  });

  document.getElementById('btn-new-game-start')!.addEventListener('click', () => {
    void sound.unlock();
    sound.play('Select');
    const battle = battleManager.getBattle(newGameBattleSel.value) ?? battleManager.getDefaultBattle();
    const twoPlayers = newGamePlayersSel.value === '2';
    const diff = Number(newGameDiffSel.value);
    const slotVal = newGameSlotSel.value;
    const customSeed =
      battle.mode === 'roguelike' || battle.mode === 'random' ? parseNewGameSeed(newGameSeedInput.value) : undefined;

    engine.options.difficulty = diff;
    engine.options.startStage = battle.hasSplashRecord ? 1 : 0;
    saveJson(STORAGE_OPTIONS, engine.options);

    activeManualSlotIdx = slotVal === 'auto' ? null : Number(slotVal);
    syncRoguelikeModForBattle(battle);
    engine.setBattle(battle);

    reopenPauseMenuAfterModal = false;
    pauseMenuOpen = false;
    renderer.hideCanvasPauseBanner = false;
    closeAllModals();
    engine.startNewGame(twoPlayers, battle.hasSplashRecord ? 1 : 0, 1, customSeed);
    syncOverlaysWithEngineState();
  });

  // ---------- Battles Manager & Read-Only Stage Progression ----------
  const getUnlockedSetForBattle = (battleId: string): { unlocked: Set<number>; currentIdx: number | null } => {
    const unlocked = new Set<number>();
    let currentIdx: number | null = null;
    if (engine.hasActiveRun && engine.battleId === battleId) {
      for (const idx of engine.unlockedStages) unlocked.add(idx);
      currentIdx = engine.stageIndex;
    }
    const checkSlot = (s: SaveSlotData | null) => {
      if (!s || (s.battleId || OFFICIAL_BATTLE_ID) !== battleId) return;
      if (Array.isArray(s.unlockedStages)) {
        for (const idx of s.unlockedStages) unlocked.add(idx);
      }
      unlocked.add(s.stageIndex);
    };
    checkSlot(autoSaveSlot);
    for (const s of saveSlots) checkSlot(s);
    return { unlocked, currentIdx };
  };

  const renderBattlesModal = () => {
    const t = tr();
    const allBattles = battleManager.getAllBattles();
    if (!battleManager.getBattle(inspectedBattleId)) {
      inspectedBattleId = OFFICIAL_BATTLE_ID;
    }
    const selected = battleManager.getBattle(inspectedBattleId) ?? battleManager.getDefaultBattle();

    const info = document.getElementById('stage-pack-info') as HTMLElement;
    const countLabel =
      selected.mode === 'roguelike'
        ? t.battleRoguelikeTag
        : selected.mode === 'random'
          ? t.battleEndlessTag
          : t.battleStageCount(selected.stageCount);
    info.textContent = `(${getBattleName(selected)} · ${countLabel})`;

    const listEl = document.getElementById('battle-list') as HTMLElement;
    listEl.innerHTML = '';
    for (const b of allBattles) {
      const card = document.createElement('div');
      card.className = `battle-card${b.id === selected.id ? ' active' : ''}`;
      card.addEventListener('click', () => {
        sound.play('Select');
        inspectedBattleId = b.id;
        renderBattlesModal();
      });

      const head = document.createElement('div');
      head.className = 'battle-card-head';

      const nameEl = document.createElement('span');
      nameEl.className = 'battle-card-name';
      nameEl.textContent = getBattleName(b);
      head.append(nameEl);

      const meta = document.createElement('div');
      meta.className = 'battle-card-meta';

      const countSpan = document.createElement('span');
      countSpan.textContent =
        b.mode === 'roguelike'
          ? t.battleRoguelikeTag
          : b.mode === 'random'
            ? t.battleEndlessTag
            : t.battleStageCount(b.stageCount);
      meta.append(countSpan);

      card.append(head, meta);
      listEl.append(card);
    }

    const hintEl = document.getElementById('battle-detail-hint') as HTMLElement;
    const grid = document.getElementById('stage-grid') as HTMLElement;
    grid.innerHTML = '';

    if (selected.mode === 'random' || selected.mode === 'roguelike') {
      hintEl.textContent = t.stageEndlessHint;
      return;
    }

    hintEl.textContent = t.stageProgressHint;
    const provider = createBattleProvider(selected);
    const playable = provider.getPlayableStages();
    const { unlocked, currentIdx } = getUnlockedSetForBattle(selected.id);

    for (const entry of playable) {
      const isCurrent = currentIdx === entry.recordIndex;
      const isUnlocked = unlocked.has(entry.recordIndex);
      const cell = document.createElement('div');
      cell.className = `stage-btn ${isCurrent ? 'stage-current' : isUnlocked ? 'stage-unlocked' : 'stage-locked'}`;
      const statusIcon = isCurrent ? '▶' : isUnlocked ? '✓' : '✕';
      const cap = (entry.stage.caption || '-').replace(/\n/g, ' ');
      cell.innerHTML = `<span class="stage-num"><span>${t.stageMapNum(entry.displayNum)}</span><span>${statusIcon}</span></span><span class="stage-cap">${isUnlocked ? cap : t.stageLocked}</span>`;
      grid.append(cell);
    }
  };

  // ---------- Online Co-op Modal & Lockstep Wiring ----------
  const onlineViewMode = document.getElementById('online-view-mode') as HTMLElement;
  const onlineViewHost = document.getElementById('online-view-host') as HTMLElement;
  const onlineViewJoin = document.getElementById('online-view-join') as HTMLElement;
  const onlineViewLobby = document.getElementById('online-view-lobby') as HTMLElement;

  const onlineLocalName = document.getElementById('online-local-name') as HTMLInputElement;
  const onlineModeStatus = document.getElementById('online-mode-status') as HTMLElement;
  const onlineHostOffer = document.getElementById('online-host-offer') as HTMLTextAreaElement;
  const onlineHostAnswer = document.getElementById('online-host-answer') as HTMLTextAreaElement;
  const onlineHostStatus = document.getElementById('online-host-status') as HTMLElement;
  const onlineJoinOffer = document.getElementById('online-join-offer') as HTMLTextAreaElement;
  const onlineJoinStep2 = document.getElementById('online-join-step2') as HTMLElement;
  const onlineJoinAnswer = document.getElementById('online-join-answer') as HTMLTextAreaElement;
  const onlineJoinStatus = document.getElementById('online-join-status') as HTMLElement;

  const onlineLobbyPing = document.getElementById('online-lobby-ping') as HTMLElement;
  const onlineLobbyRoleNote = document.getElementById('online-lobby-role-note') as HTMLElement;
  const onlineLobbyP1 = document.getElementById('online-lobby-p1') as HTMLElement;
  const onlineLobbyP2 = document.getElementById('online-lobby-p2') as HTMLElement;
  const onlineP1You = document.getElementById('online-p1-you') as HTMLElement;
  const onlineP2You = document.getElementById('online-p2-you') as HTMLElement;
  const onlineStageMismatch = document.getElementById('online-stage-mismatch') as HTMLElement;
  const onlineGuestWait = document.getElementById('online-guest-wait') as HTMLElement;

  const onlineOptDiff = document.getElementById('online-opt-diff') as HTMLSelectElement;
  const onlineOptSpeed = document.getElementById('online-opt-speed') as HTMLSelectElement;
  const onlineOptCredits = document.getElementById('online-opt-credits') as HTMLSelectElement;
  const onlineOptBattle = document.getElementById('online-opt-battle') as HTMLSelectElement;
  const onlineOptDelay = document.getElementById('online-opt-delay') as HTMLSelectElement;
  const onlineSeedField = document.getElementById('online-seed-field') as HTMLElement;
  const onlineOptSeed = document.getElementById('online-opt-seed') as HTMLInputElement;
  const btnOnlineSeedRand = document.getElementById('btn-online-seed-rand') as HTMLButtonElement;
  const onlineOptFriendly = document.getElementById('online-opt-friendly') as HTMLInputElement;
  const onlineOptFriendlyFlag = document.getElementById('online-opt-friendly-flag') as HTMLInputElement;
  const onlineOptSave = document.getElementById('online-opt-save') as HTMLSelectElement;
  const onlineLobbySavePreview = document.getElementById('online-lobby-save-preview') as HTMLElement;
  const onlineLobbyInputs = [
    onlineOptDiff,
    onlineOptSpeed,
    onlineOptCredits,
    onlineOptBattle,
    onlineOptDelay,
    onlineOptSeed,
    btnOnlineSeedRand,
    onlineOptFriendly,
    onlineOptFriendlyFlag,
  ];
  const onlineSaveLockedInputs = [
    onlineOptDiff,
    onlineOptCredits,
    onlineOptBattle,
    onlineOptSeed,
    btnOnlineSeedRand,
  ];

  const btnOnlineBack = document.getElementById('btn-online-back') as HTMLButtonElement;
  const btnOnlineDisconnect = document.getElementById('btn-online-disconnect') as HTMLButtonElement;
  const btnOnlineConnect = document.getElementById('btn-online-connect') as HTMLButtonElement;
  const btnOnlineStart = document.getElementById('btn-online-start') as HTMLButtonElement;
  const btnOnlineCancel = document.getElementById('btn-online-cancel') as HTMLButtonElement;
  const btnCopyOffer = document.getElementById('btn-copy-offer') as HTMLButtonElement;
  const btnCopyAnswer = document.getElementById('btn-copy-answer') as HTMLButtonElement;
  const btnGenerateAnswer = document.getElementById('btn-generate-answer') as HTMLButtonElement;

  const onlineHudPill = document.getElementById('online-hud-pill') as HTMLElement;
  const onlineDesyncBadge = document.getElementById('online-desync-badge') as HTMLElement;
  const onlineBanner = document.getElementById('online-banner') as HTMLElement;
  const onlineBannerText = document.getElementById('online-banner-text') as HTMLElement;
  const btnOnlineBannerSolo = document.getElementById('btn-online-banner-solo') as HTMLButtonElement;
  const btnOnlineBannerQuit = document.getElementById('btn-online-banner-quit') as HTMLButtonElement;

  type OnlineView = 'mode' | 'host' | 'join' | 'lobby';

  function setOnlineStatus(el: HTMLElement, text: string, isError = false): void {
    el.textContent = text;
    el.classList.toggle('error', isError);
  }

  function formatOnlineError(err: unknown): string {
    const t = tr();
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === 'WRONG_CODE_TYPE') return t.onlineErrWrongType;
    if (msg === 'INVALID_FORMAT' || msg === 'INVALID_SDP') return t.onlineErrInvalidCode;
    if (msg === 'CONNECTION_TIMEOUT') return t.onlineErrTimeout;
    if (msg === 'CONNECTION_CLOSED' || msg === 'closed' || msg === 'channel_closed') return t.onlineErrClosed;
    if (msg === 'HANDSHAKE_ALREADY_USED') return t.onlineErrHandshakeUsed;
    if (msg === 'WEBRTC_UNSUPPORTED' || msg === 'UNSUPPORTED_BROWSER') return t.onlineErrUnsupported;
    if (msg === 'protocol_mismatch') return t.onlineErrProtocolMismatch;
    return t.onlineErrFailed;
  }

  function formatDisconnectBanner(reason: string): string {
    const t = tr();
    if (reason === 'timeout' || reason === 'disconnected_timeout') return t.onlineDisconnectReasonTimeout;
    if (reason === 'protocol_mismatch') return t.onlineDisconnectReasonProtocol;
    if (reason === 'ice_failed' || reason === 'channel_error') return t.onlineDisconnectReasonIce;
    return t.onlineDisconnectedBanner;
  }

  async function copyTextareaValue(ta: HTMLTextAreaElement, btn: HTMLButtonElement): Promise<void> {
    const text = ta.value.trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      ta.focus();
      ta.select();
      document.execCommand('copy');
    }
    const t = tr();
    btn.textContent = t.onlineCopied;
    setTimeout(() => {
      btn.textContent = tr().onlineCopy;
    }, 1400);
  }

  function showOnlineView(view: OnlineView): void {
    onlineViewMode.classList.toggle('hidden', view !== 'mode');
    onlineViewHost.classList.toggle('hidden', view !== 'host');
    onlineViewJoin.classList.toggle('hidden', view !== 'join');
    onlineViewLobby.classList.toggle('hidden', view !== 'lobby');

    btnOnlineBack.classList.toggle('hidden', view !== 'host' && view !== 'join');
    btnOnlineDisconnect.classList.toggle('hidden', view !== 'lobby');
    btnOnlineConnect.classList.toggle('hidden', view !== 'host');
    btnOnlineStart.classList.toggle('hidden', !(view === 'lobby' && onlineSession?.role === 'host'));
    btnOnlineCancel.classList.toggle('hidden', view === 'lobby');
  }

  function formatSaveSelectLabel(prefix: string, slot: SaveSlotData): string {
    const t = tr();
    const bName = getBattleNameById(slot.battleId, slot.battleName);
    const diffName = t.difficulties[slot.difficulty] ?? '';
    return `${prefix} · ${bName} · ${t.slotStage(slot.stageNumber)} · ${diffName}`;
  }

  function populateOnlineSaveSelect(): void {
    const t = tr();
    const prev = onlineOptSave.value;
    onlineOptSave.innerHTML = '';

    const optNew = document.createElement('option');
    optNew.value = '';
    optNew.textContent = t.onlineNewGameOpt;
    onlineOptSave.append(optNew);

    if (onlineAutoSave) {
      const opt = document.createElement('option');
      opt.value = 'online_auto';
      opt.textContent = formatSaveSelectLabel(t.onlineAutoSaveLabel, onlineAutoSave);
      onlineOptSave.append(opt);
    }
    if (autoSaveSlot) {
      const opt = document.createElement('option');
      opt.value = 'auto';
      opt.textContent = formatSaveSelectLabel(t.onlineLocalAutoLabel, autoSaveSlot);
      onlineOptSave.append(opt);
    }
    for (let i = 0; i < MANUAL_SLOT_COUNT; i++) {
      const slot = saveSlots[i];
      if (!slot) continue;
      const opt = document.createElement('option');
      opt.value = `slot_${i}`;
      opt.textContent = formatSaveSelectLabel(`${t.slotPrefix} ${i + 1}`, slot);
      onlineOptSave.append(opt);
    }

    if (Array.from(onlineOptSave.options).some((o) => o.value === prev)) {
      onlineOptSave.value = prev;
    } else {
      onlineOptSave.value = '';
    }
  }

  function getSelectedOnlineSave(): { slot: SaveSlotData | null; summary: string | null } {
    const val = onlineOptSave.value;
    const selectedText = onlineOptSave.selectedOptions[0]?.textContent ?? null;
    if (val === 'online_auto' && onlineAutoSave) return { slot: onlineAutoSave, summary: selectedText };
    if (val === 'auto' && autoSaveSlot) return { slot: autoSaveSlot, summary: selectedText };
    if (val.startsWith('slot_')) {
      const idx = Number(val.slice(5));
      const slot = saveSlots[idx] ?? null;
      if (slot) return { slot, summary: selectedText };
    }
    return { slot: null, summary: null };
  }

  function populateOnlineBattleSelect(): void {
    const prev = onlineOptBattle.value;
    onlineOptBattle.innerHTML = '';
    for (const b of battleManager.getAllBattles()) {
      const opt = document.createElement('option');
      opt.value = b.id;
      opt.textContent = getBattleName(b);
      onlineOptBattle.append(opt);
    }
    if (Array.from(onlineOptBattle.options).some((o) => o.value === prev)) {
      onlineOptBattle.value = prev;
    } else {
      onlineOptBattle.value = engine.battleId || OFFICIAL_BATTLE_ID;
    }
  }

  function syncHostSaveSelectionUI(): void {
    const t = tr();
    const { slot } = getSelectedOnlineSave();
    const isHost = onlineSession?.role === 'host';
    if (slot) {
      onlineOptDiff.value = String(slot.difficulty);
      onlineOptCredits.value = String(slot.creditsLeft);
      onlineOptBattle.value = slot.battleId || OFFICIAL_BATTLE_ID;
      const b = battleManager.getBattle(onlineOptBattle.value);
      if (b) engine.setBattle(b);
    }
    const activeBattle = battleManager.getBattle(onlineOptBattle.value);
    const isRoguelikeBattle = activeBattle?.mode === 'roguelike';
    const usesSeed = activeBattle?.mode === 'roguelike' || activeBattle?.mode === 'random';
    onlineSeedField.classList.toggle('hidden', !usesSeed);
    for (const el of onlineSaveLockedInputs) {
      el.disabled = !isHost || Boolean(slot);
    }
    if (isHost && !slot && isRoguelikeBattle) {
      onlineOptCredits.disabled = true;
    }
    btnOnlineStart.textContent = slot ? t.onlineResumeBtn : t.onlineStartMatch;
  }

  function readLobbyConfigFromUI(): OnlineLobbyConfig {
    const { summary } = getSelectedOnlineSave();
    const battle = battleManager.getBattle(onlineOptBattle.value) ?? battleManager.getDefaultBattle();
    return {
      battleId: battle.id,
      stageHash: battle.mode === 'campaign' ? computeStagesHash(battle.stages) : undefined,
      difficulty: Number(onlineOptDiff.value),
      credits: Number(onlineOptCredits.value),
      gameSpeed: Number(onlineOptSpeed.value),
      startStage: battle.hasSplashRecord ? 1 : 0,
      friendlyFire: onlineOptFriendly.checked,
      friendlyFlagDamage: onlineOptFriendlyFlag.checked,
      randomStages: battle.mode === 'random' || battle.mode === 'roguelike',
      customSeedText: onlineOptSeed.value.trim(),
      inputDelayTicks: Number(onlineOptDelay.value) || 3,
      saveSlotSummary: summary,
    };
  }

  function applyLobbyConfigToUI(cfg: OnlineLobbyConfig): void {
    onlineOptDiff.value = String(cfg.difficulty);
    onlineOptCredits.value = String(cfg.credits);
    onlineOptSpeed.value = String(cfg.gameSpeed);
    if (cfg.battleId && Array.from(onlineOptBattle.options).some((o) => o.value === cfg.battleId)) {
      onlineOptBattle.value = cfg.battleId;
    }
    const activeBattle = battleManager.getBattle(onlineOptBattle.value);
    onlineSeedField.classList.toggle(
      'hidden',
      !(activeBattle?.mode === 'roguelike' || activeBattle?.mode === 'random')
    );
    if (onlineSession?.role === 'guest' || cfg.customSeedText !== undefined) {
      onlineOptSeed.value = cfg.customSeedText ?? '';
    }
    onlineOptFriendly.checked = cfg.friendlyFire;
    onlineOptFriendlyFlag.checked = cfg.friendlyFlagDamage ?? false;
    onlineOptDelay.value = String(cfg.inputDelayTicks);
    if (onlineSession?.role === 'guest') {
      onlineLobbySavePreview.textContent = cfg.saveSlotSummary ?? tr().onlineNewGameOpt;
    }
  }

  function updateOnlineHud(): void {
    const t = tr();
    if (onlineDisconnectedInMatch) {
      onlineHudPill.classList.add('hidden');
      onlineDesyncBadge.classList.add('hidden');
      onlineBanner.classList.remove('hidden');
      onlineBanner.classList.add('error');
      onlineBannerText.textContent = formatDisconnectBanner(onlineDisconnectReason);
      btnOnlineBannerSolo.classList.remove('hidden');
      btnOnlineBannerQuit.classList.remove('hidden');
      return;
    }

    if (!onlineSession || onlineSession.phase !== 'playing') {
      onlineHudPill.classList.add('hidden');
      onlineDesyncBadge.classList.add('hidden');
      onlineBanner.classList.add('hidden');
      btnOnlineBannerSolo.classList.add('hidden');
      btnOnlineBannerQuit.classList.add('hidden');
      return;
    }

    const pingStr = onlineSession.pingMs !== null ? `${onlineSession.pingMs}ms` : '--ms';
    onlineHudPill.textContent = `ONLINE · P${onlineSession.localPlayerNum} · ${pingStr}`;
    onlineHudPill.classList.remove('hidden');

    if (onlineSession.desynced) {
      onlineDesyncBadge.classList.remove('hidden');
      onlineDesyncBadge.title =
        onlineSession.desyncTick !== null
          ? t.onlineDesyncWarnTick(onlineSession.desyncTick)
          : t.onlineDesyncWarn;
    } else {
      onlineDesyncBadge.classList.add('hidden');
      onlineDesyncBadge.title = '';
    }

    if (onlineSession.reconnecting) {
      onlineBanner.classList.remove('hidden');
      onlineBanner.classList.add('error');
      onlineBannerText.textContent = t.onlineReconnectingBanner;
      btnOnlineBannerSolo.classList.add('hidden');
      btnOnlineBannerQuit.classList.add('hidden');
    } else if (onlineSession.pausedBy !== null && !pauseMenuOpen) {
      onlineBanner.classList.remove('hidden');
      onlineBanner.classList.remove('error');
      onlineBannerText.textContent = t.onlinePausedBy(onlineSession.pausedBy);
      btnOnlineBannerSolo.classList.add('hidden');
      btnOnlineBannerQuit.classList.add('hidden');
    } else if (onlineSession.stalled) {
      onlineBanner.classList.remove('hidden');
      onlineBanner.classList.remove('error');
      onlineBannerText.textContent = t.onlineWaitingPartner;
      btnOnlineBannerSolo.classList.add('hidden');
      btnOnlineBannerQuit.classList.add('hidden');
    } else {
      onlineBanner.classList.add('hidden');
      btnOnlineBannerSolo.classList.add('hidden');
      btnOnlineBannerQuit.classList.add('hidden');
    }
  }

  function cleanupOnlineSession(returnTitle = false): void {
    pendingTransport?.close();
    pendingTransport = null;
    onlineSession?.disconnect();
    onlineSession = null;
    onlineDisconnectedInMatch = false;

    if (savedLocalOptionsBeforeOnline) {
      engine.options = { ...savedLocalOptionsBeforeOnline };
      savedLocalOptionsBeforeOnline = null;
    }

    onlineHudPill.classList.add('hidden');
    onlineDesyncBadge.classList.add('hidden');
    onlineBanner.classList.add('hidden');
    btnOnlineBannerSolo.classList.add('hidden');
    btnOnlineBannerQuit.classList.add('hidden');

    if (returnTitle) {
      pauseMenuOpen = false;
      renderer.hideCanvasPauseBanner = false;
      pauseMenuOverlay.classList.add('hidden');
      for (const m of allModals) m.classList.add('hidden');
      engine.returnToTitle();
      syncOverlaysWithEngineState();
      canvas.focus();
    }
  }

  function attachConnectedSession(role: 'host' | 'guest', transport: WebRtcTransport): void {
    pendingTransport = null;
    onlineDisconnectReason = '';
    const myName = onlineLocalName.value.trim() || (role === 'host' ? 'Player 1' : 'Player 2');
    const localActiveMods = modHost
      .listMods()
      .filter((m) => m.active)
      .map((m) => m.manifest.id);
    // Every installed mod (enabled or not) + version: battles that need a mod (Iron Protocol) require a match
    const localModVersions: Record<string, string> = Object.fromEntries(
      modHost.listMods().map((m) => [m.manifest.id, m.manifest.version])
    );

    if (!savedLocalOptionsBeforeOnline) {
      savedLocalOptionsBeforeOnline = { ...engine.options };
    }

    let guestMissingHostBattle = false;
    let hostExpectedStageHash: number | null = null;

    const refreshLobbyWarnings = (sess: LockstepSession) => {
      const t = tr();
      const warnings: string[] = [];
      const selectedBattle = battleManager.getBattle(onlineOptBattle.value);
      const isProceduralBattle = selectedBattle?.mode === 'random' || selectedBattle?.mode === 'roguelike';
      const localStageHash = computeStagesHash(engine.stages);
      if (guestMissingHostBattle) {
        warnings.push(t.onlineBattleMissingGuest);
      } else if (!isProceduralBattle && role === 'guest' && hostExpectedStageHash !== null) {
        // Guest compares its synced local battle stages against the Host's expected stage hash
        if (hostExpectedStageHash !== localStageHash) {
          warnings.push(t.onlineStageMismatch);
        }
      }

      const requiredMod = requiredModForBattle(selectedBattle);
      let blocked = false;
      if (requiredMod && sess.peerModVersions !== null) {
        const mine = localModVersions[requiredMod];
        const theirs = sess.peerModVersions[requiredMod];
        if (!theirs || theirs !== mine) {
          warnings.push(t.onlineRequiredModMismatch(modDisplayName(requiredMod), mine ?? '-', theirs ?? '-'));
          blocked = true;
        }
      } else if (sess.peerActiveMods !== null && !requiredMod) {
        // Iron Protocol is auto-synced by beforeMatchStart, so ignore it when comparing non-roguelike mods
        const peerNonRl = sess.peerActiveMods.filter((id) => id !== ROGUELIKE_MOD_ID);
        const localNonRl = localActiveMods.filter((id) => id !== ROGUELIKE_MOD_ID);
        const modsEqual =
          peerNonRl.length === localNonRl.length &&
          peerNonRl.every((id, idx) => id === localNonRl[idx]);
        if (!modsEqual) {
          warnings.push(t.onlineModMismatch);
        }
      }
      btnOnlineStart.disabled = blocked;

      if (warnings.length > 0) {
        onlineStageMismatch.textContent = warnings.join(' ');
        onlineStageMismatch.classList.remove('hidden');
      } else {
        onlineStageMismatch.classList.add('hidden');
      }
    };

    refreshOnlineLobbyWarnings = () => refreshLobbyWarnings(session);
    const session = new LockstepSession(
      role,
      transport,
      engine,
      myName,
      {
        onPeerHello: (peerName) => {
          if (role === 'host') {
            onlineLobbyP1.textContent = session.localName;
            onlineLobbyP2.textContent = peerName;
            session.sendLobbyConfig(readLobbyConfigFromUI());
          } else {
            onlineLobbyP1.textContent = peerName;
            onlineLobbyP2.textContent = session.localName;
          }
          refreshLobbyWarnings(session);
        },
        onLobbyConfig: (cfg) => {
          if (role === 'guest') {
            guestMissingHostBattle = false;
            hostExpectedStageHash = cfg.stageHash ?? null;
            if (cfg.battleId) {
              const b = battleManager.getBattle(cfg.battleId);
              if (b) {
                engine.setBattle(b);
              } else {
                guestMissingHostBattle = true;
              }
            }
            applyLobbyConfigToUI(cfg);
            refreshLobbyWarnings(session);
          }
        },
        beforeMatchStart: (cfg, slot) => {
          const b = battleManager.getBattle(slot?.battleId || cfg.battleId || OFFICIAL_BATTLE_ID);
          if (b) {
            syncRoguelikeModForBattle(b);
            engine.setBattle(b);
          }
        },
        onMatchStarted: () => {
          void sound.unlock();
          onlineDisconnectedInMatch = false;
          onlineDisconnectReason = '';
          reopenPauseMenuAfterModal = false;
          pauseMenuOpen = false;
          renderer.hideCanvasPauseBanner = false;
          for (const m of allModals) m.classList.add('hidden');
          syncOverlaysWithEngineState();
          updateOnlineHud();
          canvas.focus();
        },
        onPauseChanged: (pausedBy) => {
          if (pausedBy === null && pauseMenuOpen) {
            pauseMenuOpen = false;
            renderer.hideCanvasPauseBanner = false;
            pauseMenuOverlay.classList.add('hidden');
            canvas.focus();
          }
          updateOnlineHud();
        },
        onReturnLobby: () => {
          pauseMenuOpen = false;
          renderer.hideCanvasPauseBanner = false;
          pauseMenuOverlay.classList.add('hidden');
          populateOnlineSaveSelect();
          if (onlineSession?.role === 'host') {
            if (onlineAutoSave) {
              onlineOptSave.value = 'online_auto';
            }
            syncHostSaveSelectionUI();
            onlineSession.sendLobbyConfig(readLobbyConfigFromUI());
          }
          showOnlineView('lobby');
          openModal(modalOnline);
          updateOnlineHud();
        },
        onPingUpdate: (pingMs) => {
          onlineLobbyPing.textContent = `${pingMs} ms`;
          updateOnlineHud();
        },
        onConnectionStateChange: () => {
          updateOnlineHud();
        },
        onDesync: () => {
          updateOnlineHud();
        },
        onDisconnect: (reason) => {
          onlineDisconnectReason = reason;
          const wasPlaying =
            engine.state === 'playing' ||
            engine.state === 'stage_intro' ||
            engine.state === 'stage_out' ||
            engine.state === 'stage_score';
          if (wasPlaying) {
            if (engine.hasActiveRun && !isRoguelikeRunLost()) {
              onlineAutoSave = engine.exportSaveSlot(getBattleNameById(engine.battleId));
              saveJson(STORAGE_ONLINE_AUTOSAVE, onlineAutoSave);
            }
            onlineDisconnectedInMatch = true;
            engine.paused = true;
            updateOnlineHud();
          } else {
            cleanupOnlineSession(false);
            showOnlineView('mode');
            setOnlineStatus(onlineModeStatus, formatDisconnectBanner(reason), true);
          }
        },
      },
      { activeMods: localActiveMods, modVersions: localModVersions }
    );

    onlineSession = session;

    // Populate lobby UI
    populateOnlineBattleSelect();
    populateOnlineSaveSelect();
    applyLobbyConfigToUI({
      battleId: engine.battleId,
      difficulty: engine.options.difficulty,
      credits: engine.options.credits,
      gameSpeed: engine.options.gameSpeed,
      startStage: engine.hasSplashRecord ? 1 : 0,
      friendlyFire: engine.options.friendlyFire,
      friendlyFlagDamage: engine.options.friendlyFlagDamage,
      randomStages: engine.battleMode === 'random' || engine.battleMode === 'roguelike',
      customSeedText: '',
      inputDelayTicks: 3,
      saveSlotSummary: null,
    });
    const isHost = role === 'host';
    onlineViewLobby.classList.toggle('is-guest', !isHost);
    onlineLobbyRoleNote.textContent = isHost ? tr().onlineHostOnlyNote : tr().onlineGuestSyncNote;
    onlineP1You.classList.toggle('hidden', !isHost);
    onlineP2You.classList.toggle('hidden', isHost);
    for (const el of onlineLobbyInputs) el.disabled = !isHost;
    onlineOptSave.classList.toggle('hidden', !isHost);
    onlineLobbySavePreview.classList.toggle('hidden', isHost);
    onlineLobbySavePreview.textContent = tr().onlineNewGameOpt;
    if (isHost) syncHostSaveSelectionUI();

    onlineGuestWait.classList.toggle('hidden', isHost);
    onlineLobbyP1.textContent = isHost ? myName : 'Player 1';
    onlineLobbyP2.textContent = isHost ? 'Player 2' : myName;
    onlineLobbyPing.textContent = '-- ms';
    onlineStageMismatch.classList.add('hidden');

    showOnlineView('lobby');
    session.sendHello();
    if (isHost) {
      session.sendLobbyConfig(readLobbyConfigFromUI());
    }
  }

  function openOnlineModal(): void {
    onlineLocalName.value = engine.options.p1Name || 'Player 1';
    setOnlineStatus(onlineModeStatus, '');
    setOnlineStatus(onlineHostStatus, '');
    setOnlineStatus(onlineJoinStatus, '');
    if (onlineSession && onlineSession.phase === 'lobby') {
      showOnlineView('lobby');
    } else {
      showOnlineView('mode');
    }
    openModal(modalOnline);
  }

  document.getElementById('btn-online-host')!.addEventListener('click', async () => {
    sound.play('Select');
    setOnlineStatus(onlineModeStatus, '');
    pendingTransport?.close();
    let transport: WebRtcTransport;
    try {
      transport = new WebRtcTransport();
    } catch (err) {
      setOnlineStatus(onlineModeStatus, formatOnlineError(err), true);
      return;
    }
    pendingTransport = transport;

    onlineHostOffer.value = tr().onlineGathering;
    onlineHostAnswer.value = '';
    btnCopyOffer.disabled = true;
    btnOnlineConnect.disabled = true;
    setOnlineStatus(onlineHostStatus, '');
    showOnlineView('host');

    try {
      const offerCode = await transport.createHostOffer();
      if (pendingTransport !== transport) return;
      onlineHostOffer.value = offerCode;
      btnCopyOffer.disabled = false;
      btnOnlineConnect.disabled = false;
      if (!transport.hasPublicCandidate) {
        setOnlineStatus(onlineHostStatus, tr().onlineWarnLocalOnly, false);
      }
    } catch (err) {
      if (pendingTransport !== transport) return;
      onlineHostOffer.value = '';
      setOnlineStatus(onlineHostStatus, formatOnlineError(err), true);
    }
  });

  document.getElementById('btn-online-join')!.addEventListener('click', () => {
    sound.play('Select');
    setOnlineStatus(onlineModeStatus, '');
    pendingTransport?.close();
    pendingTransport = null;
    onlineJoinOffer.value = '';
    onlineJoinAnswer.value = '';
    onlineJoinStep2.classList.add('hidden');
    btnGenerateAnswer.disabled = false;
    setOnlineStatus(onlineJoinStatus, '');
    showOnlineView('join');
  });

  btnCopyOffer.addEventListener('click', () => void copyTextareaValue(onlineHostOffer, btnCopyOffer));
  btnCopyAnswer.addEventListener('click', () => void copyTextareaValue(onlineJoinAnswer, btnCopyAnswer));

  btnOnlineConnect.addEventListener('click', async () => {
    const transport = pendingTransport;
    if (!transport) return;
    if (!transport.canAcceptAnswer) {
      setOnlineStatus(onlineHostStatus, tr().onlineErrHandshakeUsed, true);
      return;
    }
    const answerCode = onlineHostAnswer.value.trim();
    if (!answerCode) {
      setOnlineStatus(onlineHostStatus, tr().onlineErrInvalidCode, true);
      return;
    }
    sound.play('Select');
    btnOnlineConnect.disabled = true;
    setOnlineStatus(onlineHostStatus, tr().onlineConnecting);
    try {
      await transport.completeHostHandshake(answerCode);
      await transport.waitForOpen(20000);
      if (pendingTransport !== transport) return;
      attachConnectedSession('host', transport);
    } catch (err) {
      if (pendingTransport !== transport) return;
      btnOnlineConnect.disabled = !transport.canAcceptAnswer;
      setOnlineStatus(onlineHostStatus, formatOnlineError(err), true);
    }
  });

  btnGenerateAnswer.addEventListener('click', async () => {
    const offerCode = onlineJoinOffer.value.trim();
    if (!offerCode) {
      setOnlineStatus(onlineJoinStatus, tr().onlineErrInvalidCode, true);
      return;
    }
    sound.play('Select');
    pendingTransport?.close();
    let transport: WebRtcTransport;
    try {
      transport = new WebRtcTransport();
    } catch (err) {
      setOnlineStatus(onlineJoinStatus, formatOnlineError(err), true);
      return;
    }
    pendingTransport = transport;

    btnGenerateAnswer.disabled = true;
    setOnlineStatus(onlineJoinStatus, tr().onlineGathering);
    try {
      const answerCode = await transport.acceptOfferAndCreateAnswer(offerCode);
      if (pendingTransport !== transport) return;
      onlineJoinAnswer.value = answerCode;
      onlineJoinStep2.classList.remove('hidden');
      setOnlineStatus(
        onlineJoinStatus,
        transport.hasPublicCandidate
          ? tr().onlineWaitingHostConnect
          : `${tr().onlineWaitingHostConnect} ${tr().onlineWarnLocalOnly}`
      );

      await transport.waitForOpen(120000);
      if (pendingTransport !== transport) return;
      attachConnectedSession('guest', transport);
    } catch (err) {
      if (pendingTransport !== transport) return;
      btnGenerateAnswer.disabled = false;
      setOnlineStatus(onlineJoinStatus, formatOnlineError(err), true);
    }
  });

  for (const el of onlineLobbyInputs) {
    el.addEventListener('change', () => {
      if (onlineSession?.role === 'host' && onlineSession.phase === 'lobby') {
        if (el === onlineOptBattle) {
          const b = battleManager.getBattle(onlineOptBattle.value);
          if (b) engine.setBattle(b);
          syncHostSaveSelectionUI();
        }
        onlineSession.sendLobbyConfig(readLobbyConfigFromUI());
        refreshOnlineLobbyWarnings?.();
      }
    });
  }

  onlineOptSave.addEventListener('change', () => {
    if (onlineSession?.role === 'host' && onlineSession.phase === 'lobby') {
      syncHostSaveSelectionUI();
      onlineSession.sendLobbyConfig(readLobbyConfigFromUI());
      refreshOnlineLobbyWarnings?.();
    }
  });

  onlineOptSeed.addEventListener('input', () => {
    if (onlineSession?.role === 'host' && onlineSession.phase === 'lobby') {
      onlineSession.sendLobbyConfig(readLobbyConfigFromUI());
    }
  });

  btnOnlineSeedRand.addEventListener('click', () => {
    if (onlineSession?.role !== 'host' || onlineSession.phase !== 'lobby') return;
    sound.play('Select');
    onlineOptSeed.value = String(((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 1);
    onlineSession.sendLobbyConfig(readLobbyConfigFromUI());
  });

  btnOnlineStart.addEventListener('click', () => {
    if (!onlineSession || onlineSession.role !== 'host' || onlineSession.phase !== 'lobby') return;
    sound.play('Select');
    const lobby = readLobbyConfigFromUI();
    const { slot } = getSelectedOnlineSave();
    const battleId = slot?.battleId || lobby.battleId || OFFICIAL_BATTLE_ID;
    const chosenBattle = battleManager.getBattle(battleId) ?? battleManager.getDefaultBattle();
    if (btnOnlineStart.disabled) return;
    syncRoguelikeModForBattle(chosenBattle);
    engine.setBattle(chosenBattle);
    const usesSeed = !slot && (chosenBattle.mode === 'roguelike' || chosenBattle.mode === 'random');
    const parsedCustom = usesSeed ? parseNewGameSeed(onlineOptSeed.value) : undefined;
    const seed = parsedCustom ?? (((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 1);
    const config: OnlineMatchConfig = {
      seed,
      ...(parsedCustom !== undefined ? { customSeed: true } : {}),
      battleId: chosenBattle.id,
      difficulty: lobby.difficulty,
      credits: lobby.credits,
      gameSpeed: lobby.gameSpeed,
      startStage: chosenBattle.hasSplashRecord ? 1 : 0,
      friendlyFire: lobby.friendlyFire,
      friendlyFlagDamage: lobby.friendlyFlagDamage ?? false,
      randomStages: chosenBattle.mode === 'random' || chosenBattle.mode === 'roguelike',
      p1Name: onlineSession.localName,
      p2Name: onlineSession.peerName,
    };
    onlineSession.hostStartMatch(config, lobby.inputDelayTicks, slot ?? undefined);
  });

  btnOnlineBack.addEventListener('click', () => {
    sound.play('Select');
    pendingTransport?.close();
    pendingTransport = null;
    showOnlineView('mode');
  });

  const closeOnlineModalAndReset = () => {
    sound.play('Select');
    cleanupOnlineSession(false);
    closeAllModals();
  };

  btnOnlineDisconnect.addEventListener('click', closeOnlineModalAndReset);
  btnOnlineCancel.addEventListener('click', closeOnlineModalAndReset);
  document.getElementById('btn-online-close')!.addEventListener('click', closeOnlineModalAndReset);
  btnOnlineBannerSolo.addEventListener('click', () => {
    sound.play('Select');
    cleanupOnlineSession(false);
    engine.paused = false;
    canvas.focus();
  });
  btnOnlineBannerQuit.addEventListener('click', () => {
    sound.play('Select');
    cleanupOnlineSession(true);
  });

  // Finish loading & initialize language
  applyLanguage();
  setProgress(100, '');
  loadingOverlay.classList.add('hidden');
  syncOverlaysWithEngineState();
  canvas.focus();

  // Background-tab lockstep ticker: browsers pause requestAnimationFrame in hidden tabs,
  // but keep setInterval running when WebRTC is active so switching tabs won't stall your partner.
  let bgLastTime = performance.now();
  window.setInterval(() => {
    const now = performance.now();
    const dt = now - bgLastTime;
    bgLastTime = now;
    if (!document.hidden) return;
    if (onlineSession && onlineSession.phase === 'playing') {
      onlineSession.update(dt, emptyInput());
    } else if (onlineSession && onlineSession.phase === 'lobby') {
      onlineSession.update(dt, emptyInput());
    }
  }, 20);

  // ---------- Main RAF Loop ----------
  let lastTime = performance.now();
  let fps = 60;
  let fpsFrames = 0;
  let fpsTimer = 0;

  const frame = (now: number) => {
    const dt = now - lastTime;
    lastTime = now;

    fpsFrames++;
    fpsTimer += dt;
    if (fpsTimer >= 500) {
      fps = (fpsFrames * 1000) / fpsTimer;
      fpsFrames = 0;
      fpsTimer = 0;
    }

    // Legacy power-user F-keys
    if (input.consumeJustPressed('F1')) {
      sound.play('Select');
      if (!modalHelp.classList.contains('hidden')) closeAllModals();
      else openModal(modalHelp);
    }
    if (input.consumeJustPressed('F4')) toggleFullscreen();
    if (input.consumeJustPressed('F5')) {
      engine.options.showFps = !engine.options.showFps;
      saveJson(STORAGE_OPTIONS, engine.options);
    }
    if (input.consumeJustPressed('F9')) {
      sound.play('Select');
      if (!modalOptions.classList.contains('hidden')) closeAllModals();
      else {
        populateOptionsModal();
        openModal(modalOptions);
      }
    }

    let handledEscape = false;
    if (input.consumeJustPressed('Escape')) {
      handledEscape = true;
      sound.play('Select');
      if (anyModalOpen()) {
        if (!modalOnline.classList.contains('hidden')) {
          cleanupOnlineSession(false);
        }
        const persistedLang = detectDefaultLang();
        if (currentLang !== persistedLang) {
          currentLang = persistedLang;
          applyLanguage();
        }
        closeAllModals();
      } else if (isModOverlayOpen()) {
        // Keep active Mod UI overlays (e.g. Roguelike Sector Map / Shop / Draft) from being bypassed by ESC
      } else if (pauseMenuOpen) {
        closePauseMenu(true);
      } else if (engine.state === 'playing' || engine.state === 'stage_intro') {
        openPauseMenu();
      } else if (engine.state !== 'title') {
        if (isOnlineActive() || onlineDisconnectedInMatch) {
          cleanupOnlineSession(true);
        } else {
          engine.returnToTitle();
        }
      }
    }

    if (onlineSession && onlineSession.phase === 'lobby') {
      onlineSession.update(dt, emptyInput());
    }

    // Pause Menu keyboard navigation
    if (!anyModalOpen() && pauseMenuOpen && !handledEscape) {
      const navUp = input.consumeJustPressed('ArrowUp') || input.consumeJustPressed('KeyW');
      const navDown = input.consumeJustPressed('ArrowDown') || input.consumeJustPressed('KeyS');
      const navConfirm =
        input.consumeJustPressed('Enter') ||
        input.consumeJustPressed('NumpadEnter') ||
        input.consumeJustPressed('Space') ||
        input.consumeJustPressed('KeyU') ||
        input.consumeJustPressed('KeyJ');

      if (navUp) {
        sound.play('Select');
        pauseMenuFocusIdx = applyMenuFocus(pauseMenuOverlay, '.pause-menu-item', pauseMenuFocusIdx - 1);
      } else if (navDown) {
        sound.play('Select');
        pauseMenuFocusIdx = applyMenuFocus(pauseMenuOverlay, '.pause-menu-item', pauseMenuFocusIdx + 1);
      } else if (navConfirm) {
        const items = getVisibleMenuButtons(pauseMenuOverlay, '.pause-menu-item');
        items[pauseMenuFocusIdx]?.click();
      } else if (input.consumeJustPressed('KeyP')) {
        closePauseMenu(true);
      }
      if (isOnlinePlaying()) {
        onlineSession!.update(dt, emptyInput());
      } else {
        engine.update(0, emptyInput(), emptyInput());
      }
    } else if (!anyModalOpen() && !pauseMenuOpen && !isModOverlayOpen() && !handledEscape) {
      const p1 = input.getP1Input();
      const p2 = input.getP2Input();

      if (isOnlinePlaying()) {
        if (input.consumeJustPressed('KeyP') && engine.state === 'playing') {
          if (onlineSession!.pausedBy === null) onlineSession!.requestPause();
          else onlineSession!.requestResume();
        }
        // Both Host (P1) and Guest (P2) use standard P1 controls in online mode
        onlineSession!.update(dt, p1);
        updateOnlineHud();
      } else if (onlineDisconnectedInMatch) {
        updateOnlineHud();
      } else if (engine.state === 'splash' || engine.state === 'hiscore') {
        if (
          p1.fireNormal || p1.fireSpecial || p2.fireNormal || p2.fireSpecial ||
          input.consumeJustPressed('Enter') ||
          input.consumeJustPressed('NumpadEnter') ||
          input.consumeJustPressed('Space') ||
          input.consumeJustPressed('KeyU') ||
          input.consumeJustPressed('KeyI') ||
          input.consumeJustPressed('KeyJ') ||
          input.consumeJustPressed('Numpad4') ||
          input.consumeJustPressed('Numpad5') ||
          input.consumeJustPressed('Numpad1')
        ) {
          sound.play('Select');
          engine.returnToTitle();
        } else {
          engine.update(dt, emptyInput(), emptyInput());
        }
      } else if (engine.state === 'title') {
        const navUp = input.consumeJustPressed('ArrowUp') || input.consumeJustPressed('KeyW');
        const navDown = input.consumeJustPressed('ArrowDown') || input.consumeJustPressed('KeyS');
        const direct1P = input.consumeJustPressed('Digit1');
        const direct2P = input.consumeJustPressed('Digit2');
        const navConfirm =
          input.consumeJustPressed('Enter') ||
          input.consumeJustPressed('NumpadEnter') ||
          input.consumeJustPressed('Space') ||
          input.consumeJustPressed('KeyU') ||
          input.consumeJustPressed('KeyJ') ||
          input.consumeJustPressed('Numpad4') ||
          input.consumeJustPressed('Numpad1');

        if (navUp) {
          sound.play('Select');
          startMenuFocusIdx = applyMenuFocus(startMenuOverlay, '.title-menu-item', startMenuFocusIdx - 1);
        } else if (navDown) {
          sound.play('Select');
          startMenuFocusIdx = applyMenuFocus(startMenuOverlay, '.title-menu-item', startMenuFocusIdx + 1);
        } else if (direct1P) {
          executeStartMenuAction('start-local');
        } else if (direct2P) {
          executeStartMenuAction('start-local', true);
        } else if (navConfirm) {
          const items = getVisibleMenuButtons(startMenuOverlay, '.title-menu-item');
          if (items[startMenuFocusIdx]) {
            items[startMenuFocusIdx].click();
          } else {
            void sound.unlock();
            engine.startOrContinueFromTitle(1);
          }
        } else {
          engine.update(dt, emptyInput(), emptyInput());
        }
      } else {
        if (input.consumeJustPressed('KeyP') && engine.state === 'playing') {
          engine.paused = !engine.paused;
        }
        engine.update(dt, p1, p2);
      }
    } else {
      engine.update(0, emptyInput(), emptyInput());
    }

    input.clearJustPressed();
    renderer.render(engine, fps);
    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}

void bootstrap();
