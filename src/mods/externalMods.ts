import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core';
import type { LocalizedText, ModHost, ModManifest, ModPlugin } from './modHost';

/** On-disk `mods/<folder>/manifest.json` (desktop build only) */
export interface ExternalModManifest extends ModManifest {
  /** Entry ES module path relative to the mod folder (default `index.js`) */
  main: string;
}

interface ModFolder {
  dir: string;
  manifest: unknown;
  error: string | null;
}

export interface ExternalModScanResult {
  loaded: string[];
  errors: string[];
}

const MOD_PROTOCOL = 'tankmod';
const DEFAULT_ENTRY = 'index.js';

function isLocalizedText(value: unknown): value is LocalizedText {
  if (typeof value === 'string') return true;
  if (!value || typeof value !== 'object') return false;
  const { en, zh } = value as Record<string, unknown>;
  return typeof en === 'string' && typeof zh === 'string';
}

/** Validates a parsed `manifest.json`; throws a readable error on invalid fields. */
export function parseExternalManifest(raw: unknown): ExternalModManifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('manifest.json must be a JSON object');
  }
  const m = raw as Record<string, unknown>;
  const id = typeof m.id === 'string' ? m.id.trim() : '';
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(id)) {
    throw new Error('"id" must be a non-empty string of letters, digits, ".", "_" or "-"');
  }
  if (!isLocalizedText(m.name)) throw new Error('"name" must be a string or { "en", "zh" }');
  if (typeof m.version !== 'string' || !m.version) throw new Error('"version" must be a string');
  if (m.author !== undefined && typeof m.author !== 'string') {
    throw new Error('"author" must be a string');
  }
  if (m.description !== undefined && !isLocalizedText(m.description)) {
    throw new Error('"description" must be a string or { "en", "zh" }');
  }
  if (
    m.dependencies !== undefined &&
    (!Array.isArray(m.dependencies) || !m.dependencies.every((d) => typeof d === 'string'))
  ) {
    throw new Error('"dependencies" must be an array of mod ids');
  }
  const main = m.main === undefined ? DEFAULT_ENTRY : m.main;
  if (
    typeof main !== 'string' ||
    !/\.m?js$/i.test(main) ||
    main.split('/').some((seg) => !seg || seg === '.' || seg === '..') ||
    main.includes('\\')
  ) {
    throw new Error('"main" must be a relative .js/.mjs path inside the mod folder');
  }

  return {
    id,
    name: m.name,
    version: m.version,
    author: m.author as string | undefined,
    description: m.description as LocalizedText | undefined,
    dependencies: m.dependencies as string[] | undefined,
    source: 'custom',
    main,
  };
}

/** `tankmod://localhost/<dir>/<main>` (or `http://tankmod.localhost/...` on Windows) */
function entryUrl(dir: string, main: string): string {
  const path = [dir, ...main.split('/')].map(encodeURIComponent).join('/');
  return convertFileSrc('', MOD_PROTOCOL) + path;
}

async function loadPlugin(folder: ModFolder): Promise<ModPlugin> {
  if (folder.error) throw new Error(folder.error);
  const manifest = parseExternalManifest(folder.manifest);
  const mod = (await import(/* @vite-ignore */ entryUrl(folder.dir, manifest.main))) as {
    default?: unknown;
  };
  const exported = mod.default as Partial<ModPlugin> | ModPlugin['setup'] | undefined;
  const plugin = typeof exported === 'function' ? { setup: exported } : exported;
  if (!plugin || typeof plugin.setup !== 'function') {
    throw new Error(`${manifest.main} must \`export default { setup(api) { ... } }\``);
  }
  const { main: _main, ...modManifest } = manifest;
  return { manifest: modManifest, setup: plugin.setup, teardown: plugin.teardown };
}

/**
 * Desktop (Tauri) only: scans `mods/` next to the executable and registers every valid mod.
 * Returns an empty result in the web build, which only ships built-in mods.
 */
export async function loadExternalMods(host: ModHost): Promise<ExternalModScanResult> {
  const result: ExternalModScanResult = { loaded: [], errors: [] };
  if (!isTauri()) return result;

  let folders: ModFolder[];
  try {
    folders = await invoke<ModFolder[]>('list_mods');
  } catch (err) {
    result.errors.push(`mods/: ${err instanceof Error ? err.message : String(err)}`);
    return result;
  }

  for (const folder of folders) {
    try {
      const plugin = await loadPlugin(folder);
      if (host.has(plugin.manifest.id)) {
        throw new Error(`duplicate mod id "${plugin.manifest.id}"`);
      }
      host.register(plugin);
      result.loaded.push(plugin.manifest.id);
    } catch (err) {
      result.errors.push(`mods/${folder.dir}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return result;
}
