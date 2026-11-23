// Borland Delphi 5 compatible 32-bit LCG RNG (System.Random)
// RandSeed := RandSeed * $08088405 + 1; Result := (Int64(Range) * UInt32(RandSeed)) shr 32;

export class DelphiRng {
  private seed: number;

  constructor(seed?: number) {
    this.seed = (seed !== undefined ? seed : (Date.now() ^ (Math.random() * 0xffffffff))) >>> 0;
  }

  getSeed(): number {
    return this.seed;
  }

  setSeed(seed: number): void {
    this.seed = seed >>> 0;
  }

  nextUint32(): number {
    // 0x08088405 = 134775813
    this.seed = (Math.imul(this.seed, 134775813) + 1) >>> 0;
    return this.seed;
  }

  /** Returns integer in [0, range - 1]. If range <= 0 returns 0. */
  random(range: number): number {
    if (range <= 0) return 0;
    const u = this.nextUint32();
    return Math.floor((u * range) / 4294967296);
  }

  /** Returns float in [0, 1). */
  randomFloat(): number {
    return this.nextUint32() / 4294967296;
  }
}
