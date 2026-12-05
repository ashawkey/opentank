import { OnlineMatchConfig, PlayerInputState, SaveSlotData } from '../engine/gameEngine';
import { StageData } from '../data/stageLoader';

export const PROTOCOL_VERSION = 3;
export const MAX_REDUNDANT_INPUTS = 8;

export interface OnlineLobbyConfig {
  battleId?: string;
  stageHash?: number;
  difficulty: number;
  credits: number;
  gameSpeed: number;
  startStage: number;
  friendlyFire: boolean;
  friendlyFlagDamage?: boolean;
  randomStages: boolean;
  customSeedText?: string;
  inputDelayTicks: number;
  saveSlotSummary: string | null;
}

export type ControlMessage =
  | {
      type: 'hello';
      protocolVersion: number;
      name: string;
      stageCount: number;
      battleId?: string;
      stageHash?: number;
      activeMods?: string[];
      /** Installed mod id -> version, so the lobby can require identical mods (e.g. Iron Protocol) */
      modVersions?: Record<string, string>;
    }
  | { type: 'lobby_config'; config: OnlineLobbyConfig }
  | { type: 'start_match'; config: OnlineMatchConfig; inputDelayTicks: number; epoch: number; saveSlot?: SaveSlotData }
  | { type: 'pause'; byPlayer: 1 | 2 }
  | { type: 'resume'; byPlayer: 1 | 2 }
  | { type: 'restart_stage'; seed: number; epoch: number }
  | { type: 'return_lobby' }
  | { type: 'ping'; ts: number }
  | { type: 'pong'; ts: number }
  | { type: 'sync_hash'; tick: number; hash: number }
  | { type: 'input_req'; epoch: number; fromTick: number; toTick: number }
  | { type: 'input_res'; epoch: number; startTick: number; inputs: number[] }
  /** Opaque, reliable & ordered message routed to the mod with the same id on the peer */
  | { type: 'mod_msg'; modId: string; payload: unknown };

/** Fast 32-bit FNV-1a checksum of a stage pack so peers can verify identical maps even if stageCount matches */
export function computeStagesHash(stages: StageData[]): number {
  let h = 2166136261 >>> 0;
  const mix = (v: number) => {
    h ^= v >>> 0;
    h = Math.imul(h, 16777619) >>> 0;
  };
  mix(stages.length);
  for (let i = 0; i < stages.length; i++) {
    const s = stages[i];
    mix(s.enemyAppearMax);
    mix(s.difficultyExcludeMask);
    for (let j = 0; j < s.enemyCounts.length; j++) {
      mix(s.enemyCounts[j]);
    }
    // Sample both tile layers deterministically (every 7th tile keeps hashing sub-millisecond across 51 stages)
    mix(s.layer0.length);
    for (let j = 0; j < s.layer0.length; j += 7) {
      mix(s.layer0[j]);
    }
    mix(s.layer1.length);
    for (let j = 0; j < s.layer1.length; j += 7) {
      mix(s.layer1[j]);
    }
  }
  return h >>> 0;
}

export function packInput(input: PlayerInputState): number {
  return (
    (input.up ? 1 : 0) |
    (input.down ? 2 : 0) |
    (input.left ? 4 : 0) |
    (input.right ? 8 : 0) |
    (input.fireNormal ? 16 : 0) |
    (input.fireSpecial ? 32 : 0) |
    (input.join ? 64 : 0)
  );
}

export function unpackInput(byte: number): PlayerInputState {
  return {
    up: (byte & 1) !== 0,
    down: (byte & 2) !== 0,
    left: (byte & 4) !== 0,
    right: (byte & 8) !== 0,
    fireNormal: (byte & 16) !== 0,
    fireSpecial: (byte & 32) !== 0,
    join: (byte & 64) !== 0,
  };
}

/**
 * Redundant binary input packet (max 15 bytes):
 *   bytes 0..1: uint16 big-endian epoch (match/restart generation)
 *   bytes 2..5: uint32 big-endian latestTick
 *   byte  6:    uint8 count (1..8)
 *   bytes 7..:  uint8 inputs ordered oldest -> newest (last element = latestTick)
 */
export function encodeInputPacket(
  latestTick: number,
  inputsOldestToNewest: number[],
  epoch = 0
): Uint8Array {
  const count = Math.max(1, Math.min(MAX_REDUNDANT_INPUTS, inputsOldestToNewest.length));
  const start = inputsOldestToNewest.length - count;
  const buf = new Uint8Array(7 + count);
  const view = new DataView(buf.buffer);
  view.setUint16(0, epoch & 0xffff, false);
  view.setUint32(2, latestTick >>> 0, false);
  buf[6] = count;
  for (let i = 0; i < count; i++) {
    buf[7 + i] = inputsOldestToNewest[start + i] & 0xff;
  }
  return buf;
}

export function decodeInputPacket(
  data: Uint8Array
): { epoch: number; latestTick: number; inputs: number[] } | null {
  if (data.byteLength < 8) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const epoch = view.getUint16(0, false);
  const latestTick = view.getUint32(2, false);
  const count = data[6];
  if (count < 1 || count > MAX_REDUNDANT_INPUTS || data.byteLength < 7 + count) return null;
  const inputs: number[] = new Array(count);
  for (let i = 0; i < count; i++) {
    inputs[i] = data[7 + i];
  }
  return { epoch, latestTick, inputs };
}
