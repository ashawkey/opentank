import type { BattleManager } from '../data/battleManager';
import { type StageData, parseStageDat } from '../data/stageLoader';
import type { GameEngine } from '../engine/gameEngine';
import type { Lang } from '../i18n';
import type { HookHandler, HookName } from './hooks';

export type LocalizedText = string | { en: string; zh: string };
/** `custom` = external mod loaded from the desktop `mods/` folder */
export type ModSource = 'builtin' | 'custom';

export interface ModManifest {
  id: string;
  name: LocalizedText;
  version: string;
  author?: string;
  description?: LocalizedText;
  dependencies?: string[];
  source?: ModSource;
}

export interface ModUiOverlayHandle {
  readonly id: string;
  readonly root: HTMLElement;
  close(): void;
}

export interface ModUiApi {
  /**
   * Mount a custom DOM overlay inside `#mod-overlay-root` (e.g. a Roguelike Shop or Relic Picker).
   * Automatically pauses the engine while open (when in gameplay) and restores pause state on close.
   */
  openOverlay(
    id: string,
    render: (root: HTMLElement, close: () => void) => void,
    options?: { pauseGame?: boolean; fullscreen?: boolean }
  ): ModUiOverlayHandle;
  closeOverlay(id: string): void;
  closeAllOverlays(): void;
}

export interface ModBattleDefinition {
  /** Local id; the registered battle id is `<modId>:<id>` (stable across launches for save slots) */
  id: string;
  name: LocalizedText;
  description?: LocalizedText;
  /** Fixed stage sequence, e.g. from `api.parseStageDat(buffer)`. A leading "Splash" record is used as the demo. */
  stages: StageData[];
}

export interface ModApi {
  readonly modId: string;
  readonly engine: GameEngine;
  readonly ui: ModUiApi;
  /** Subscribe to an engine/render hook automatically tagged with this mod's owner ID */
  on<K extends HookName>(name: K, handler: HookHandler<K>, priority?: number): () => void;
  /** Get or initialize this mod's persistent serializable state in engine.modData */
  getData<T extends Record<string, unknown>>(createDefault?: () => T): T;
  setData<T extends Record<string, unknown>>(data: T): void;
  clearData(): void;
  getLang(): Lang;
  /** Add a campaign battle to the battle lists; removed automatically when this mod is disabled. Returns its id. */
  registerBattle(def: ModBattleDefinition): string;
  /** Parse an original-format Stage.dat / MapEditor pack */
  parseStageDat(buffer: ArrayBuffer): StageData[];
}

export interface ModPlugin {
  manifest: ModManifest;
  /** Called when the mod is enabled. Optionally returns a cleanup function called on disable. */
  setup(api: ModApi): void | (() => void);
  /** Optional teardown callback invoked when the mod is disabled. */
  teardown?(): void;
}

export interface ModRecord {
  manifest: ModManifest;
  enabled: boolean;
  active: boolean;
  order: number;
  error: string | null;
}

export interface PersistedModState {
  enabledIds: string[];
  loadOrder: string[];
}

export interface ModHostOptions {
  overlayContainer?: HTMLElement | null;
  /** Target for `api.registerBattle()` */
  battles?: BattleManager | null;
  getLang?: () => Lang;
  /** Called after a mod UI overlay opens or closes (lets the app re-sync its own menus) */
  onOverlayChange?: () => void;
}

export const STORAGE_MOD_STATE = 'tank1d22_mods_v1';

export function resolveLocalizedText(text: LocalizedText | undefined, lang: Lang): string {
  if (!text) return '';
  if (typeof text === 'string') return text;
  return text[lang] ?? text.en ?? text.zh ?? '';
}

interface InternalModEntry {
  plugin: ModPlugin;
  enabled: boolean;
  active: boolean;
  cleanup: (() => void) | null;
  error: string | null;
}

interface ActiveOverlayEntry {
  fullId: string;
  ownerId: string;
  backdrop: HTMLElement;
  pauseGame: boolean;
}

/**
 * Central Mod lifecycle manager:
 * - Registers built-in ModPlugins and (desktop only) external mods from the `mods/` folder
 * - Manages enable/disable, dependency checks, deterministic load order, and error isolation
 * - Provides each mod a scoped ModApi (hooks tagged by owner, modData namespace, DOM UI overlays)
 */
export class ModHost {
  readonly engine: GameEngine;
  private readonly entries = new Map<string, InternalModEntry>();
  private loadOrder: string[] = [];
  private readonly changeListeners = new Set<() => void>();
  private readonly overlayContainer: HTMLElement | null;
  private readonly battles: BattleManager | null;
  private readonly onOverlayChange: (() => void) | null;
  private readonly getLangFn: () => Lang;
  private readonly activeOverlays = new Map<string, ActiveOverlayEntry>();
  private pausedBeforeOverlay = false;

  constructor(engine: GameEngine, options: ModHostOptions = {}) {
    this.engine = engine;
    this.overlayContainer = options.overlayContainer ?? null;
    this.battles = options.battles ?? null;
    this.getLangFn = options.getLang ?? (() => 'zh');
    this.onOverlayChange = options.onOverlayChange ?? null;
  }

  onChange(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => {
      this.changeListeners.delete(listener);
    };
  }

  private notifyChange(): void {
    for (const fn of this.changeListeners) {
      fn();
    }
  }

  /** Register a ModPlugin. If defaultEnabled is true, activates it immediately. */
  register(plugin: ModPlugin, options: { defaultEnabled?: boolean } = {}): void {
    const id = plugin.manifest?.id?.trim();
    if (!id) {
      throw new Error('ModPlugin manifest.id is required');
    }
    if (this.entries.has(id)) {
      this.unregister(id);
    }

    const normalizedManifest: ModManifest = {
      ...plugin.manifest,
      id,
      source: plugin.manifest.source ?? 'builtin',
    };
    const entry: InternalModEntry = {
      plugin: { ...plugin, manifest: normalizedManifest },
      enabled: false,
      active: false,
      cleanup: null,
      error: null,
    };

    this.entries.set(id, entry);
    if (!this.loadOrder.includes(id)) {
      this.loadOrder.push(id);
    }

    if (options.defaultEnabled) {
      this.setEnabled(id, true);
    } else {
      this.notifyChange();
    }
  }

  /** Unregister a mod, disabling and cleaning up its hooks/overlays first. */
  unregister(modId: string): void {
    const entry = this.entries.get(modId);
    if (!entry) return;
    if (entry.active) {
      this.deactivateEntry(modId, entry);
    }
    this.entries.delete(modId);
    this.loadOrder = this.loadOrder.filter((id) => id !== modId);
    this.notifyChange();
  }

  has(modId: string): boolean {
    return this.entries.has(modId);
  }

  get(modId: string): ModRecord | null {
    const entry = this.entries.get(modId);
    if (!entry) return null;
    return {
      manifest: entry.plugin.manifest,
      enabled: entry.enabled,
      active: entry.active,
      order: this.loadOrder.indexOf(modId),
      error: entry.error,
    };
  }

  /** Ordered list of all registered mods (matches deterministic load order) */
  listMods(): ModRecord[] {
    const list: ModRecord[] = [];
    for (let i = 0; i < this.loadOrder.length; i++) {
      const id = this.loadOrder[i];
      const entry = this.entries.get(id);
      if (!entry) continue;
      list.push({
        manifest: entry.plugin.manifest,
        enabled: entry.enabled,
        active: entry.active,
        order: i,
        error: entry.error,
      });
    }
    return list;
  }

  getEnabledModIds(): string[] {
    return this.loadOrder.filter((id) => this.entries.get(id)?.enabled);
  }

  getActiveModCount(): number {
    let count = 0;
    for (const entry of this.entries.values()) {
      if (entry.active) count++;
    }
    return count;
  }

  /** Enable or disable a mod. Re-runs active mods in load order when enabling to preserve deterministic priority. */
  setEnabled(modId: string, enabled: boolean): boolean {
    const entry = this.entries.get(modId);
    if (!entry) return false;
    if (entry.enabled === enabled && (!enabled || entry.active)) {
      return true;
    }

    if (enabled) {
      // Dependency check
      const missing = this.getMissingDependencies(entry.plugin.manifest);
      if (missing.length > 0) {
        entry.error = `Missing dependency: ${missing.join(', ')}`;
        entry.enabled = false;
        this.notifyChange();
        return false;
      }
      entry.enabled = true;
      entry.error = null;
      this.reloadActiveMods();
      return entry.active;
    } else {
      entry.enabled = false;
      entry.error = null;
      // Also disable any enabled mods that depend on this mod
      for (const [otherId, otherEntry] of this.entries.entries()) {
        if (
          otherId !== modId &&
          otherEntry.enabled &&
          otherEntry.plugin.manifest.dependencies?.includes(modId)
        ) {
          otherEntry.enabled = false;
        }
      }
      this.reloadActiveMods();
      return true;
    }
  }

  disableAll(): void {
    let changed = false;
    for (const entry of this.entries.values()) {
      if (entry.enabled || entry.active || entry.error) {
        entry.enabled = false;
        entry.error = null;
        changed = true;
      }
    }
    if (changed) {
      this.reloadActiveMods();
    }
  }

  /** Move a mod up (-1) or down (+1) in load order and re-apply active mods deterministically */
  moveOrder(modId: string, delta: -1 | 1): boolean {
    const idx = this.loadOrder.indexOf(modId);
    if (idx < 0) return false;
    const target = idx + delta;
    if (target < 0 || target >= this.loadOrder.length) return false;

    const tmp = this.loadOrder[target];
    this.loadOrder[target] = this.loadOrder[idx];
    this.loadOrder[idx] = tmp;

    this.reloadActiveMods();
    return true;
  }

  /** Tear down all active mods in reverse order and re-setup all enabled mods in loadOrder */
  reloadActiveMods(): void {
    // 1. Deactivate in reverse load order
    for (let i = this.loadOrder.length - 1; i >= 0; i--) {
      const id = this.loadOrder[i];
      const entry = this.entries.get(id);
      if (entry && entry.active) {
        this.deactivateEntry(id, entry);
      }
    }

    // 2. Activate enabled mods in load order
    for (let i = 0; i < this.loadOrder.length; i++) {
      const id = this.loadOrder[i];
      const entry = this.entries.get(id);
      if (!entry || !entry.enabled) continue;

      const missing = this.getMissingDependencies(entry.plugin.manifest);
      if (missing.length > 0) {
        entry.error = `Missing dependency: ${missing.join(', ')}`;
        entry.enabled = false;
        continue;
      }

      this.activateEntry(id, entry);
    }

    this.notifyChange();
  }

  exportPersistedState(): PersistedModState {
    return {
      enabledIds: this.getEnabledModIds(),
      loadOrder: this.loadOrder.slice(),
    };
  }

  applyPersistedState(state: PersistedModState | null | undefined): void {
    if (!state) return;
    if (Array.isArray(state.loadOrder) && state.loadOrder.length > 0) {
      const known = new Set(this.loadOrder);
      const nextOrder: string[] = [];
      for (const id of state.loadOrder) {
        if (known.has(id) && !nextOrder.includes(id)) {
          nextOrder.push(id);
        }
      }
      for (const id of this.loadOrder) {
        if (!nextOrder.includes(id)) {
          nextOrder.push(id);
        }
      }
      this.loadOrder = nextOrder;
    }

    const enabledSet = new Set(Array.isArray(state.enabledIds) ? state.enabledIds : []);
    for (const [id, entry] of this.entries.entries()) {
      entry.enabled = enabledSet.has(id);
      entry.error = null;
    }

    this.reloadActiveMods();
  }

  private getMissingDependencies(manifest: ModManifest): string[] {
    if (!manifest.dependencies || manifest.dependencies.length === 0) return [];
    const missing: string[] = [];
    for (const depId of manifest.dependencies) {
      const dep = this.entries.get(depId);
      if (!dep || !dep.enabled) {
        missing.push(depId);
      }
    }
    return missing;
  }

  private activateEntry(modId: string, entry: InternalModEntry): void {
    const api = this.createModApi(modId);
    try {
      const cleanup = entry.plugin.setup(api);
      entry.cleanup = typeof cleanup === 'function' ? cleanup : null;
      entry.active = true;
      entry.error = null;
    } catch (err) {
      this.engine.hooks.unregisterByOwner(modId);
      this.closeOverlaysByOwner(modId);
      this.battles?.unregisterByOwner(modId);
      entry.active = false;
      entry.enabled = false;
      entry.cleanup = null;
      entry.error = err instanceof Error ? err.message : String(err);
    }
  }

  private deactivateEntry(modId: string, entry: InternalModEntry): void {
    try {
      entry.cleanup?.();
      entry.plugin.teardown?.();
    } catch {
      // Isolate teardown errors so other mods still unload cleanly
    }
    this.engine.hooks.unregisterByOwner(modId);
    this.closeOverlaysByOwner(modId);
    this.battles?.unregisterByOwner(modId);
    entry.cleanup = null;
    entry.active = false;
  }

  private createModApi(modId: string): ModApi {
    const ui: ModUiApi = {
      openOverlay: (overlayId, render, options) =>
        this.openOverlay(modId, overlayId, render, options),
      closeOverlay: (overlayId) => this.closeOverlay(`${modId}:${overlayId}`),
      closeAllOverlays: () => this.closeOverlaysByOwner(modId),
    };

    return {
      modId,
      engine: this.engine,
      ui,
      on: (name, handler, priority = 0) =>
        this.engine.hooks.on(name, handler, { priority, owner: modId }),
      getData: (createDefault) => this.engine.getModData(modId, createDefault),
      setData: (data) => this.engine.setModData(modId, data),
      clearData: () => this.engine.clearModData(modId),
      getLang: () => this.getLangFn(),
      registerBattle: (def) => this.registerModBattle(modId, def),
      parseStageDat,
    };
  }

  private registerModBattle(modId: string, def: ModBattleDefinition): string {
    const battles = this.battles;
    if (!battles) throw new Error('registerBattle is unavailable (no BattleManager)');
    // Late async calls (e.g. after a fetch) must not resurrect battles of a mod disabled meanwhile
    if (!this.entries.get(modId)?.enabled) throw new Error(`registerBattle: mod "${modId}" is disabled`);
    const localId = typeof def?.id === 'string' ? def.id.trim() : '';
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(localId)) {
      throw new Error('registerBattle: "id" must be letters, digits, ".", "_" or "-"');
    }
    if (!Array.isArray(def.stages) || def.stages.length === 0) {
      throw new Error(`registerBattle(${localId}): "stages" must be a non-empty array`);
    }
    const id = `${modId}:${localId}`;
    battles.registerBattle({
      id,
      mode: 'campaign',
      name: def.name ?? localId,
      description: def.description,
      hasSplashRecord: false,
      stageCount: 0,
      stages: [],
      ownerModId: modId,
    });
    battles.setBattleStages(id, def.stages);
    this.notifyChange();
    return id;
  }

  private openOverlay(
    ownerId: string,
    overlayId: string,
    render: (root: HTMLElement, close: () => void) => void,
    options: { pauseGame?: boolean; fullscreen?: boolean } = {}
  ): ModUiOverlayHandle {
    const fullId = `${ownerId}:${overlayId}`;
    this.closeOverlay(fullId);

    const pauseGame = options.pauseGame ?? true;
    const fullscreen = options.fullscreen ?? false;
    const container = this.overlayContainer;
    const backdrop = document.createElement('div');
    backdrop.className = fullscreen ? 'mod-overlay-backdrop fullscreen' : 'mod-overlay-backdrop';
    backdrop.dataset.modOverlay = fullId;

    const root = document.createElement('div');
    root.className = fullscreen ? 'mod-overlay-surface fullscreen' : 'mod-overlay-surface';
    backdrop.appendChild(root);

    if (pauseGame && this.activeOverlays.size === 0) {
      this.pausedBeforeOverlay = this.engine.paused;
      if (this.engine.state === 'playing' || this.engine.state === 'stage_intro') {
        this.engine.paused = true;
      }
    }

    const close = () => this.closeOverlay(fullId);
    this.activeOverlays.set(fullId, { fullId, ownerId, backdrop, pauseGame });

    if (container) {
      container.classList.remove('hidden');
      container.appendChild(backdrop);
    }

    render(root, close);
    this.onOverlayChange?.();

    return { id: overlayId, root, close };
  }

  private closeOverlay(fullId: string): void {
    const existing = this.activeOverlays.get(fullId);
    if (!existing) return;
    existing.backdrop.remove();
    this.activeOverlays.delete(fullId);

    if (this.activeOverlays.size === 0) {
      if (this.overlayContainer) {
        this.overlayContainer.classList.add('hidden');
      }
      if (
        existing.pauseGame &&
        (this.engine.state === 'playing' || this.engine.state === 'stage_intro')
      ) {
        this.engine.paused = this.pausedBeforeOverlay;
      }
    }
    this.onOverlayChange?.();
  }

  private closeOverlaysByOwner(ownerId: string): void {
    for (const [fullId, entry] of Array.from(this.activeOverlays.entries())) {
      if (entry.ownerId === ownerId) {
        this.closeOverlay(fullId);
      }
    }
  }
}
