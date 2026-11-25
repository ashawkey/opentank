import { FIXED_TICK_MS, GAME_SPEED_TABLE } from '../data/constants';
import { resetEntityIdCounter } from '../engine/entities';
import { EngineNetLink, GameEngine, OnlineMatchConfig, PlayerInputState, SaveSlotData } from '../engine/gameEngine';
import {
  ControlMessage,
  MAX_REDUNDANT_INPUTS,
  OnlineLobbyConfig,
  PROTOCOL_VERSION,
  computeStagesHash,
  decodeInputPacket,
  encodeInputPacket,
  packInput,
  unpackInput,
} from './protocol';
import { NetTransport, TransportConnectionState } from './transport';

export type SessionPhase = 'lobby' | 'playing' | 'disconnected';

export interface LockstepCallbacks {
  onPeerHello?: (
    peerName: string,
    stageCount: number,
    battleId?: string,
    stageHash?: number,
    activeMods?: string[],
    modVersions?: Record<string, string>
  ) => void;
  onProtocolMismatch?: (peerVersion: number, localVersion: number) => void;
  onLobbyConfig?: (config: OnlineLobbyConfig) => void;
  /** Runs right before the engine starts the match on this peer (e.g. enable the battle's mod) */
  beforeMatchStart?: (config: OnlineMatchConfig, saveSlot?: SaveSlotData) => void;
  onMatchStarted?: (config: OnlineMatchConfig) => void;
  onPauseChanged?: (pausedBy: 1 | 2 | null) => void;
  onReturnLobby?: () => void;
  onPingUpdate?: (pingMs: number) => void;
  onConnectionStateChange?: (state: TransportConnectionState) => void;
  onDesync?: (tick: number) => void;
  onDisconnect?: (reason: string) => void;
}

export interface LockstepSessionOptions {
  activeMods?: string[];
  /** Installed mod id -> version, exchanged in `hello` so the lobby can require matching mods */
  modVersions?: Record<string, string>;
}

const SYNC_HASH_INTERVAL_TICKS = 50;
const PING_INTERVAL_MS = 1000;
const STALL_WARNING_MS = 180;
const STALL_DISCONNECT_MS = 15000;
const HEARTBEAT_TIMEOUT_MS = 15000;
const NACK_START_MS = 100;
const NACK_INTERVAL_MS = 120;
const MAX_NACK_BATCH_TICKS = 64;
const LOCAL_INPUT_HISTORY_TICKS = 600;

export class LockstepSession {
  readonly role: 'host' | 'guest';
  readonly localPlayerNum: 1 | 2;
  readonly transport: NetTransport;
  readonly engine: GameEngine;
  readonly callbacks: LockstepCallbacks;
  readonly localActiveMods: string[];

  phase: SessionPhase = 'lobby';
  localName: string;
  peerName: string;
  peerStageCount: number | null = null;
  peerStageHash: number | null = null;
  peerActiveMods: string[] | null = null;
  peerModVersions: Record<string, string> | null = null;
  readonly localModVersions: Record<string, string>;
  inputDelayTicks = 3;
  private readonly modHandlers = new Map<string, (payload: unknown) => void>();
  private readonly detachHandlers = new Map<string, () => void>();
  /** Mod messages received before the mod registered a handler (e.g. right after match start) */
  private readonly pendingModMsgs: { modId: string; payload: unknown }[] = [];
  /** Bridge handed to `engine.net` while a match is running */
  readonly netLink: EngineNetLink;

  currentTick = 0;
  epoch = 0;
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
  reconnecting = false;
  private stallMs = 0;
  private pingTimerMs = 0;
  private resendTimerMs = 0;
  private nackTimerMs = 0;
  private heartbeatIdleMs = 0;
  private heartbeatArmed = false;

  constructor(
    role: 'host' | 'guest',
    transport: NetTransport,
    engine: GameEngine,
    localName: string,
    callbacks: LockstepCallbacks = {},
    options: LockstepSessionOptions = {}
  ) {
    this.role = role;
    this.localPlayerNum = role === 'host' ? 1 : 2;
    this.transport = transport;
    this.engine = engine;
    this.localName = localName || (role === 'host' ? 'Player 1' : 'Player 2');
    this.peerName = role === 'host' ? 'Player 2' : 'Player 1';
    this.callbacks = callbacks;
    this.localActiveMods = options.activeMods ? [...options.activeMods] : [];
    this.localModVersions = { ...(options.modVersions ?? {}) };
    this.netLink = {
      role,
      localPlayerNum: this.localPlayerNum,
      send: (modId, payload) => {
        if (this.phase === 'playing') this.transport.sendControl({ type: 'mod_msg', modId, payload });
      },
      onMessage: (modId, handler) => {
        if (handler) {
          this.modHandlers.set(modId, handler);
          // Flush anything that arrived before the mod subscribed
          for (let i = 0; i < this.pendingModMsgs.length; ) {
            const m = this.pendingModMsgs[i];
            if (m.modId === modId) {
              this.pendingModMsgs.splice(i, 1);
              handler(m.payload);
            } else {
              i++;
            }
          }
        } else {
          this.modHandlers.delete(modId);
        }
      },
      onDetach: (modId, handler) => {
        if (handler) this.detachHandlers.set(modId, handler);
        else this.detachHandlers.delete(modId);
      },
      leaveToLobby: () => {
        if (this.role === 'host') this.returnToLobby();
      },
    };

    this.transport.onInput((data) => this.handleInputPacket(data));
    this.transport.onControl((msg) => this.handleControl(msg));
    this.transport.onConnectionStateChange?.((state) => {
      if (this.phase === 'disconnected') return;
      this.reconnecting = state === 'reconnecting';
      if (state === 'connected') {
        this.heartbeatIdleMs = 0;
        // Proactively resend recent inputs and request missing ticks on recovery
        if (this.phase === 'playing') {
          this.sendRecentLocalInputs();
          if (!this.remoteInputs.has(this.currentTick)) {
            this.sendInputNack();
          }
        }
      }
      this.callbacks.onConnectionStateChange?.(state);
    });
    this.transport.onClose((reason) => {
      if (this.phase === 'disconnected') return;
      this.phase = 'disconnected';
      this.detachNet();
      this.reconnecting = false;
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
      stageHash: computeStagesHash(this.engine.stages),
      activeMods: this.localActiveMods,
      modVersions: this.localModVersions,
    });
  }

  sendLobbyConfig(config: OnlineLobbyConfig): void {
    if (this.role !== 'host') return;
    this.inputDelayTicks = Math.max(1, Math.min(8, config.inputDelayTicks));
    this.transport.sendControl({
      type: 'lobby_config',
      config: {
        ...config,
        stageHash: config.stageHash ?? computeStagesHash(this.engine.stages),
      },
    });
  }

  /** Host starts the online match for both players (new game or resume from save slot) */
  hostStartMatch(config: OnlineMatchConfig, inputDelayTicks: number, saveSlot?: SaveSlotData): void {
    if (this.role !== 'host') return;
    const delay = Math.max(1, Math.min(8, Math.round(inputDelayTicks)));
    const nextEpoch = (this.epoch + 1) & 0xffff;
    this.transport.sendControl({
      type: 'start_match',
      config,
      inputDelayTicks: delay,
      epoch: nextEpoch,
      saveSlot,
    });
    this.beginMatch(config, delay, nextEpoch, saveSlot);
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
    this.nackTimerMs = 0;
    this.transport.sendControl({ type: 'resume', byPlayer: this.localPlayerNum });
    this.callbacks.onPauseChanged?.(null);
  }

  hostRestartStage(): void {
    if (this.role !== 'host' || this.phase !== 'playing') return;
    const seed = ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 1;
    const nextEpoch = (this.epoch + 1) & 0xffff;
    this.transport.sendControl({ type: 'restart_stage', seed, epoch: nextEpoch });
    this.applyStageRestart(seed, nextEpoch);
  }

  returnToLobby(): void {
    if (this.phase === 'disconnected') return;
    this.transport.sendControl({ type: 'return_lobby' });
    this.enterLobby();
  }

  disconnect(): void {
    if (this.phase === 'disconnected') return;
    this.phase = 'disconnected';
    this.detachNet();
    this.reconnecting = false;
    this.transport.close();
  }

  /** Drop the mod link (offline from now on); mods observe `engine.net === null` */
  private detachNet(): void {
    if (this.engine.net !== this.netLink) return;
    this.engine.net = null;
    const handlers = [...this.detachHandlers.values()];
    this.detachHandlers.clear();
    this.modHandlers.clear();
    for (const h of handlers) h();
  }

  private resetLockstepBuffers(inputDelayTicks: number, epoch: number): void {
    this.inputDelayTicks = Math.max(1, Math.min(8, Math.round(inputDelayTicks)));
    this.epoch = epoch & 0xffff;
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
    this.resendTimerMs = 0;
    this.nackTimerMs = 0;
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

  private beginMatch(
    config: OnlineMatchConfig,
    inputDelayTicks: number,
    epoch: number,
    saveSlot?: SaveSlotData
  ): void {
    this.resetLockstepBuffers(inputDelayTicks, epoch);
    this.pendingModMsgs.length = 0;
    this.phase = 'playing';
    this.callbacks.beforeMatchStart?.(config, saveSlot);
    this.engine.net = this.netLink;
    this.engine.startOnlineMatch(config, saveSlot);
    this.callbacks.onMatchStarted?.(config);
  }

  private applyStageRestart(seed: number, epoch: number): void {
    this.resetLockstepBuffers(this.inputDelayTicks, epoch);
    resetEntityIdCounter();
    this.engine.rng.setSeed(seed >>> 0);
    this.engine.tickCount = 0;
    this.engine.restartCurrentStage();
    this.callbacks.onPauseChanged?.(null);
  }

  private enterLobby(): void {
    this.phase = 'lobby';
    this.detachNet();
    this.engine.simulationHeld = false;
    this.pausedBy = null;
    this.stalled = false;
    this.stallMs = 0;
    this.engine.paused = false;
    this.engine.returnToTitle();
    this.callbacks.onReturnLobby?.();
  }

  private handleControl(msg: ControlMessage): void {
    this.heartbeatIdleMs = 0;
    this.heartbeatArmed = true;

    switch (msg.type) {
      case 'hello':
        if (msg.protocolVersion !== PROTOCOL_VERSION) {
          this.callbacks.onProtocolMismatch?.(msg.protocolVersion, PROTOCOL_VERSION);
          if (this.phase !== 'disconnected') {
            this.phase = 'disconnected';
            this.detachNet();
            this.transport.close();
            this.callbacks.onDisconnect?.('protocol_mismatch');
          }
          return;
        }
        this.peerName = msg.name || this.peerName;
        this.peerStageCount = msg.stageCount;
        this.peerStageHash = msg.stageHash ?? null;
        this.peerActiveMods = msg.activeMods ?? [];
        this.peerModVersions = msg.modVersions ?? {};
        this.callbacks.onPeerHello?.(
          this.peerName,
          msg.stageCount,
          msg.battleId,
          msg.stageHash,
          msg.activeMods,
          msg.modVersions
        );
        break;
      case 'lobby_config':
        this.inputDelayTicks = Math.max(1, Math.min(8, msg.config.inputDelayTicks));
        this.callbacks.onLobbyConfig?.(msg.config);
        break;
      case 'start_match':
        this.beginMatch(msg.config, msg.inputDelayTicks, msg.epoch, msg.saveSlot);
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
          this.nackTimerMs = 0;
          this.callbacks.onPauseChanged?.(null);
        }
        break;
      case 'restart_stage':
        if (this.phase === 'playing') {
          this.applyStageRestart(msg.seed, msg.epoch);
        }
        break;
      case 'return_lobby':
        this.enterLobby();
        break;
      case 'mod_msg': {
        if (this.phase !== 'playing') break;
        const handler = this.modHandlers.get(msg.modId);
        if (handler) handler(msg.payload);
        else this.pendingModMsgs.push({ modId: msg.modId, payload: msg.payload });
        break;
      }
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
      case 'input_req': {
        if (this.phase !== 'playing' || msg.epoch !== this.epoch) break;
        const startTick = Math.max(0, msg.fromTick);
        const maxEnd = Math.min(
          this.latestLocalScheduledTick,
          Math.max(msg.toTick, startTick) ,
          startTick + MAX_NACK_BATCH_TICKS - 1
        );
        const inputs: number[] = [];
        for (let t = startTick; t <= maxEnd; t++) {
          const val = this.localInputs.get(t);
          if (val === undefined) break;
          inputs.push(val);
        }
        if (inputs.length > 0) {
          this.transport.sendControl({
            type: 'input_res',
            epoch: this.epoch,
            startTick,
            inputs,
          });
        }
        break;
      }
      case 'input_res': {
        if (this.phase !== 'playing' || msg.epoch !== this.epoch) break;
        for (let i = 0; i < msg.inputs.length; i++) {
          const t = msg.startTick + i;
          if (t >= this.currentTick && !this.remoteInputs.has(t)) {
            this.remoteInputs.set(t, msg.inputs[i] & 0xff);
          }
          if (t > this.latestRemoteReceivedTick) {
            this.latestRemoteReceivedTick = t;
          }
        }
        break;
      }
    }
  }

  private handleInputPacket(data: Uint8Array): void {
    this.heartbeatIdleMs = 0;
    this.heartbeatArmed = true;

    const decoded = decodeInputPacket(data);
    if (!decoded) return;
    if (decoded.epoch !== this.epoch) return;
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
    this.transport.sendInput(encodeInputPacket(newest, inputs, this.epoch));
  }

  private sendInputNack(): void {
    if (!this.transport.isOpen || this.phase !== 'playing') return;
    const fromTick = this.currentTick;
    const toTick = Math.max(fromTick, this.latestRemoteReceivedTick, fromTick + MAX_REDUNDANT_INPUTS);
    this.transport.sendControl({
      type: 'input_req',
      epoch: this.epoch,
      fromTick,
      toTick,
    });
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
   * Handles periodic ping & heartbeat watchdog in lobby/playing, schedules local inputs,
   * requests missing ticks over reliable ctrl channel if UDP packets are lost beyond the 8-tick window,
   * and advances GameEngine in deterministic 20ms lockstep ticks.
   */
  update(realDtMs: number, localInput: PlayerInputState): void {
    if (this.phase === 'disconnected') return;

    const clamped = Math.min(250, Math.max(0, realDtMs));
    this.pingTimerMs += clamped;
    if (this.pingTimerMs >= PING_INTERVAL_MS && this.transport.isOpen) {
      this.pingTimerMs = 0;
      this.transport.sendControl({ type: 'ping', ts: performance.now() });
    }

    if (this.heartbeatArmed) {
      this.heartbeatIdleMs += clamped;
      if (this.heartbeatIdleMs >= HEARTBEAT_TIMEOUT_MS) {
        this.phase = 'disconnected';
        this.detachNet();
        this.reconnecting = false;
        this.transport.close();
        this.callbacks.onDisconnect?.('timeout');
        return;
      }
    }

    if (this.phase !== 'playing' || this.pausedBy !== null) return;
    // A mod menu phase (map / shop / reward) froze the simulation at an exact tick on both peers.
    if (this.engine.simulationHeld) {
      this.accMs = 0;
      this.stallMs = 0;
      this.stalled = false;
      return;
    }

    const speedMult = GAME_SPEED_TABLE[Math.max(0, Math.min(4, this.engine.options.gameSpeed))];
    const scaledDt = Math.trunc((clamped * speedMult) / 75);
    this.accMs += scaledDt;

    // Allow catch-up (up to 6 ticks per frame) if remote inputs are already buffered
    let stepsThisFrame = 0;
    const maxStepsPerFrame = 6;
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

        // Periodically resend our latest inputs over UDP in case packets were lost
        this.resendTimerMs += clamped;
        if (this.resendTimerMs >= 40) {
          this.resendTimerMs = 0;
          this.sendRecentLocalInputs();
        }

        // If stalled beyond brief jitter, send reliable NACK over ctrl channel immediately and repeat periodically
        if (this.stallMs >= NACK_START_MS) {
          if (this.nackTimerMs === 0 || this.nackTimerMs >= NACK_INTERVAL_MS) {
            this.nackTimerMs = clamped;
            this.sendInputNack();
          } else {
            this.nackTimerMs += clamped;
          }
        }

        if (this.stallMs >= STALL_DISCONNECT_MS) {
          this.phase = 'disconnected';
          this.detachNet();
          this.reconnecting = false;
          this.transport.close();
          this.callbacks.onDisconnect?.('timeout');
        }
        break;
      }

      this.accMs -= FIXED_TICK_MS;
      this.stallMs = 0;
      this.stalled = false;
      this.resendTimerMs = 0;
      this.nackTimerMs = 0;

      const p1Input = unpackInput(this.localPlayerNum === 1 ? localByte : remoteByte);
      const p2Input = unpackInput(this.localPlayerNum === 2 ? localByte : remoteByte);
      this.engine.stepFixedTick(FIXED_TICK_MS, p1Input, p2Input);
      const heldNow = this.engine.simulationHeld;

      // Keep a wider local input history (600 ticks = 12s) to answer NACK requests after brief drops
      const pruneLocalBefore = this.currentTick - LOCAL_INPUT_HISTORY_TICKS;
      if (pruneLocalBefore >= 0) {
        this.localInputs.delete(pruneLocalBefore);
      }
      const pruneRemoteBefore = this.currentTick - 32;
      if (pruneRemoteBefore >= 0) {
        this.remoteInputs.delete(pruneRemoteBefore);
      }

      this.currentTick++;
      stepsThisFrame++;

      // Skip the checkpoint on the tick a mod menu phase begins: the host may already have built
      // the menu state (consuming RNG) that the guest only receives afterwards as a snapshot.
      // Both peers hold on this same tick, so both skip it consistently.
      if (this.currentTick % SYNC_HASH_INTERVAL_TICKS === 0 && !heldNow) {
        const hash = this.engine.computeSyncHash();
        this.localHashes.set(this.currentTick, hash);
        this.transport.sendControl({ type: 'sync_hash', tick: this.currentTick, hash });
        this.checkSyncHash(this.currentTick);
      }
      if (heldNow) break;
    }
  }
}
