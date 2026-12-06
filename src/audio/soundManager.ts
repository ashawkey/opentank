// Web Audio API zero-latency polyphonic SFX mixer for all 21 extracted WAV files

export interface AudioManifestEntry {
  index: number;
  name: string;
  file: string;
}

/** Master headroom scalar so peak-normalized retro WAVs sit at a comfortable listening level */
const MASTER_GAIN_SCALE = 0.55;

export class SoundManager {
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private rawBuffers = new Map<string, ArrayBuffer>();
  private lastPlayed = new Map<string, number>();

  muted = false;
  volume = 0.4;

  async preload(entries: AudioManifestEntry[], basePath = './assets/audio/'): Promise<void> {
    await Promise.all(
      entries.map(async (entry) => {
        try {
          const resp = await fetch(`${basePath}${entry.file}`);
          if (!resp.ok) return;
          const ab = await resp.arrayBuffer();
          this.rawBuffers.set(entry.name, ab);
        } catch {
          // Ignore individual audio load failure in headless environments
        }
      })
    );
  }

  /** Must be called on first user interaction (click/keydown) to unlock AudioContext */
  async unlock(): Promise<void> {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = this.muted ? 0 : this.volume * MASTER_GAIN_SCALE;
      this.gainNode.connect(this.ctx.destination);

      // Decode all preloaded WAVs in parallel
      const entries = Array.from(this.rawBuffers.entries());
      await Promise.all(
        entries.map(async ([name, ab]) => {
          try {
            const decoded = await this.ctx!.decodeAudioData(ab.slice(0));
            this.buffers.set(name, decoded);
          } catch {
            // Browsers reject WAVs below 3000 Hz (e.g. ExploseShort1 / ExploseMine1 are 2919 Hz)
            const fallback = decodeLowRatePcmWav(this.ctx!, ab);
            if (fallback) this.buffers.set(name, fallback);
          }
        })
      );
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
  }

  setVolume(vol01: number): void {
    this.volume = Math.max(0, Math.min(1, vol01));
    if (this.gainNode) {
      this.gainNode.gain.value = this.muted ? 0 : this.volume * MASTER_GAIN_SCALE;
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.gainNode) {
      this.gainNode.gain.value = this.muted ? 0 : this.volume * MASTER_GAIN_SCALE;
    }
  }

  play(name: string, volumeScale = 1): void {
    if (this.muted || !this.ctx || !this.gainNode) return;
    const buf = this.buffers.get(name);
    if (!buf) return;

    // Anti-spam throttle (25ms minimum gap for identical sound)
    const now = performance.now();
    const prev = this.lastPlayed.get(name) ?? 0;
    if (now - prev < 25) return;
    this.lastPlayed.set(name, now);

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    if (volumeScale !== 1) {
      const scaleNode = this.ctx.createGain();
      scaleNode.gain.value = Math.max(0, Math.min(1, volumeScale));
      src.connect(scaleNode);
      scaleNode.connect(this.gainNode);
    } else {
      src.connect(this.gainNode);
    }
    src.start(0);
  }
}

/** Lowest sample rate every Web Audio implementation must accept for AudioBuffers */
const MIN_BUFFER_RATE = 3000;

/**
 * Manual decoder for uncompressed 8/16-bit PCM WAVs whose sample rate is below the Web Audio minimum.
 * Each sample is repeated an integer number of times, so pitch and duration stay exactly the same.
 */
function decodeLowRatePcmWav(ctx: BaseAudioContext, ab: ArrayBuffer): AudioBuffer | null {
  const view = new DataView(ab);
  if (view.byteLength < 12 || view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) {
    return null; // not RIFF/WAVE
  }
  let channels = 0;
  let rate = 0;
  let bits = 0;
  let dataOffset = -1;
  let dataSize = 0;
  for (let off = 12; off + 8 <= view.byteLength; ) {
    const id = view.getUint32(off, false);
    const size = view.getUint32(off + 4, true);
    if (id === 0x666d7420 /* 'fmt ' */) {
      if (view.getUint16(off + 8, true) !== 1) return null; // PCM only
      channels = view.getUint16(off + 10, true);
      rate = view.getUint32(off + 12, true);
      bits = view.getUint16(off + 22, true);
    } else if (id === 0x64617461 /* 'data' */) {
      dataOffset = off + 8;
      dataSize = Math.min(size, view.byteLength - dataOffset);
    }
    off += 8 + size + (size & 1);
  }
  if (dataOffset < 0 || channels < 1 || rate <= 0 || (bits !== 8 && bits !== 16)) return null;

  const bytesPerSample = bits / 8;
  const frames = Math.floor(dataSize / (bytesPerSample * channels));
  const repeat = Math.max(1, Math.ceil(MIN_BUFFER_RATE / rate));
  if (frames === 0) return null;
  const buffer = ctx.createBuffer(channels, frames * repeat, rate * repeat);
  for (let c = 0; c < channels; c++) {
    const out = buffer.getChannelData(c);
    for (let i = 0; i < frames; i++) {
      const pos = dataOffset + (i * channels + c) * bytesPerSample;
      const v = bits === 8 ? (view.getUint8(pos) - 128) / 128 : view.getInt16(pos, true) / 32768;
      out.fill(v, i * repeat, (i + 1) * repeat);
    }
  }
  return buffer;
}
