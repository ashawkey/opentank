import { ControlMessage } from './protocol';

export interface NetTransport {
  readonly isOpen: boolean;
  sendInput(data: Uint8Array): void;
  sendControl(msg: ControlMessage): void;
  onInput(cb: (data: Uint8Array) => void): void;
  onControl(cb: (msg: ControlMessage) => void): void;
  onClose(cb: (reason?: string) => void): void;
  close(): void;
}

export interface InMemoryTransportOptions {
  /** Simulated one-way latency in ms (0 = synchronous/immediate via queue) */
  latencyMs?: number;
  /** Probability [0, 1) of dropping an unreliable input packet */
  dropRate?: number;
  /** Seed for deterministic packet drop simulation in tests */
  seed?: number;
}

interface ScheduledEvent {
  deliverAtMs: number;
  fn: () => void;
}

/**
 * Deterministic in-memory transport pair for unit-testing lockstep sync
 * under simulated latency and packet loss without real WebRTC sockets.
 */
export function createInMemoryTransportPair(opts: InMemoryTransportOptions = {}): {
  a: NetTransport;
  b: NetTransport;
  advanceClock: (ms: number) => void;
} {
  const latencyMs = opts.latencyMs ?? 0;
  const dropRate = opts.dropRate ?? 0;
  let rngState = (opts.seed ?? 1337) >>> 0;
  const nextRand = () => {
    rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
    return rngState / 4294967296;
  };

  let nowMs = 0;
  let open = true;
  const queue: ScheduledEvent[] = [];

  const aInputCbs: ((d: Uint8Array) => void)[] = [];
  const bInputCbs: ((d: Uint8Array) => void)[] = [];
  const aCtrlCbs: ((m: ControlMessage) => void)[] = [];
  const bCtrlCbs: ((m: ControlMessage) => void)[] = [];
  const aCloseCbs: ((r?: string) => void)[] = [];
  const bCloseCbs: ((r?: string) => void)[] = [];

  const schedule = (fn: () => void) => {
    if (latencyMs <= 0) {
      fn();
    } else {
      queue.push({ deliverAtMs: nowMs + latencyMs, fn });
    }
  };

  const closeBoth = (reason?: string) => {
    if (!open) return;
    open = false;
    for (const cb of aCloseCbs) cb(reason);
    for (const cb of bCloseCbs) cb(reason);
  };

  const a: NetTransport = {
    get isOpen() {
      return open;
    },
    sendInput(data: Uint8Array) {
      if (!open) return;
      if (dropRate > 0 && nextRand() < dropRate) return;
      const copy = new Uint8Array(data);
      schedule(() => {
        if (!open) return;
        for (const cb of bInputCbs) cb(copy);
      });
    },
    sendControl(msg: ControlMessage) {
      if (!open) return;
      const copy = JSON.parse(JSON.stringify(msg)) as ControlMessage;
      schedule(() => {
        if (!open) return;
        for (const cb of bCtrlCbs) cb(copy);
      });
    },
    onInput(cb) {
      aInputCbs.push(cb);
    },
    onControl(cb) {
      aCtrlCbs.push(cb);
    },
    onClose(cb) {
      aCloseCbs.push(cb);
    },
    close() {
      closeBoth('closed');
    },
  };

  const b: NetTransport = {
    get isOpen() {
      return open;
    },
    sendInput(data: Uint8Array) {
      if (!open) return;
      if (dropRate > 0 && nextRand() < dropRate) return;
      const copy = new Uint8Array(data);
      schedule(() => {
        if (!open) return;
        for (const cb of aInputCbs) cb(copy);
      });
    },
    sendControl(msg: ControlMessage) {
      if (!open) return;
      const copy = JSON.parse(JSON.stringify(msg)) as ControlMessage;
      schedule(() => {
        if (!open) return;
        for (const cb of aCtrlCbs) cb(copy);
      });
    },
    onInput(cb) {
      bInputCbs.push(cb);
    },
    onControl(cb) {
      bCtrlCbs.push(cb);
    },
    onClose(cb) {
      bCloseCbs.push(cb);
    },
    close() {
      closeBoth('closed');
    },
  };

  const advanceClock = (ms: number) => {
    nowMs += ms;
    queue.sort((x, y) => x.deliverAtMs - y.deliverAtMs);
    while (queue.length > 0 && queue[0].deliverAtMs <= nowMs) {
      const ev = queue.shift()!;
      ev.fn();
    }
  };

  return { a, b, advanceClock };
}
