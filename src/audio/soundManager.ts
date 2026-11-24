// Web Audio API zero-latency polyphonic SFX mixer for all 21 extracted WAV files

export interface AudioManifestEntry {
  index: number;
  name: string;
  file: string;
}

export class SoundManager {
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private rawBuffers = new Map<string, ArrayBuffer>();
  private lastPlayed = new Map<string, number>();

  muted = false;
  volume = 0.8;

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
      this.gainNode.gain.value = this.muted ? 0 : this.volume;
      this.gainNode.connect(this.ctx.destination);

      // Decode all preloaded WAVs in parallel
      const entries = Array.from(this.rawBuffers.entries());
      await Promise.all(
        entries.map(async ([name, ab]) => {
          try {
            const decoded = await this.ctx!.decodeAudioData(ab.slice(0));
            this.buffers.set(name, decoded);
          } catch {
            // Skip invalid buffer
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
      this.gainNode.gain.value = this.muted ? 0 : this.volume;
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.gainNode) {
      this.gainNode.gain.value = this.muted ? 0 : this.volume;
    }
  }

  play(name: string): void {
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
    src.connect(this.gainNode);
    src.start(0);
  }
}
