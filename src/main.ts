import { StageData, parseStageDat } from './data/stageLoader';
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
import { OnlineLobbyConfig } from './net/protocol';
import { WebRtcTransport } from './net/webrtcTransport';
import { AssetLoader } from './render/assetLoader';
import { Renderer } from './render/renderer';
import { I18N, Lang } from './i18n';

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

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const canvasFrame = document.getElementById('canvas-frame') as HTMLElement;
  const loadingOverlay = document.getElementById('loading-overlay') as HTMLElement;
  const loadingStatus = document.getElementById('loading-status') as HTMLElement;
  const loadingBar = document.getElementById('loading-bar') as HTMLElement;

  let currentLang: Lang = detectDefaultLang();
  const tr = () => I18N[currentLang];

  const setProgress = (pct: number, msg: string) => {
    loadingBar.style.width = `${Math.min(100, pct)}%`;
    loadingStatus.textContent = msg;
  };

  const assets = new AssetLoader();
  const manifest = await assets.loadAll(setProgress);
  void assets.ensureMapImage('stagewin.bmp');
  void assets.ensureMapImage('stagelose.bmp');

  setProgress(82, tr().loadingText);
  const sound = new SoundManager();
  await sound.preload(manifest.audio);

  setProgress(92, tr().loadingText);
  let stages: StageData[] = [];
  let customPackName: string | null = null;
  try {
    const resp = await fetch('/assets/data/Stage.dat');
    if (resp.ok) {
      const ab = await resp.arrayBuffer();
      stages = parseStageDat(ab);
    }
  } catch (err) {
    console.error('Failed to load Stage.dat', err);
  }

  const savedOpts: GameOptions = { ...DEFAULT_OPTIONS, ...loadJson<Partial<GameOptions>>(STORAGE_OPTIONS, {}) };
  const savedScores = loadJson<HighScoreEntry[]>(STORAGE_HISCORE, []);
  const rawSlots = loadJson<(SaveSlotData | null)[]>(STORAGE_SAVES, []);
  const saveSlots: (SaveSlotData | null)[] = Array.from(
    { length: MANUAL_SLOT_COUNT },
    (_, i) => rawSlots[i] ?? null
  );
  let autoSaveSlot: SaveSlotData | null = loadJson<SaveSlotData | null>(STORAGE_AUTOSAVE, null);
  let onlineAutoSave: SaveSlotData | null = loadJson<SaveSlotData | null>(STORAGE_ONLINE_AUTOSAVE, null);

  const input = new InputManager();
  const renderer = new Renderer(canvas, assets);
  renderer.hideLegacyTitleText = true;

  // ---------- Overlays & Modals ----------
  const startMenuOverlay = document.getElementById('start-menu-overlay') as HTMLElement;
  const pauseMenuOverlay = document.getElementById('pause-menu-overlay') as HTMLElement;

  const modalOptions = document.getElementById('modal-options') as HTMLElement;
  const modalHelp = document.getElementById('modal-help') as HTMLElement;
  const modalSaveLoad = document.getElementById('modal-saveload') as HTMLElement;
  const modalStage = document.getElementById('modal-stage') as HTMLElement;
  const modalOnline = document.getElementById('modal-online') as HTMLElement;
  const allModals = [modalOptions, modalHelp, modalSaveLoad, modalStage, modalOnline];

  let pauseMenuOpen = false;
  let wasPausedBeforeModal = false;
  let reopenPauseMenuAfterModal = false;

  // ---------- Online Co-op State ----------
  let onlineSession: LockstepSession | null = null;
  let pendingTransport: WebRtcTransport | null = null;
  let savedLocalOptionsBeforeOnline: GameOptions | null = null;
  let onlineDisconnectedInMatch = false;

  const isOnlinePlaying = () => Boolean(onlineSession && onlineSession.phase === 'playing');
  const isOnlineActive = () => Boolean(onlineSession && onlineSession.phase !== 'disconnected');

  const anyModalOpen = () => allModals.some((m) => !m.classList.contains('hidden'));

  const engine = new GameEngine(stages, {
    onPlaySfx: (name) => sound.play(name),
    onStateChange: (state) => {
      if (state === 'hiscore' && !isOnlinePlaying()) {
        saveJson(STORAGE_HISCORE, engine.highScores);
      }
      if (state === 'stage_intro' && engine.hasActiveRun) {
        if (isOnlinePlaying()) {
          onlineAutoSave = engine.exportSaveSlot();
          saveJson(STORAGE_ONLINE_AUTOSAVE, onlineAutoSave);
        } else {
          autoSaveSlot = engine.exportSaveSlot();
          saveJson(STORAGE_AUTOSAVE, autoSaveSlot);
        }
      }
      if (engine.currentStage?.bgBitmap) void assets.ensureMapImage(engine.currentStage.bgBitmap);
      if (engine.currentStage?.siBitmap) void assets.ensureMapImage(engine.currentStage.siBitmap);
      syncOverlaysWithEngineState();
    },
  });

  engine.options = savedOpts;
  engine.highScores = savedScores;
  sound.setVolume(savedOpts.volume / 100);
  canvas.style.imageRendering = engine.options.crispScaling ? 'pixelated' : 'auto';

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
  const optStartStage = document.getElementById('opt-start-stage') as HTMLInputElement;
  const optP1Name = document.getElementById('opt-p1-name') as HTMLInputElement;
  const optP2Name = document.getElementById('opt-p2-name') as HTMLInputElement;
  const optShadow = document.getElementById('opt-shadow') as HTMLInputElement;
  const optShadowVal = document.getElementById('opt-shadow-val') as HTMLElement;
  const optVolume = document.getElementById('opt-volume') as HTMLInputElement;
  const optVolVal = document.getElementById('opt-vol-val') as HTMLElement;
  const optMute = document.getElementById('opt-mute') as HTMLInputElement;
  const optFriendly = document.getElementById('opt-friendly-fire') as HTMLInputElement;
  const optShowFps = document.getElementById('opt-show-fps') as HTMLInputElement;
  const optRandom = document.getElementById('opt-random-stages') as HTMLInputElement;
  const optCrisp = document.getElementById('opt-crt-filter') as HTMLInputElement;

  function applyLanguage(): void {
    const t = tr();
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

    refreshStartMenuContent();
    if (pauseMenuOpen) refreshPauseMenuContent();
    if (!modalSaveLoad.classList.contains('hidden')) renderSaveSlots();
    if (!modalStage.classList.contains('hidden')) renderStageGrid();
  }

  // ---------- Start Menu & Pause Menu State ----------
  const menuBtnContinue = document.getElementById('menu-btn-continue') as HTMLButtonElement;
  const continueMeta = document.getElementById('continue-meta') as HTMLElement;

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
      continueMeta.textContent = `(${t.slotStage(engine.stageNumber)})`;
    } else if (autoSaveSlot) {
      menuBtnContinue.classList.remove('hidden');
      continueMeta.textContent = `(${t.slotStage(autoSaveSlot.stageNumber)})`;
    } else {
      menuBtnContinue.classList.add('hidden');
    }
    startMenuFocusIdx = applyMenuFocus(startMenuOverlay, '.title-menu-item', startMenuFocusIdx);
  }

  function refreshPauseMenuContent(): void {
    const t = tr();
    const info = document.getElementById('pause-stage-info') as HTMLElement;
    const diffName = t.difficulties[engine.difficulty] ?? '';
    info.textContent = `${t.slotStage(engine.stageNumber)} · ${diffName}`;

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

    if (isTitle && !anyModalOpen()) {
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

  // Prevent auto-cycling to Hiscore while hovering/interacting with Start Menu
  startMenuOverlay.addEventListener('pointermove', () => {
    if (engine.state === 'title') engine.stateTimerMs = 0;
  });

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
  function executeStartMenuAction(action: string): void {
    void sound.unlock();
    sound.play('Select');
    switch (action) {
      case 'continue':
        if (engine.canContinueFromTitle()) {
          engine.startOrContinueFromTitle(1);
        } else if (autoSaveSlot) {
          engine.loadSaveSlot(autoSaveSlot);
        }
        syncOverlaysWithEngineState();
        canvas.focus();
        break;
      case 'start-1p':
        engine.startNewGame(false);
        syncOverlaysWithEngineState();
        canvas.focus();
        break;
      case 'start-2p':
        engine.startNewGame(true);
        syncOverlaysWithEngineState();
        canvas.focus();
        break;
      case 'open-online':
        openOnlineModal();
        break;
      case 'open-load':
        renderSaveSlots();
        openModal(modalSaveLoad);
        break;
      case 'open-stages':
        renderStageGrid();
        openModal(modalStage);
        break;
      case 'show-hiscore':
        engine.showHiscore();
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
          engine.beginStage();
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
          cleanupOnlineSession(true);
        } else {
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

  const populateOptionsModal = () => {
    const o = engine.options;
    optLang.value = currentLang;
    optDiff.value = String(o.difficulty);
    optCredits.value = String(o.credits);
    optSpeed.value = String(o.gameSpeed);
    optStartStage.max = String(Math.max(1, engine.stages.length));
    optStartStage.value = String(o.startStage);
    optP1Name.value = o.p1Name;
    optP2Name.value = o.p2Name;
    optShadow.value = String(o.shadowAlpha);
    optShadowVal.textContent = `${Math.round((o.shadowAlpha / 255) * 100)}%`;
    optVolume.value = String(o.volume);
    optVolVal.textContent = `${o.volume}%`;
    optMute.checked = sound.muted;
    optFriendly.checked = o.friendlyFire;
    optShowFps.checked = o.showFps;
    optRandom.checked = o.randomStages;
    optCrisp.checked = o.crispScaling;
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

    engine.options = {
      difficulty: Number(optDiff.value),
      credits: Number(optCredits.value),
      gameSpeed: Number(optSpeed.value),
      startStage: Math.max(1, Math.min(Math.max(1, engine.stages.length), Number(optStartStage.value) || 1)),
      p1Name: optP1Name.value.trim() || 'Player 1',
      p2Name: optP2Name.value.trim() || 'Player 2',
      shadowAlpha: Number(optShadow.value),
      volume: Number(optVolume.value),
      friendlyFire: optFriendly.checked,
      showFps: optShowFps.checked,
      randomStages: optRandom.checked,
      crispScaling: optCrisp.checked,
    };
    sound.setVolume(engine.options.volume / 100);
    sound.setMuted(optMute.checked);
    canvas.style.imageRendering = engine.options.crispScaling ? 'pixelated' : 'auto';
    saveJson(STORAGE_OPTIONS, engine.options);
    applyLanguage();
    sound.play('Select');
    closeAllModals();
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
    onDelete?: () => void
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

    if (slot) {
      const diffName = t.difficulties[slot.difficulty] ?? '';
      const titleSpan = document.createElement('span');
      titleSpan.className = 'slot-title';
      titleSpan.textContent = `${t.slotStage(slot.stageNumber)} · ${diffName} · ${t.slotCredits(slot.creditsLeft)}`;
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
      loadBtn.disabled = !slot || isOnlinePlaying();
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
          engine.loadSaveSlot(autoSaveSlot);
          closeAllModals();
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
            saveSlots[i] = engine.exportSaveSlot();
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
            engine.loadSaveSlot(slot);
            closeAllModals();
          },
          () => {
            saveSlots[i] = null;
            saveJson(STORAGE_SAVES, saveSlots);
            sound.play('Select');
            renderSaveSlots();
            refreshStartMenuContent();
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

  // ---------- Stage Select ----------
  const renderStageGrid = () => {
    const t = tr();
    const playableCount = Math.max(0, engine.stages.length - 1);
    const info = document.getElementById('stage-pack-info') as HTMLElement;
    info.textContent = `(${customPackName ?? t.stagePackOfficial} · ${playableCount})`;
    const grid = document.getElementById('stage-grid') as HTMLElement;
    grid.innerHTML = '';
    engine.stages.forEach((st, idx) => {
      if (idx === 0 && engine.stages.length > 1) return;
      const btn = document.createElement('button');
      btn.className = 'stage-btn';
      btn.innerHTML = `<span class="stage-num">${t.stageMapNum(idx)}</span><span class="stage-cap">${(st.caption || '-').replace(/\n/g, ' ')}</span>`;
      btn.addEventListener('click', () => {
        void sound.unlock();
        engine.options.randomStages = false;
        const allowedDiff = ((st.difficultyExcludeMask >> engine.options.difficulty) & 1) === 0
          ? engine.options.difficulty
          : [0, 1, 2, 3, 4, 5].find((d) => ((st.difficultyExcludeMask >> d) & 1) === 0) ?? engine.options.difficulty;
        const prevDiff = engine.options.difficulty;
        engine.options.difficulty = allowedDiff;
        reopenPauseMenuAfterModal = false;
        pauseMenuOpen = false;
        renderer.hideCanvasPauseBanner = false;
        engine.startNewGame(engine.twoPlayerMode, idx);
        engine.options.difficulty = prevDiff;
        closeAllModals();
      });
      grid.append(btn);
    });
  };

  document.getElementById('btn-random-now')!.addEventListener('click', () => {
    void sound.unlock();
    engine.options.randomStages = true;
    reopenPauseMenuAfterModal = false;
    pauseMenuOpen = false;
    renderer.hideCanvasPauseBanner = false;
    engine.startNewGame(engine.twoPlayerMode, 1);
    closeAllModals();
  });

  const fileInput = document.getElementById('file-stage-dat') as HTMLInputElement;
  document.getElementById('btn-load-dat')!.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const parsed = parseStageDat(await file.arrayBuffer());
    if (parsed.length > 0) {
      engine.stages = parsed;
      customPackName = file.name;
      engine.options.startStage = 1;
      sound.play('Select');
      renderStageGrid();
    }
    fileInput.value = '';
  });

  // ---------- Online Co-op Modal & Lockstep Wiring ----------
  const onlineViewMode = document.getElementById('online-view-mode') as HTMLElement;
  const onlineViewHost = document.getElementById('online-view-host') as HTMLElement;
  const onlineViewJoin = document.getElementById('online-view-join') as HTMLElement;
  const onlineViewLobby = document.getElementById('online-view-lobby') as HTMLElement;

  const onlineLocalName = document.getElementById('online-local-name') as HTMLInputElement;
  const onlineHostOffer = document.getElementById('online-host-offer') as HTMLTextAreaElement;
  const onlineHostAnswer = document.getElementById('online-host-answer') as HTMLTextAreaElement;
  const onlineHostStatus = document.getElementById('online-host-status') as HTMLElement;
  const onlineJoinOffer = document.getElementById('online-join-offer') as HTMLTextAreaElement;
  const onlineJoinStep2 = document.getElementById('online-join-step2') as HTMLElement;
  const onlineJoinAnswer = document.getElementById('online-join-answer') as HTMLTextAreaElement;
  const onlineJoinStatus = document.getElementById('online-join-status') as HTMLElement;

  const onlineLobbyPing = document.getElementById('online-lobby-ping') as HTMLElement;
  const onlineLobbyP1 = document.getElementById('online-lobby-p1') as HTMLElement;
  const onlineLobbyP2 = document.getElementById('online-lobby-p2') as HTMLElement;
  const onlineStageMismatch = document.getElementById('online-stage-mismatch') as HTMLElement;
  const onlineGuestWait = document.getElementById('online-guest-wait') as HTMLElement;

  const onlineOptDiff = document.getElementById('online-opt-diff') as HTMLSelectElement;
  const onlineOptSpeed = document.getElementById('online-opt-speed') as HTMLSelectElement;
  const onlineOptCredits = document.getElementById('online-opt-credits') as HTMLSelectElement;
  const onlineOptStage = document.getElementById('online-opt-stage') as HTMLInputElement;
  const onlineOptDelay = document.getElementById('online-opt-delay') as HTMLSelectElement;
  const onlineOptFriendly = document.getElementById('online-opt-friendly') as HTMLInputElement;
  const onlineOptRandom = document.getElementById('online-opt-random') as HTMLInputElement;
  const onlineOptSave = document.getElementById('online-opt-save') as HTMLSelectElement;
  const onlineLobbySavePreview = document.getElementById('online-lobby-save-preview') as HTMLElement;
  const onlineLobbyInputs = [
    onlineOptDiff,
    onlineOptSpeed,
    onlineOptCredits,
    onlineOptStage,
    onlineOptDelay,
    onlineOptFriendly,
    onlineOptRandom,
  ];
  const onlineSaveLockedInputs = [
    onlineOptDiff,
    onlineOptCredits,
    onlineOptStage,
    onlineOptRandom,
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
    return t.onlineErrFailed;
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
    const diffName = t.difficulties[slot.difficulty] ?? '';
    return `${prefix} · ${t.slotStage(slot.stageNumber)} · ${diffName} · ${t.slotCredits(slot.creditsLeft)}`;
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

  function syncHostSaveSelectionUI(): void {
    const t = tr();
    const { slot } = getSelectedOnlineSave();
    const isHost = onlineSession?.role === 'host';
    if (slot) {
      onlineOptDiff.value = String(slot.difficulty);
      onlineOptCredits.value = String(slot.creditsLeft);
      onlineOptStage.value = String(slot.stageIndex);
      onlineOptRandom.checked = false;
    }
    for (const el of onlineSaveLockedInputs) {
      el.disabled = !isHost || Boolean(slot);
    }
    btnOnlineStart.textContent = slot ? t.onlineResumeBtn : t.onlineStartMatch;
  }

  function readLobbyConfigFromUI(): OnlineLobbyConfig {
    const { summary } = getSelectedOnlineSave();
    return {
      difficulty: Number(onlineOptDiff.value),
      credits: Number(onlineOptCredits.value),
      gameSpeed: Number(onlineOptSpeed.value),
      startStage: Math.max(1, Math.min(Math.max(1, engine.stages.length), Number(onlineOptStage.value) || 1)),
      friendlyFire: onlineOptFriendly.checked,
      randomStages: onlineOptRandom.checked,
      inputDelayTicks: Number(onlineOptDelay.value) || 3,
      saveSlotSummary: summary,
    };
  }

  function applyLobbyConfigToUI(cfg: OnlineLobbyConfig): void {
    onlineOptDiff.value = String(cfg.difficulty);
    onlineOptCredits.value = String(cfg.credits);
    onlineOptSpeed.value = String(cfg.gameSpeed);
    onlineOptStage.value = String(cfg.startStage);
    onlineOptFriendly.checked = cfg.friendlyFire;
    onlineOptRandom.checked = cfg.randomStages;
    onlineOptDelay.value = String(cfg.inputDelayTicks);
    if (onlineSession?.role === 'guest') {
      onlineLobbySavePreview.textContent = cfg.saveSlotSummary ?? tr().onlineNewGameOpt;
    }
  }

  function updateOnlineHud(): void {
    const t = tr();
    if (onlineDisconnectedInMatch) {
      onlineHudPill.classList.add('hidden');
      onlineBanner.classList.remove('hidden');
      onlineBanner.classList.add('error');
      onlineBannerText.textContent = t.onlineDisconnectedBanner;
      btnOnlineBannerSolo.classList.remove('hidden');
      btnOnlineBannerQuit.classList.remove('hidden');
      return;
    }

    if (!onlineSession || onlineSession.phase !== 'playing') {
      onlineHudPill.classList.add('hidden');
      onlineBanner.classList.add('hidden');
      btnOnlineBannerSolo.classList.add('hidden');
      btnOnlineBannerQuit.classList.add('hidden');
      return;
    }

    const pingStr = onlineSession.pingMs !== null ? `${onlineSession.pingMs}ms` : '--ms';
    onlineHudPill.textContent = `ONLINE · P${onlineSession.localPlayerNum} · ${pingStr}`;
    onlineHudPill.classList.remove('hidden');

    if (onlineSession.desynced) {
      onlineBanner.classList.remove('hidden');
      onlineBanner.classList.add('error');
      onlineBannerText.textContent = t.onlineDesyncWarn;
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
    const myName = onlineLocalName.value.trim() || (role === 'host' ? 'Player 1' : 'Player 2');

    if (!savedLocalOptionsBeforeOnline) {
      savedLocalOptionsBeforeOnline = { ...engine.options };
    }

    const session = new LockstepSession(role, transport, engine, myName, {
      onPeerHello: (peerName, stageCount) => {
        if (role === 'host') {
          onlineLobbyP1.textContent = session.localName;
          onlineLobbyP2.textContent = peerName;
          session.sendLobbyConfig(readLobbyConfigFromUI());
        } else {
          onlineLobbyP1.textContent = peerName;
          onlineLobbyP2.textContent = session.localName;
        }
        onlineStageMismatch.classList.toggle('hidden', stageCount === engine.stages.length);
      },
      onLobbyConfig: (cfg) => {
        if (role === 'guest') applyLobbyConfigToUI(cfg);
      },
      onMatchStarted: () => {
        void sound.unlock();
        onlineDisconnectedInMatch = false;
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
        showOnlineView('lobby');
        openModal(modalOnline);
        updateOnlineHud();
      },
      onPingUpdate: (pingMs) => {
        onlineLobbyPing.textContent = `${pingMs} ms`;
        updateOnlineHud();
      },
      onDesync: () => {
        updateOnlineHud();
      },
      onDisconnect: () => {
        const wasPlaying =
          engine.state === 'playing' ||
          engine.state === 'stage_intro' ||
          engine.state === 'stage_out' ||
          engine.state === 'stage_score';
        if (wasPlaying) {
          if (engine.hasActiveRun) {
            onlineAutoSave = engine.exportSaveSlot();
            saveJson(STORAGE_ONLINE_AUTOSAVE, onlineAutoSave);
          }
          onlineDisconnectedInMatch = true;
          engine.paused = true;
          updateOnlineHud();
        } else {
          cleanupOnlineSession(false);
          showOnlineView('mode');
          setOnlineStatus(onlineHostStatus, tr().onlineDisconnectedBanner, true);
        }
      },
    });

    onlineSession = session;

    // Populate lobby UI
    onlineOptStage.max = String(Math.max(1, engine.stages.length));
    populateOnlineSaveSelect();
    applyLobbyConfigToUI({
      difficulty: engine.options.difficulty,
      credits: engine.options.credits,
      gameSpeed: engine.options.gameSpeed,
      startStage: engine.options.startStage,
      friendlyFire: engine.options.friendlyFire,
      randomStages: engine.options.randomStages,
      inputDelayTicks: 3,
      saveSlotSummary: null,
    });
    const isHost = role === 'host';
    for (const el of onlineLobbyInputs) el.disabled = !isHost;
    onlineOptSave.parentElement?.classList.toggle('hidden', !isHost);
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
    pendingTransport?.close();
    const transport = new WebRtcTransport();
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
    } catch (err) {
      if (pendingTransport !== transport) return;
      onlineHostOffer.value = '';
      setOnlineStatus(onlineHostStatus, formatOnlineError(err), true);
    }
  });

  document.getElementById('btn-online-join')!.addEventListener('click', () => {
    sound.play('Select');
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
      btnOnlineConnect.disabled = false;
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
    const transport = new WebRtcTransport();
    pendingTransport = transport;

    btnGenerateAnswer.disabled = true;
    setOnlineStatus(onlineJoinStatus, tr().onlineGathering);
    try {
      const answerCode = await transport.acceptOfferAndCreateAnswer(offerCode);
      if (pendingTransport !== transport) return;
      onlineJoinAnswer.value = answerCode;
      onlineJoinStep2.classList.remove('hidden');
      setOnlineStatus(onlineJoinStatus, tr().onlineWaitingHostConnect);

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
        onlineSession.sendLobbyConfig(readLobbyConfigFromUI());
      }
    });
  }

  onlineOptSave.addEventListener('change', () => {
    if (onlineSession?.role === 'host' && onlineSession.phase === 'lobby') {
      syncHostSaveSelectionUI();
      onlineSession.sendLobbyConfig(readLobbyConfigFromUI());
    }
  });

  btnOnlineStart.addEventListener('click', () => {
    if (!onlineSession || onlineSession.role !== 'host' || onlineSession.phase !== 'lobby') return;
    sound.play('Select');
    const lobby = readLobbyConfigFromUI();
    const { slot } = getSelectedOnlineSave();
    const seed = ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 1;
    const config: OnlineMatchConfig = {
      seed,
      difficulty: lobby.difficulty,
      credits: lobby.credits,
      gameSpeed: lobby.gameSpeed,
      startStage: lobby.startStage,
      friendlyFire: lobby.friendlyFire,
      randomStages: lobby.randomStages,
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
    } else if (!anyModalOpen() && !pauseMenuOpen && !handledEscape) {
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
          engine.stateTimerMs = 0;
          sound.play('Select');
          startMenuFocusIdx = applyMenuFocus(startMenuOverlay, '.title-menu-item', startMenuFocusIdx - 1);
        } else if (navDown) {
          engine.stateTimerMs = 0;
          sound.play('Select');
          startMenuFocusIdx = applyMenuFocus(startMenuOverlay, '.title-menu-item', startMenuFocusIdx + 1);
        } else if (direct1P) {
          executeStartMenuAction('start-1p');
        } else if (direct2P) {
          executeStartMenuAction('start-2p');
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
