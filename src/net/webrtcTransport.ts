import { ControlMessage } from './protocol';
import { decodeSdpBlob, encodeSdpBlob } from './sdpCodec';
import { NetTransport } from './transport';

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.qq.com:3478' },
  { urls: 'stun:stun.miwifi.com:3478' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
];

const ICE_GATHER_TIMEOUT_MS = 2500;

function waitForIceGathering(pc: RTCPeerConnection, timeoutMs = ICE_GATHER_TIMEOUT_MS): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', onState);
      resolve();
    };
    const onState = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onState);
  });
}

/**
 * Serverless WebRTC DataChannel transport using Vanilla ICE (copy-paste Offer/Answer).
 * Uses two channels:
 *   - 'ctrl'  (reliable, ordered) for lobby/match control & sync hashes
 *   - 'input' (unreliable, unordered, maxRetransmits=0) for 50 Hz redundant input packets
 */
export class WebRtcTransport implements NetTransport {
  private pc: RTCPeerConnection;
  private ctrlCh: RTCDataChannel | null = null;
  private inputCh: RTCDataChannel | null = null;

  private inputCbs: ((data: Uint8Array) => void)[] = [];
  private ctrlCbs: ((msg: ControlMessage) => void)[] = [];
  private closeCbs: ((reason?: string) => void)[] = [];
  private openResolvers: (() => void)[] = [];
  private closed = false;

  constructor() {
    this.pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.pc.onconnectionstatechange = () => {
      const st = this.pc.connectionState;
      if (st === 'disconnected' || st === 'failed' || st === 'closed') {
        this.emitClose(st);
      }
    };
    this.pc.oniceconnectionstatechange = () => {
      const st = this.pc.iceConnectionState;
      if (st === 'failed' || st === 'closed') {
        this.emitClose(st);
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
      const resolvers = this.openResolvers.splice(0);
      for (const r of resolvers) r();
    }
  }

  private emitClose(reason?: string): void {
    if (this.closed) return;
    this.closed = true;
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
    return encodeSdpBlob(this.pc.localDescription);
  }

  /** Step 3 (Host): accept Guest Reply Code and complete P2P connection */
  async completeHostHandshake(answerBlob: string): Promise<void> {
    const answer = await decodeSdpBlob(answerBlob, 'answer');
    await this.pc.setRemoteDescription(answer);
  }

  waitForOpen(timeoutMs = 20000): Promise<void> {
    if (this.isOpen) return Promise.resolve();
    if (this.closed) return Promise.reject(new Error('CONNECTION_CLOSED'));
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('CONNECTION_TIMEOUT'));
      }, timeoutMs);

      const onOpened = () => {
        clearTimeout(timer);
        resolve();
      };
      this.openResolvers.push(onOpened);
      this.closeCbs.push((reason) => {
        clearTimeout(timer);
        reject(new Error(reason || 'CONNECTION_CLOSED'));
      });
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

  close(): void {
    if (this.closed) return;
    this.closed = true;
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
