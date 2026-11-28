# AGENTS.md

Guide for AI coding agents and contributors working in `tank-122-web` (a 1:1 Web/TypeScript remake of *决战坦克 v1.2.2 / Tank.exe*).

## Quick Commands

- `npm run dev` — Start Vite dev server
- `npm test` — Run Vitest unit test suite (currently 19 test files, 196 tests)
- `npm run build` — Type-check (`tsc`) and build production bundle (`vite build`)
- `npm run preview` — Preview built bundle

Always run `npm test` and `npm run build` after changes to verify TypeScript compilation, 1:1 fidelity tests, and lockstep determinism.

## Tech Stack

- **Language**: TypeScript 5.7 (`strict` via `tsconfig.json`), ES modules (`"type": "module"`)
- **Bundler**: Vite 6 (vanilla DOM + HTML5 Canvas, zero frontend framework dependencies)
- **Testing**: Vitest 2

## Directory & Module Structure

```text
web-remake/
├── index.html                   # Canvas frame + HTML modal overlays (Settings, Save/Load, New Game, Stage, Online, Help)
├── public/assets/               # Game assets & manifest
│   ├── manifest.json            # Asset catalog loaded by AssetLoader
│   ├── audio/                   # WAV sound effects
│   ├── data/                    # Stage.dat (Official campaign)
│   ├── map/                     # Background images (BG*, SI*, Title, StageWin/Lose, Hiscore)
│   └── sprites/                 # Sprite sheets (Tank.png, Cookie.png, Text*.png, B_*.png, etc.)
├── docs/
│   └── mod-system.md            # Developer guide for the Mod/Hook system
└── src/
    ├── main.ts                  # App bootstrap, DOM modals/menus, localStorage persistence, RAF loop, online lobby wiring
    ├── style.css                # UI/overlay styling
    ├── i18n.ts                  # zh / en translations
    ├── audio/
    │   └── soundManager.ts      # Web Audio SFX preloader & playback
    ├── input/
    │   └── inputManager.ts      # Keyboard input polling -> PlayerInputState (P1 & P2)
    ├── data/
    │   ├── constants.ts         # Reverse-engineered constants/tables from Tank.exe (640x480, 16px tile, 50Hz tick, 6 weapons, 24 enemy archetypes, 6 difficulties, 25 cookies)
    │   ├── stageLoader.ts       # Binary Stage.dat parser, difficulty scaling, random stage entrypoint
    │   ├── randomMapGenerator.ts# Procedural stage entrypoint: biome/template selection, Flag fortress, enemy squad director
    │   ├── mapgen/              # 40x30 material canvas + ~34 templates in 10 families modeled on Stage.dat (rampart, maze, grid, keeps, rivers, funnel, stamps, gradient, sparse, glyph), base modules, overlays, connectivity repair & anti-AP bulwark
    │   ├── battleManager.ts     # Battle packs (Official, Random, Roguelike; mods add more via api.registerBattle) & BattleStageProvider abstraction
    │   └── __tests__/           # battleManager.test.ts, randomMapGenerator.test.ts (validity matrix + variety vs. Stage.dat)
    ├── engine/
    │   ├── gameEngine.ts        # Core 50Hz deterministic simulation, state machine, combat, AI, spawner, cookies, save/load, sync hash
    │   ├── entities.ts          # Entity interfaces & helpers (Tank, Bullet, Explosion, Fire, Mine, Cookie, Flag, FX, FloatingText)
    │   ├── tileMap.ts           # 42x32 padded tile grid (40x30 playable), destructible bricks, tile animations, 2x2 BFS distance fields
    │   ├── rng.ts               # Delphi-compatible deterministic LCG RNG (DelphiRng)
    │   └── __tests__/           # engine.test.ts, fidelity.test.ts (1:1 Tank.exe verification), determinism.test.ts (lockstep sync)
    ├── mods/
    │   ├── hooks.ts             # HookRegistry & 33 typed EngineHookMap contexts (stage, tick, stats, combat, drops, save/load, render)
    │   ├── modHost.ts           # ModHost lifecycle (enable/disable, deps, load order, UI overlays)
    │   ├── externalMods.ts      # Desktop-only loader for mods/<folder>/manifest.json
    │   ├── builtin/             # Built-in mods (roguelike / Iron Protocol: content/{bosses,events,relics}/, vaults.ts, chassis.ts registries; append-only lists)
    │   ├── index.ts             # Public exports for Mod/Hook API
    │   └── __tests__/           # hooks.test.ts
    ├── net/
    │   ├── protocol.ts          # Lockstep binary input packets & JSON control messages
    │   ├── transport.ts         # Transport interface
    │   ├── webrtcTransport.ts   # WebRTC DataChannel transport
    │   ├── sdpCodec.ts          # Manual copy-paste SDP signaling codec
    │   ├── lockstepSession.ts   # Lockstep tick synchronization & sync_hash verification
    │   └── __tests__/           # net.test.ts
    └── render/
        ├── assetLoader.ts       # Sprite sheet & map image loader
        ├── renderer.ts          # Canvas 640x480 renderer (playfield, tanks, overlays, bitmap fonts, HUD, StageScore)
        └── __tests__/           # i18nRender.test.ts
```

## Core Architecture & Invariants

1. **Fixed-Timestep Deterministic Simulation**
   - `GameEngine.stepFixedTick(dt, p1Input, p2Input)` runs at `FIXED_TICK_MS = 20` (50Hz); tank control/AI runs at 25Hz (every 2nd tick).
   - **Never use `Math.random()` or `Date.now()` inside `src/engine/` or gameplay mods.** Always use `engine.rng` (`DelphiRng`) and `dt` / `tickCount`.
   - `engine.computeSyncHash()` computes a 32-bit FNV-1a checksum used by `LockstepSession` to detect desyncs; verified by `src/engine/__tests__/determinism.test.ts`.

2. **1:1 Fidelity to Original `Tank.exe` v1.2.2**
   - Many constants, hitboxes, timers, AI cadences, and cookie behaviors in `constants.ts`, `entities.ts`, and `gameEngine.ts` reference exact reverse-engineered offsets (`0x49xxxx`).
   - Do not alter vanilla gameplay formulas without updating or verifying `src/engine/__tests__/fidelity.test.ts`.
   - New gameplay modes or extensions should hook into `engine.hooks` rather than mutating vanilla default paths.

3. **Coordinate System & Map Layout**
   - Playable area is `40 x 30` tiles (`640 x 480` px, `TILE_SIZE = 16`).
   - `TileMap` pads a 1-tile indestructible border (`0x40`), giving an internal `42 x 32` grid where playable indices are `x: 1..40, y: 1..30` and world coordinates are offset by `(-16, -16)` relative to screen `(0, 0)`.

4. **Screen State Machine (`GameScreenState`)**
   - `title` (no idle auto-cycling); `hiscore` and the `splash` demo are opened from Start Menu entries and return to `title`
   - `stage_intro` -> `playing` -> `stage_out` (4s curtain transition) -> `stage_score` -> next `stage_intro` (or `game_over` -> `hiscore`)
   - HTML modals in `src/main.ts` overlay the canvas and coordinate pausing with `engine.paused`.

5. **Mod / Hook System (`src/mods/`)**
   - `engine.hooks` (`HookRegistry`) provides 33 synchronous, priority-ordered hook points with a zero-allocation `has(name)` fast path when unused.
   - Mod-owned persistent state lives in `engine.modData` (`getModData` / `setModData` / `clearModData`), which automatically integrates with `SaveSlotData`, `restartCurrentStage()` snapshots, and `computeSyncHash()`.
   - Web build ships built-in mods only (`src/mods/builtin/`); the desktop (Tauri) build also auto-loads `mods/<folder>/manifest.json` next to the executable via `src/mods/externalMods.ts` + `list_mods` / `tankmod://` in `src-tauri/src/lib.rs`.
   - See `docs/mod-system.md` for the complete Hook reference, external mod format, and usage examples.
