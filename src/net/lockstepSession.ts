import { FIXED_TICK_MS, GAME_SPEED_TABLE } from '../data/constants';
import { resetEntityIdCounter } from '../engine/entities';
import { GameEngine, OnlineMatchConfig, PlayerInputState, SaveSlotData } from '../engine/gameEngine';
import {
  ControlMessage,
  MAX_REDUNDANT_INPUTS,
  OnlineLobbyConfig,
  PROTOCOL_VERSION,
  decodeInputPacket,
  encodeInputPacket,
  packInput,
  unpackInput,
} from './protocol';
import { NetTransport } from './transport';

export type SessionPhase = 'lobby' | 'playing' | 'disconnected';

export interface LockstepCallbacks {
  onPeerHello?: (peerName: string, stageCount: number, battleId?: string) => void;
  onLobbyConfig?: (config: OnlineLobbyConfig) => void;
  onMatchStarted?: (config: OnlineMatchConfig) => void;
  onPauseChanged?: (pausedBy: 1 | 2 | null) => void;
  onReturnLobby?: () => void;
  onPingUpdate?: (pingMs: number) => void;
  onDesync?: (tick: number) => void;
  onDisconnect?: (reason: string) => void;
}

const SYNC_HASH_INTERVAL_TICKS = 50;
const PING_INTERVAL_MS = 1000;
const STALL_WARNING_MS = 180;
const STALL_DISCONNECT_MS = 15000;

export class LockstepSession {
  readonly role: 'host' | 'guest';
  readonly localPlayerNum: 1 | 2;
  readonly transport: NetTransport;
  readonly engine: GameEngine;
  readonly callbacks: LockstepCallbacks;

  phase: SessionPhase = 'lobby';
  localName: string;
  peerName: string;
  peerStageCount: number | null = null;
  inputDelayTicks = 3;

  currentTick = 0;
  private accMs = 0;
  private localInputs = new Map<number, number>();
  private remoteInputs = new Map<number, number>();
  private latestLocalScheduledTick = -1;
  private latestRemoteReceivedTick = -1;

  private localHashes = new Map<number, number>();
  private remoteHashes = new Map<number, number>();
  desynced = false;
  desyncTick: number | null = null;

  pausedBy: 1 | 2 | null = null;
  pingMs: number | null = null;
  stalled = false;
  private stallMs = 0;
  private pingTimerMs = 0;
  private resendTimerMs = 0;

  constructor(
    role: 'host' | 'guest',
    transport: NetTransport,
    engine: GameEngine,
    localName: string,
    callbacks: LockstepCallbacks = {}
  ) {
    this.role = role;
    this.localPlayerNum = role === 'host' ? 1 : 2;
    this.transport = transport;
    this.engine = engine;
    this.localName = localName || (role === 'host' ? 'Player 1' : 'Player 2');
    this.peerName = role === 'host' ? 'Player 2' : 'Player 1';
    this.callbacks = callbacks;

    this.transport.onInput((data) => this.handleInputPacket(data));
    this.transport.onControl((msg) => this.handleControl(msg));
    this.transport.onClose((reason) => {
      if (this.phase === 'disconnected') return;
      this.phase = 'disconnected';
      this.callbacks.onDisconnect?.(reason || 'disconnected');
    });
  }

  sendHello(): void {
    this.transport.sendControl({
      type: 'hello',
      protocolVersion: PROTOCOL_VERSION,
      name: this.localName,
      stageCount: this.engine.stages.length,
      battleId: this.engine.battleId,
    });
  }

  sendLobbyConfig(config: OnlineLobbyConfig): void {
    if (this.role !== 'host') return;
    this.inputDelayTicks = Math.max(1, Math.min(8, config.inputDelayTicks));
    this.transport.sendControl({ type: 'lobby_config', config });
  }

  /** Host starts the online match for both players (new game or resume from save slot) */
  hostStartMatch(config: OnlineMatchConfig, inputDelayTicks: number, saveSlot?: SaveSlotData): void {
    if (this.role !== 'host') return;
    const delay = Math.max(1, Math.min(8, Math.round(inputDelayTicks)));
    this.transport.sendControl({
      type: 'start_match',
      config,
      inputDelayTicks: delay,
      saveSlot,
    });
    this.beginMatch(config, delay, saveSlot);
  }

  requestPause(): void {
    if (this.phase !== 'playing' || this.pausedBy !== null) return;
    this.pausedBy = this.localPlayerNum;
    this.engine.paused = true;
    this.transport.sendControl({ type: 'pause', byPlayer: this.localPlayerNum });
    this.callbacks.onPauseChanged?.(this.pausedBy);
  }

  requestResume(): void {
    if (this.phase !== 'playing' || this.pausedBy === null) return;
    this.pausedBy = null;
    this.engine.paused = false;
    this.stallMs = 0;
    this.stalled = false;
    this.transport.sendControl({ type: 'resume', byPlayer: this.localPlayerNum });
    this.callbacks.onPauseChanged?.(null);
  }

  hostRestartStage(): void {
    if (this.role !== 'host' || this.phase !== 'playing') return;
    const seed = ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 1;
    this.transport.sendControl({ type: 'restart_stage', seed });
    this.applyStageRestart(seed);
  }

  returnToLobby(): void {
    if (this.phase === 'disconnected') return;
    this.transport.sendControl({ type: 'return_lobby' });
    this.enterLobby();
  }

  disconnect(): void {
    if (this.phase === 'disconnected') return;
    this.phase = 'disconnected';
    this.transport.close();
  }

  private resetLockstepBuffers(inputDelayTicks: number): void {
    this.inputDelayTicks = Math.max(1, Math.min(8, Math.round(inputDelayTicks)));
    this.currentTick = 0;
    this.accMs = 0;
    this.localInputs.clear();
    this.remoteInputs.clear();
    this.localHashes.clear();
    this.remoteHashes.clear();
    this.desynced = false;
    this.desyncTick = null;
    this.stalled = false;
    this.stallMs = 0;
    this.pausedBy = null;
    this.engine.paused = false;

    // Pre-seed ticks 0..inputDelayTicks-1 with empty inputs so tick 0 starts immediately
    for (let t = 0; t < this.inputDelayTicks; t++) {
      this.localInputs.set(t, 0);
      this.remoteInputs.set(t, 0);
    }
    this.latestLocalScheduledTick = this.inputDelayTicks - 1;
    this.latestRemoteReceivedTick = this.inputDelayTicks - 1;
  }

  private beginMatch(config: OnlineMatchConfig, inputDelayTicks: number, saveSlot?: SaveSlotData): void {
    this.resetLockstepBuffers(inputDelayTicks);
    this.engine.startOnlineMatch(config, saveSlot);
    this.phase = 'playing';
    this.callbacks.onMatchStarted?.(config);
  }

  private applyStageRestart(seed: number): void {
    this.resetLockstepBuffers(this.inputDelayTicks);
    resetEntityIdCounter();
    this.engine.rng.setSeed(seed >>> 0);
    this.engine.tickCount = 0;
    this.engine.restartCurrentStage();
    this.callbacks.onPauseChanged?.(null);
  }

  private enterLobby(): void {
    this.phase = 'lobby';
    this.pausedBy = null;
    this.stalled = false;
    this.stallMs = 0;
    this.engine.paused = false;
    this.engine.returnToTitle();
    this.callbacks.onReturnLobby?.();
  }

  private handleControl(msg: ControlMessage): void {
    switch (msg.type) {
      case 'hello':
        this.peerName = msg.name || this.peerName;
        this.peerStageCount = msg.stageCount;
        this.callbacks.onPeerHello?.(this.peerName, msg.stageCount, msg.battleId);
        break;
      case 'lobby_config':
        this.inputDelayTicks = Math.max(1, Math.min(8, msg.config.inputDelayTicks));
        this.callbacks.onLobbyConfig?.(msg.config);
        break;
      case 'start_match':
        this.beginMatch(msg.config, msg.inputDelayTicks, msg.saveSlot);
        break;
      case 'pause':
        if (this.phase === 'playing') {
          this.pausedBy = msg.byPlayer;
          this.engine.paused = true;
          this.callbacks.onPauseChanged?.(this.pausedBy);
        }
        break;
      case 'resume':
        if (this.phase === 'playing') {
          this.pausedBy = null;
          this.engine.paused = false;
          this.stallMs = 0;
          this.stalled = false;
          this.callbacks.onPauseChanged?.(null);
        }
        break;
      case 'restart_stage':
        if (this.phase === 'playing') {
          this.applyStageRestart(msg.seed);
        }
        break;
      case 'return_lobby':
        this.enterLobby();
        break;
      case 'ping':
        this.transport.sendControl({ type: 'pong', ts: msg.ts });
        break;
      case 'pong': {
        const rtt = Math.max(0, Math.round(performance.now() - msg.ts));
        this.pingMs = this.pingMs === null ? rtt : Math.round(this.pingMs * 0.7 + rtt * 0.3);
        this.callbacks.onPingUpdate?.(this.pingMs);
        break;
      }
      case 'sync_hash':
        this.remoteHashes.set(msg.tick, msg.hash);
        this.checkSyncHash(msg.tick);
        break;
    }
  }

  private handleInputPacket(data: Uint8Array): void {
    const decoded = decodeInputPacket(data);
    if (!decoded) return;
    const { latestTick, inputs } = decoded;
    const oldestTick = latestTick - (inputs.length - 1);
    for (let i = 0; i < inputs.length; i++) {
      const t = oldestTick + i;
      if (t >= this.currentTick && !this.remoteInputs.has(t)) {
        this.remoteInputs.set(t, inputs[i]);
      }
    }
    if (latestTick > this.latestRemoteReceivedTick) {
      this.latestRemoteReceivedTick = latestTick;
    }
  }

  private sendRecentLocalInputs(): void {
    if (this.latestLocalScheduledTick < 0) return;
    const newest = this.latestLocalScheduledTick;
    const oldest = Math.max(0, newest - (MAX_REDUNDANT_INPUTS - 1));
    const inputs: number[] = [];
    for (let t = oldest; t <= newest; t++) {
      inputs.push(this.localInputs.get(t) ?? 0);
    }
    this.transport.sendInput(encodeInputPacket(newest, inputs));
  }

  private checkSyncHash(tick: number): void {
    const local = this.localHashes.get(tick);
    const remote = this.remoteHashes.get(tick);
    if (local === undefined || remote === undefined) return;
    this.localHashes.delete(tick);
    this.remoteHashes.delete(tick);
    if (local !== remote && !this.desynced) {
      this.desynced = true;
      this.desyncTick = tick;
      this.callbacks.onDesync?.(tick);
    }
  }

  /**
   * Called every animation frame.
   * Handles periodic ping in lobby/playing, schedules local inputs,
   * and advances GameEngine in deterministic 20ms lockstep ticks.
   */
  update(realDtMs: number, localInput: PlayerInputState): void {
    if (this.phase === 'disconnected') return;

    const clamped = Math.min(100, Math.max(0, realDtMs));
    this.pingTimerMs += clamped;
    if (this.pingTimerMs >= PING_INTERVAL_MS && this.transport.isOpen) {
      this.pingTimerMs = 0;
      this.transport.sendControl({ type: 'ping', ts: performance.now() });
    }

    if (this.phase !== 'playing' || this.pausedBy !== null) return;

    const speedMult = GAME_SPEED_TABLE[Math.max(0, Math.min(4, this.engine.options.gameSpeed))];
    const scaledDt = Math.trunc((clamped * speedMult) / 75);
    this.accMs += scaledDt;

    // Allow mild catch-up (up to 3 ticks per frame) if remote inputs are already buffered
    let stepsThisFrame = 0;
    const maxStepsPerFrame = 3;
    const packedLocal = packInput(localInput);

    while (this.accMs >= FIXED_TICK_MS && stepsThisFrame < maxStepsPerFrame) {
      const targetTick = this.currentTick + this.inputDelayTicks;
      if (!this.localInputs.has(targetTick)) {
        this.localInputs.set(targetTick, packedLocal);
        if (targetTick > this.latestLocalScheduledTick) {
          this.latestLocalScheduledTick = targetTick;
        }
        this.sendRecentLocalInputs();
      }

      const localByte = this.localInputs.get(this.currentTick);
      const remoteByte = this.remoteInputs.get(this.currentTick);
      if (localByte === undefined || remoteByte === undefined) {
        // Wait for partner's input for currentTick without burning accumulator
        this.accMs = Math.min(this.accMs, FIXED_TICK_MS);
        this.stallMs += clamped;
        this.stalled = this.stallMs >= STALL_WARNING_MS;

        // Periodically resend our latest inputs in case UDP packets were lost
        this.resendTimerMs += clamped;
        if (this.resendTimerMs >= 40) {
          this.resendTimerMs = 0;
          this.sendRecentLocalInputs();
        }

        if (this.stallMs >= STALL_DISCONNECT_MS) {
          this.phase = 'disconnected';
          this.transport.close();
          this.callbacks.onDisconnect?.('timeout');
        }
        break;
      }

      this.accMs -= FIXED_TICK_MS;
      this.stallMs = 0;
      this.stalled = false;
      this.resendTimerMs = 0;

      const p1Input = unpackInput(this.localPlayerNum === 1 ? localByte : remoteByte);
      const p2Input = unpackInput(this.localPlayerNum === 2 ? localByte : remoteByte);
      this.engine.stepFixedTick(FIXED_TICK_MS, p1Input, p2Input);

      // Prune old ticks & compute periodic sync checksum
      const pruneBefore = this.currentTick - 32;
      if (pruneBefore >= 0) {
        this.localInputs.delete(pruneBefore);
        this.remoteInputs.delete(pruneBefore);
      }

      this.currentTick++;
      stepsThisFrame++;

      if (this.currentTick % SYNC_HASH_INTERVAL_TICKS === 0) {
        const hash = this.engine.computeSyncHash();
        this.localHashes.set(this.currentTick, hash);
        this.transport.sendControl({ type: 'sync_hash', tick: this.currentTick, hash });
        this.checkSyncHash(this.currentTick);
      }
    }
  }
}
