import { OnlineMatchConfig, PlayerInputState, SaveSlotData } from '../engine/gameEngine';

export const PROTOCOL_VERSION = 1;
export const MAX_REDUNDANT_INPUTS = 8;

export interface OnlineLobbyConfig {
  battleId?: string;
  difficulty: number;
  credits: number;
  gameSpeed: number;
  startStage: number;
  friendlyFire: boolean;
  randomStages: boolean;
  inputDelayTicks: number;
  saveSlotSummary: string | null;
}

export type ControlMessage =
  | { type: 'hello'; protocolVersion: number; name: string; stageCount: number; battleId?: string }
  | { type: 'lobby_config'; config: OnlineLobbyConfig }
  | { type: 'start_match'; config: OnlineMatchConfig; inputDelayTicks: number; saveSlot?: SaveSlotData }
  | { type: 'pause'; byPlayer: 1 | 2 }
  | { type: 'resume'; byPlayer: 1 | 2 }
  | { type: 'restart_stage'; seed: number }
  | { type: 'return_lobby' }
  | { type: 'ping'; ts: number }
  | { type: 'pong'; ts: number }
  | { type: 'sync_hash'; tick: number; hash: number };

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
 * Redundant binary input packet (max 13 bytes):
 *   bytes 0..3: uint32 big-endian latestTick
 *   byte  4:    uint8 count (1..8)
 *   bytes 5..:  uint8 inputs ordered oldest -> newest (last element = latestTick)
 */
export function encodeInputPacket(latestTick: number, inputsOldestToNewest: number[]): Uint8Array {
  const count = Math.max(1, Math.min(MAX_REDUNDANT_INPUTS, inputsOldestToNewest.length));
  const start = inputsOldestToNewest.length - count;
  const buf = new Uint8Array(5 + count);
  const view = new DataView(buf.buffer);
  view.setUint32(0, latestTick >>> 0, false);
  buf[4] = count;
  for (let i = 0; i < count; i++) {
    buf[5 + i] = inputsOldestToNewest[start + i] & 0xff;
  }
  return buf;
}

export function decodeInputPacket(data: Uint8Array): { latestTick: number; inputs: number[] } | null {
  if (data.byteLength < 6) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const latestTick = view.getUint32(0, false);
  const count = data[4];
  if (count < 1 || count > MAX_REDUNDANT_INPUTS || data.byteLength < 5 + count) return null;
  const inputs: number[] = new Array(count);
  for (let i = 0; i < count; i++) {
    inputs[i] = data[5 + i];
  }
  return { latestTick, inputs };
}
