import { ControlMessage } from './protocol';
import { decodeSdpBlob, encodeSdpBlob, hasPublicIceCandidate } from './sdpCodec';
import { NetTransport, TransportConnectionState } from './transport';

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.qq.com:3478' },
  { urls: 'stun:stun.miwifi.com:3478' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
];

const ICE_GATHER_TIMEOUT_MS = 4500;
const ICE_PUBLIC_SETTLE_MS = 600;
const DISCONNECT_GRACE_MS = 10000;

function waitForIceGathering(pc: RTCPeerConnection, timeoutMs = ICE_GATHER_TIMEOUT_MS): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise<void>((resolve) => {
    let done = false;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (settleTimer !== null) clearTimeout(settleTimer);
      pc.removeEventListener('icegatheringstatechange', onState);
      pc.removeEventListener('icecandidate', onCandidate);
      resolve();
    };
    const onState = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    const onCandidate = (ev: RTCPeerConnectionIceEvent) => {
      if (!ev.candidate) {
        finish();
        return;
      }
      if (hasPublicIceCandidate(ev.candidate.candidate)) {
        // Once we have a public srflx/relay candidate, allow a short settle window for any remaining candidates
        if (settleTimer !== null) clearTimeout(settleTimer);
        settleTimer = setTimeout(finish, ICE_PUBLIC_SETTLE_MS);
      }
    };
    const timer = setTimeout(finish, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onState);
    pc.addEventListener('icecandidate', onCandidate);
  });
}

interface PendingOpenWaiter {
  resolve: () => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Serverless WebRTC DataChannel transport using Vanilla ICE (copy-paste Offer/Answer).
 * Uses two channels:
 *   - 'ctrl'  (reliable, ordered) for lobby/match control, sync hashes & reliable NACK input recovery
 *   - 'input' (unreliable, unordered, maxRetransmits=0) for 50 Hz redundant input packets
 */
export class WebRtcTransport implements NetTransport {
  private pc: RTCPeerConnection;
  private ctrlCh: RTCDataChannel | null = null;
  private inputCh: RTCDataChannel | null = null;

  private inputCbs: ((data: Uint8Array) => void)[] = [];
  private ctrlCbs: ((msg: ControlMessage) => void)[] = [];
  private closeCbs: ((reason?: string) => void)[] = [];
  private connStateCbs: ((state: TransportConnectionState) => void)[] = [];
  private openWaiters: PendingOpenWaiter[] = [];
  private disconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private isReconnecting = false;
  private closed = false;
  private _hasPublicCandidate = false;

  constructor() {
    if (typeof RTCPeerConnection === 'undefined') {
      throw new Error('WEBRTC_UNSUPPORTED');
    }
    this.pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.pc.onconnectionstatechange = () => {
      const st = this.pc.connectionState;
      if (st === 'connected') {
        this.handleRecoveredConnection();
      } else if (st === 'disconnected') {
        this.handleTransientDisconnect();
      } else if (st === 'failed' || st === 'closed') {
        this.emitClose(st === 'failed' ? 'ice_failed' : 'closed');
      }
    };
    this.pc.oniceconnectionstatechange = () => {
      const st = this.pc.iceConnectionState;
      if (st === 'connected' || st === 'completed') {
        this.handleRecoveredConnection();
      } else if (st === 'disconnected') {
        this.handleTransientDisconnect();
      } else if (st === 'failed' || st === 'closed') {
        this.emitClose(st === 'failed' ? 'ice_failed' : 'closed');
      }
    };
  }

  get isOpen(): boolean {
    return (
      !this.closed &&
      this.ctrlCh?.readyState === 'open' &&
      this.inputCh?.readyState === 'open'
    );
  }

  /** True if the gathered local SDP included at least one STUN/TURN public candidate */
  get hasPublicCandidate(): boolean {
    return this._hasPublicCandidate;
  }

  /** True if this Host transport is still in a clean state to accept a Guest Reply Code */
  get canAcceptAnswer(): boolean {
    return !this.closed && this.pc.signalingState === 'have-local-offer';
  }

  private handleTransientDisconnect(): void {
    if (this.closed) return;
    if (!this.isReconnecting) {
      this.isReconnecting = true;
      for (const cb of this.connStateCbs) cb('reconnecting');
    }
    if (this.disconnectTimer === null) {
      this.disconnectTimer = setTimeout(() => {
        this.disconnectTimer = null;
        if (this.closed) return;
        const st = this.pc.connectionState;
        const iceSt = this.pc.iceConnectionState;
        if (st !== 'connected' && iceSt !== 'connected' && iceSt !== 'completed') {
          this.emitClose('disconnected_timeout');
        }
      }, DISCONNECT_GRACE_MS);
    }
  }

  private handleRecoveredConnection(): void {
    if (this.disconnectTimer !== null) {
      clearTimeout(this.disconnectTimer);
      this.disconnectTimer = null;
    }
    if (this.isReconnecting) {
      this.isReconnecting = false;
      for (const cb of this.connStateCbs) cb('connected');
    }
  }

  private clearDisconnectTimer(): void {
    if (this.disconnectTimer !== null) {
      clearTimeout(this.disconnectTimer);
      this.disconnectTimer = null;
    }
    this.isReconnecting = false;
  }

  private bindCtrlChannel(ch: RTCDataChannel): void {
    this.ctrlCh = ch;
    ch.onopen = () => this.checkOpen();
    ch.onclose = () => this.emitClose('channel_closed');
    ch.onerror = () => this.emitClose('channel_error');
    ch.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      try {
        const parsed = JSON.parse(ev.data) as ControlMessage;
        for (const cb of this.ctrlCbs) cb(parsed);
      } catch {
        // Ignore malformed control frame
      }
    };
    if (ch.readyState === 'open') this.checkOpen();
  }

  private bindInputChannel(ch: RTCDataChannel): void {
    this.inputCh = ch;
    ch.binaryType = 'arraybuffer';
    ch.onopen = () => this.checkOpen();
    ch.onclose = () => this.emitClose('channel_closed');
    ch.onerror = () => this.emitClose('channel_error');
    ch.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        const bytes = new Uint8Array(ev.data);
        for (const cb of this.inputCbs) cb(bytes);
      } else if (ArrayBuffer.isView(ev.data)) {
        const bytes = new Uint8Array(ev.data.buffer, ev.data.byteOffset, ev.data.byteLength);
        for (const cb of this.inputCbs) cb(bytes);
      } else if (typeof Blob !== 'undefined' && ev.data instanceof Blob) {
        void ev.data.arrayBuffer().then((ab) => {
          const bytes = new Uint8Array(ab);
          for (const cb of this.inputCbs) cb(bytes);
        });
      }
    };
    if (ch.readyState === 'open') this.checkOpen();
  }

  private checkOpen(): void {
    if (this.isOpen) {
      const waiters = this.openWaiters.splice(0);
      for (const w of waiters) {
        clearTimeout(w.timer);
        w.resolve();
      }
    }
  }

  private rejectAllOpenWaiters(reason: string): void {
    const waiters = this.openWaiters.splice(0);
    for (const w of waiters) {
      clearTimeout(w.timer);
      w.reject(new Error(reason));
    }
  }

  private emitClose(reason?: string): void {
    if (this.closed) return;
    this.closed = true;
    this.clearDisconnectTimer();
    this.rejectAllOpenWaiters(reason || 'CONNECTION_CLOSED');
    for (const cb of this.closeCbs) cb(reason);
  }

  /** Step 1 (Host): create channels, generate Offer, gather ICE, return compact Invite Code */
  async createHostOffer(): Promise<string> {
    this.bindCtrlChannel(this.pc.createDataChannel('ctrl', { ordered: true }));
    this.bindInputChannel(
      this.pc.createDataChannel('input', { ordered: false, maxRetransmits: 0 })
    );

    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    await waitForIceGathering(this.pc);
    if (!this.pc.localDescription) {
      throw new Error('Failed to create local Offer description');
    }
    this._hasPublicCandidate = hasPublicIceCandidate(this.pc.localDescription.sdp);
    return encodeSdpBlob(this.pc.localDescription);
  }

  /** Step 2 (Guest): accept Host Invite Code, generate Answer, gather ICE, return compact Reply Code */
  async acceptOfferAndCreateAnswer(offerBlob: string): Promise<string> {
    const offer = await decodeSdpBlob(offerBlob, 'offer');

    this.pc.ondatachannel = (ev) => {
      if (ev.channel.label === 'ctrl') {
        this.bindCtrlChannel(ev.channel);
      } else if (ev.channel.label === 'input') {
        this.bindInputChannel(ev.channel);
      }
    };

    await this.pc.setRemoteDescription(offer);
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    await waitForIceGathering(this.pc);
    if (!this.pc.localDescription) {
      throw new Error('Failed to create local Answer description');
    }
    this._hasPublicCandidate = hasPublicIceCandidate(this.pc.localDescription.sdp);
    return encodeSdpBlob(this.pc.localDescription);
  }

  /** Step 3 (Host): accept Guest Reply Code and complete P2P connection */
  async completeHostHandshake(answerBlob: string): Promise<void> {
    if (this.closed) {
      throw new Error('CONNECTION_CLOSED');
    }
    if (this.pc.signalingState !== 'have-local-offer') {
      throw new Error('HANDSHAKE_ALREADY_USED');
    }
    const answer = await decodeSdpBlob(answerBlob, 'answer');
    await this.pc.setRemoteDescription(answer);
  }

  waitForOpen(timeoutMs = 20000): Promise<void> {
    if (this.isOpen) return Promise.resolve();
    if (this.closed) return Promise.reject(new Error('CONNECTION_CLOSED'));
    return new Promise<void>((resolve, reject) => {
      const waiter: PendingOpenWaiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          const idx = this.openWaiters.indexOf(waiter);
          if (idx >= 0) this.openWaiters.splice(idx, 1);
          reject(new Error('CONNECTION_TIMEOUT'));
        }, timeoutMs),
      };
      this.openWaiters.push(waiter);
    });
  }

  sendInput(data: Uint8Array): void {
    if (!this.inputCh || this.inputCh.readyState !== 'open') return;
    try {
      const ab = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
      this.inputCh.send(ab as ArrayBuffer);
    } catch {
      // Drop silently on transient congestion
    }
  }

  sendControl(msg: ControlMessage): void {
    if (!this.ctrlCh || this.ctrlCh.readyState !== 'open') return;
    try {
      this.ctrlCh.send(JSON.stringify(msg));
    } catch {
      // Ignore send errors on closing channel
    }
  }

  onInput(cb: (data: Uint8Array) => void): void {
    this.inputCbs.push(cb);
  }

  onControl(cb: (msg: ControlMessage) => void): void {
    this.ctrlCbs.push(cb);
  }

  onClose(cb: (reason?: string) => void): void {
    this.closeCbs.push(cb);
  }

  onConnectionStateChange(cb: (state: TransportConnectionState) => void): void {
    this.connStateCbs.push(cb);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.clearDisconnectTimer();
    this.rejectAllOpenWaiters('CONNECTION_CLOSED');
    try {
      this.ctrlCh?.close();
    } catch {
      // ignore
    }
    try {
      this.inputCh?.close();
    } catch {
      // ignore
    }
    try {
      this.pc.close();
    } catch {
      // ignore
    }
  }
}
