import { DIFFICULTIES } from './data/constants';
import { StageData, parseStageDat } from './data/stageLoader';
import {
  DEFAULT_OPTIONS,
  GameEngine,
  GameOptions,
  HighScoreEntry,
  SaveSlotData,
} from './engine/gameEngine';
import { SoundManager } from './audio/soundManager';
import { InputManager, emptyInput } from './input/inputManager';
import { AssetLoader } from './render/assetLoader';
import { Renderer } from './render/renderer';

const STORAGE_OPTIONS = 'tank1d22_options_v1';
const STORAGE_HISCORE = 'tank1d22_hiscore_v1';
const STORAGE_SAVES = 'tank1d22_saves_v1';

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

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const canvasFrame = document.getElementById('canvas-frame') as HTMLElement;
  const loadingOverlay = document.getElementById('loading-overlay') as HTMLElement;
  const loadingStatus = document.getElementById('loading-status') as HTMLElement;
  const loadingBar = document.getElementById('loading-bar') as HTMLElement;

  const setProgress = (pct: number, msg: string) => {
    loadingBar.style.width = `${Math.min(100, pct)}%`;
    loadingStatus.textContent = msg;
  };

  const assets = new AssetLoader();
  const manifest = await assets.loadAll(setProgress);
  // Preload StageWin / StageLose curtains so StageOut transition animation never pops in late
  void assets.ensureMapImage('stagewin.bmp');
  void assets.ensureMapImage('stagelose.bmp');

  setProgress(82, 'Loading audio...');
  const sound = new SoundManager();
  await sound.preload(manifest.audio);

  setProgress(92, 'Loading Stage.dat (52 stages)...');
  let stages: StageData[] = [];
  let packName = 'Official 52 Stages';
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
  const saveSlots = loadJson<(SaveSlotData | null)[]>(STORAGE_SAVES, [null, null, null, null, null]);

  const input = new InputManager();
  const renderer = new Renderer(canvas, assets);

  const engine = new GameEngine(stages, {
    onPlaySfx: (name) => sound.play(name),
    onStateChange: (state) => {
      if (state === 'hiscore') {
        saveJson(STORAGE_HISCORE, engine.highScores);
      }
      if (engine.currentStage?.bgBitmap) void assets.ensureMapImage(engine.currentStage.bgBitmap);
      if (engine.currentStage?.siBitmap) void assets.ensureMapImage(engine.currentStage.siBitmap);
    },
  });

  engine.options = savedOpts;
  engine.highScores = savedScores;
  sound.setVolume(savedOpts.volume / 100);

  // Unlock audio on any first interaction
  const unlockOnce = () => {
    void sound.unlock();
    window.removeEventListener('pointerdown', unlockOnce);
    window.removeEventListener('keydown', unlockOnce);
  };
  window.addEventListener('pointerdown', unlockOnce);
  window.addEventListener('keydown', unlockOnce);

  // ---------- Modals & UI Wiring ----------
  const modalOptions = document.getElementById('modal-options') as HTMLElement;
  const modalHelp = document.getElementById('modal-help') as HTMLElement;
  const modalSaveLoad = document.getElementById('modal-saveload') as HTMLElement;
  const modalStage = document.getElementById('modal-stage') as HTMLElement;
  const allModals = [modalOptions, modalHelp, modalSaveLoad, modalStage];

  let wasPausedBeforeModal = false;

  const anyModalOpen = () => allModals.some((m) => !m.classList.contains('hidden'));

  const openModal = (modal: HTMLElement) => {
    if (!anyModalOpen()) {
      wasPausedBeforeModal = engine.paused;
      if (engine.state === 'playing') engine.paused = true;
    }
    for (const m of allModals) m.classList.add('hidden');
    modal.classList.remove('hidden');
  };

  const closeAllModals = () => {
    for (const m of allModals) m.classList.add('hidden');
    if (engine.state === 'playing') engine.paused = wasPausedBeforeModal;
    canvas.focus();
  };

  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', closeAllModals);
  });

  // Options modal sync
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
  const optFriendly = document.getElementById('opt-friendly-fire') as HTMLInputElement;
  const optShowFps = document.getElementById('opt-show-fps') as HTMLInputElement;
  const optRandom = document.getElementById('opt-random-stages') as HTMLInputElement;
  const optCrisp = document.getElementById('opt-crt-filter') as HTMLInputElement;

  const populateOptionsModal = () => {
    const o = engine.options;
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
    optFriendly.checked = o.friendlyFire;
    optShowFps.checked = o.showFps;
    optRandom.checked = o.randomStages;
    optCrisp.checked = o.crispScaling;
  };

  optShadow.addEventListener('input', () => {
    optShadowVal.textContent = `${Math.round((Number(optShadow.value) / 255) * 100)}%`;
  });
  optVolume.addEventListener('input', () => {
    optVolVal.textContent = `${optVolume.value}%`;
  });

  document.getElementById('btn-save-options')!.addEventListener('click', () => {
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
    canvas.style.imageRendering = engine.options.crispScaling ? 'pixelated' : 'auto';
    saveJson(STORAGE_OPTIONS, engine.options);
    closeAllModals();
  });

  document.getElementById('btn-reset-hiscore')!.addEventListener('click', () => {
    engine.highScores = [];
    saveJson(STORAGE_HISCORE, []);
  });

  // Help tabs
  document.querySelectorAll('[data-help-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-help-tab');
      document.querySelectorAll('[data-help-tab]').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.help-pane').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`help-tab-${target}`)?.classList.add('active');
    });
  });

  // Save/Load slots UI
  const renderSaveSlots = () => {
    const container = document.getElementById('save-slots') as HTMLElement;
    container.innerHTML = '';
    for (let i = 0; i < 5; i++) {
      const slot = saveSlots[i];
      const row = document.createElement('div');
      row.className = 'save-slot';

      const info = document.createElement('div');
      info.className = 'save-slot-info';
      const title = document.createElement('div');
      title.className = 'save-slot-title';
      title.textContent = slot
        ? `Slot ${i + 1}: Stage ${slot.stageNumber} (${DIFFICULTIES[slot.difficulty]?.name ?? ''})`
        : `Slot ${i + 1}: Empty`;
      const meta = document.createElement('div');
      meta.className = 'save-slot-meta';
      meta.textContent = slot
        ? `P1: ${slot.players[0].score} pts (${slot.players[0].lives} lives) · ${slot.savedAt}`
        : 'No saved data';
      info.append(title, meta);

      const actions = document.createElement('div');
      actions.className = 'save-slot-actions';

      const saveBtn = document.createElement('button');
      saveBtn.textContent = 'Save';
      saveBtn.disabled = engine.state !== 'playing' && engine.state !== 'stage_intro';
      saveBtn.addEventListener('click', () => {
        saveSlots[i] = engine.exportSaveSlot();
        saveJson(STORAGE_SAVES, saveSlots);
        renderSaveSlots();
      });

      const loadBtn = document.createElement('button');
      loadBtn.textContent = 'Load';
      loadBtn.className = 'btn-primary';
      loadBtn.disabled = !slot;
      loadBtn.addEventListener('click', () => {
        if (!slot) return;
        engine.loadSaveSlot(slot);
        closeAllModals();
      });

      actions.append(saveBtn, loadBtn);
      row.append(info, actions);
      container.append(row);
    }
  };

  // Stage Select UI (Record 0 is Splash Stage demo; Records 1..51 are playable campaign stages)
  const renderStageGrid = () => {
    const playableCount = Math.max(0, engine.stages.length - 1);
    const info = document.getElementById('stage-pack-info') as HTMLElement;
    info.textContent = `${packName} (${playableCount} campaign stages)`;
    const grid = document.getElementById('stage-grid') as HTMLElement;
    grid.innerHTML = '';
    engine.stages.forEach((st, idx) => {
      if (idx === 0 && engine.stages.length > 1) return; // Skip Rec 0 Splash Stage in campaign picker
      const btn = document.createElement('button');
      btn.className = 'stage-btn';
      btn.innerHTML = `<span class="stage-num">Map #${idx}</span><span class="stage-cap">${(st.caption || 'Untitled').replace(/\n/g, ' ')}</span>`;
      btn.addEventListener('click', () => {
        void sound.unlock();
        engine.options.randomStages = false;
        // Start directly on the selected map record, picking an allowed difficulty if current is excluded
        const allowedDiff = ((st.difficultyExcludeMask >> engine.options.difficulty) & 1) === 0
          ? engine.options.difficulty
          : [0, 1, 2, 3, 4, 5].find((d) => ((st.difficultyExcludeMask >> d) & 1) === 0) ?? engine.options.difficulty;
        const prevDiff = engine.options.difficulty;
        engine.options.difficulty = allowedDiff;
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
    engine.startNewGame(engine.twoPlayerMode, 1);
    closeAllModals();
  });

  // Topbar buttons
  document.getElementById('btn-start-1p')!.addEventListener('click', () => {
    void sound.unlock();
    engine.startNewGame(false);
    canvas.focus();
  });
  document.getElementById('btn-start-2p')!.addEventListener('click', () => {
    void sound.unlock();
    engine.startNewGame(true);
    canvas.focus();
  });
  document.getElementById('btn-pause')!.addEventListener('click', () => {
    if (engine.state === 'playing') engine.paused = !engine.paused;
    canvas.focus();
  });
  document.getElementById('btn-stage-select')!.addEventListener('click', () => {
    renderStageGrid();
    openModal(modalStage);
  });
  document.getElementById('btn-options')!.addEventListener('click', () => {
    populateOptionsModal();
    openModal(modalOptions);
  });
  document.getElementById('btn-help')!.addEventListener('click', () => {
    openModal(modalHelp);
  });
  document.getElementById('btn-saveload')!.addEventListener('click', () => {
    renderSaveSlots();
    openModal(modalSaveLoad);
  });

  // Custom Stage.dat loader
  const fileInput = document.getElementById('file-stage-dat') as HTMLInputElement;
  document.getElementById('btn-load-dat')!.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const ab = await file.arrayBuffer();
    const parsed = parseStageDat(ab);
    if (parsed.length > 0) {
      engine.stages = parsed;
      packName = file.name;
      engine.options.startStage = 1;
      renderStageGrid();
      openModal(modalStage);
    }
    fileInput.value = '';
  });

  const btnMute = document.getElementById('btn-mute') as HTMLButtonElement;
  btnMute.addEventListener('click', () => {
    sound.setMuted(!sound.muted);
    btnMute.textContent = sound.muted ? 'SFX: OFF' : 'SFX: ON';
    canvas.focus();
  });

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      void canvasFrame.requestFullscreen?.();
    } else {
      void document.exitFullscreen?.();
    }
  };
  document.getElementById('btn-fullscreen')!.addEventListener('click', toggleFullscreen);

  // Finish loading screen
  setProgress(100, 'Ready!');
  loadingOverlay.classList.add('hidden');
  canvas.focus();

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

    // Global function hotkeys
    if (input.consumeJustPressed('F1')) {
      if (!modalHelp.classList.contains('hidden')) closeAllModals();
      else openModal(modalHelp);
    }
    if (input.consumeJustPressed('F4')) toggleFullscreen();
    if (input.consumeJustPressed('F5')) {
      engine.options.showFps = !engine.options.showFps;
      saveJson(STORAGE_OPTIONS, engine.options);
    }
    if (input.consumeJustPressed('F9')) {
      if (!modalOptions.classList.contains('hidden')) closeAllModals();
      else {
        populateOptionsModal();
        openModal(modalOptions);
      }
    }
    let handledEscapeToTitle = false;
    if (input.consumeJustPressed('Escape')) {
      if (anyModalOpen()) {
        closeAllModals();
      } else if (engine.state !== 'title') {
        engine.returnToTitle();
        handledEscapeToTitle = true;
      }
    }

    if (!anyModalOpen() && !handledEscapeToTitle) {
      const p1 = input.getP1Input();
      const p2 = input.getP2Input();

      if (engine.state === 'splash' || engine.state === 'hiscore') {
        // Exact 0x4ce2e4: pressing any fire/start key during Splash or Hiscore returns to Title Screen
        if (
          p1.fireNormal || p1.fireSpecial || p2.fireNormal || p2.fireSpecial ||
          input.consumeJustPressed('Enter') ||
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
        // Exact 0x4ce333..0x4ce489 & 0x4ca46e: Fire continues from current stage if active run exists, else starts new game!
        const p1Start =
          input.consumeJustPressed('KeyU') ||
          input.consumeJustPressed('KeyI') ||
          input.consumeJustPressed('KeyJ') ||
          input.consumeJustPressed('KeyK') ||
          input.consumeJustPressed('Space') ||
          input.consumeJustPressed('Digit1');
        const p2Start =
          input.consumeJustPressed('Numpad4') ||
          input.consumeJustPressed('Numpad5') ||
          input.consumeJustPressed('Numpad1') ||
          input.consumeJustPressed('Numpad2') ||
          input.consumeJustPressed('Enter') ||
          input.consumeJustPressed('NumpadEnter') ||
          input.consumeJustPressed('Digit2');

        if (p1Start) {
          void sound.unlock();
          engine.startOrContinueFromTitle(1);
        } else if (p2Start) {
          void sound.unlock();
          engine.startOrContinueFromTitle(2);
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

    // Always flush edge-triggered presses every frame so in-game fire keys never leak into Title/Splash transitions!
    input.clearJustPressed();

    renderer.render(engine, fps);
    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}

void bootstrap();
