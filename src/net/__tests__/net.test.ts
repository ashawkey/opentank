import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseStageDat } from '../../data/stageLoader';
import { GameEngine, OnlineMatchConfig, PlayerInputState } from '../../engine/gameEngine';
import {
  decodeInputPacket,
  encodeInputPacket,
  packInput,
  unpackInput,
} from '../protocol';
import { decodeSdpBlob, encodeSdpBlob } from '../sdpCodec';
import { createInMemoryTransportPair } from '../transport';
import { LockstepSession } from '../lockstepSession';

function loadOfficialStages() {
  const buf = readFileSync(resolve(__dirname, '../../../public/assets/data/Stage.dat'));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return parseStageDat(ab);
}

describe('Online Protocol & SDP Codec', () => {
  it('round-trips all 7 PlayerInputState flags in a single byte', () => {
    for (let mask = 0; mask < 128; mask++) {
      const unpacked = unpackInput(mask);
      expect(packInput(unpacked)).toBe(mask);
    }
  });

  it('encodes and decodes redundant binary input packets', () => {
    const pkt = encodeInputPacket(42, [1, 2, 4, 8, 16, 32, 64, 17]);
    expect(pkt.byteLength).toBe(13);
    const decoded = decodeInputPacket(pkt);
    expect(decoded).toEqual({
      latestTick: 42,
      inputs: [1, 2, 4, 8, 16, 32, 64, 17],
    });
  });

  it('compresses and round-trips Offer/Answer SDP blobs and rejects wrong prefixes', async () => {
    const sampleSdp = [
      'v=0',
      'o=- 4611731400430051336 2 IN IP4 127.0.0.1',
      's=-',
      't=0 0',
      'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
      'a=candidate:1 1 udp 2122260223 192.168.1.10 54321 typ host',
      '',
    ].join('\r\n');

    const offerBlob = await encodeSdpBlob({ type: 'offer', sdp: sampleSdp });
    expect(offerBlob.startsWith('T1:') || offerBlob.startsWith('T1R:')).toBe(true);
    const decodedOffer = await decodeSdpBlob(offerBlob, 'offer');
    expect(decodedOffer).toEqual({ type: 'offer', sdp: sampleSdp });

    await expect(decodeSdpBlob(offerBlob, 'answer')).rejects.toThrow('WRONG_CODE_TYPE');
    await expect(decodeSdpBlob('garbage', 'offer')).rejects.toThrow('INVALID_FORMAT');

    const answerBlob = await encodeSdpBlob({ type: 'answer', sdp: sampleSdp });
    expect(answerBlob.startsWith('T2:') || answerBlob.startsWith('T2R:')).toBe(true);
    const decodedAnswer = await decodeSdpBlob(answerBlob, 'answer');
    expect(decodedAnswer).toEqual({ type: 'answer', sdp: sampleSdp });
  });
});

describe('LockstepSession End-to-End Sync', () => {
  it('stays 100% synchronized over 500 ticks with 40ms one-way latency and 15% packet loss', () => {
    const stages = loadOfficialStages();
    const { a, b, advanceClock } = createInMemoryTransportPair({
      latencyMs: 40,
      dropRate: 0.15,
      seed: 98765,
    });

    const hostEngine = new GameEngine(stages);
    const guestEngine = new GameEngine(stages);

    let desyncCount = 0;
    const hostSession = new LockstepSession('host', a, hostEngine, 'HostP1', {
      onDesync: () => desyncCount++,
    });
    const guestSession = new LockstepSession('guest', b, guestEngine, 'GuestP2', {
      onDesync: () => desyncCount++,
    });

    hostSession.sendHello();
    guestSession.sendHello();
    advanceClock(50);
    expect(hostSession.peerName).toBe('GuestP2');
    expect(guestSession.peerName).toBe('HostP1');

    const matchConfig: OnlineMatchConfig = {
      seed: 0xdeadbeef,
      difficulty: 2,
      credits: 5,
      gameSpeed: 1,
      startStage: 1,
      friendlyFire: false,
      randomStages: false,
      p1Name: 'HostP1',
      p2Name: 'GuestP2',
    };

    hostSession.hostStartMatch(matchConfig, 3);
    advanceClock(50);
    expect(guestSession.phase).toBe('playing');

    const makeInput = (frame: number, offset: number): PlayerInputState => ({
      up: (frame + offset) % 40 < 15,
      down: (frame + offset) % 40 >= 15 && (frame + offset) % 40 < 25,
      left: (frame + offset) % 40 >= 25 && (frame + offset) % 40 < 33,
      right: (frame + offset) % 40 >= 33,
      fireNormal: (frame + offset) % 5 === 0,
      fireSpecial: (frame + offset) % 23 === 0,
      join: false,
    });

    let frame = 0;
    let hostHashAt500: number | null = null;
    let guestHashAt500: number | null = null;
    while ((hostHashAt500 === null || guestHashAt500 === null) && frame < 1500) {
      hostSession.update(20, makeInput(frame, 0));
      if (hostHashAt500 === null && hostSession.currentTick >= 500) {
        hostHashAt500 = hostEngine.computeSyncHash();
      }
      guestSession.update(20, makeInput(frame, 17));
      if (guestHashAt500 === null && guestSession.currentTick >= 500) {
        guestHashAt500 = guestEngine.computeSyncHash();
      }
      advanceClock(20);
      frame++;
    }

    // Flush remaining sync_hash control messages in flight
    advanceClock(100);

    expect(hostSession.currentTick).toBeGreaterThanOrEqual(500);
    expect(guestSession.currentTick).toBeGreaterThanOrEqual(500);
    expect(desyncCount).toBe(0);
    expect(hostSession.desynced).toBe(false);
    expect(guestSession.desynced).toBe(false);
    expect(hostHashAt500).not.toBeNull();
    expect(guestHashAt500).not.toBeNull();
  });

  it('resumes a 2P co-op match from SaveSlotData with both P1 & P2 profiles synced', () => {
    const stages = loadOfficialStages();
    const origEngine = new GameEngine(stages);
    origEngine.startOnlineMatch({
      seed: 0x11223344,
      difficulty: 3,
      credits: 4,
      gameSpeed: 1,
      startStage: 3,
      friendlyFire: false,
      randomStages: false,
      p1Name: 'HostP1',
      p2Name: 'GuestP2',
    });
    // Simulate mid-campaign player upgrades & scores
    origEngine.players[0].score = 12500;
    origEngine.players[0].lives = 3;
    origEngine.players[1].score = 9800;
    origEngine.players[1].lives = 5;
    const savedSlot = origEngine.exportSaveSlot();

    const { a, b, advanceClock } = createInMemoryTransportPair({
      latencyMs: 30,
      dropRate: 0.1,
      seed: 4242,
    });
    const hostEngine = new GameEngine(stages);
    const guestEngine = new GameEngine(stages);

    let desyncCount = 0;
    const hostSession = new LockstepSession('host', a, hostEngine, 'HostP1', {
      onDesync: () => desyncCount++,
    });
    const guestSession = new LockstepSession('guest', b, guestEngine, 'GuestP2', {
      onDesync: () => desyncCount++,
    });

    hostSession.hostStartMatch(
      {
        seed: 0x55667788,
        difficulty: savedSlot.difficulty,
        credits: savedSlot.creditsLeft,
        gameSpeed: 1,
        startStage: savedSlot.stageIndex,
        friendlyFire: false,
        randomStages: false,
        p1Name: 'HostP1',
        p2Name: 'GuestP2',
      },
      3,
      savedSlot
    );
    advanceClock(40);

    expect(hostEngine.stageIndex).toBe(savedSlot.stageIndex);
    expect(guestEngine.stageIndex).toBe(savedSlot.stageIndex);
    expect(hostEngine.players[0].score).toBe(12500);
    expect(guestEngine.players[0].score).toBe(12500);
    expect(hostEngine.players[1].score).toBe(9800);
    expect(guestEngine.players[1].score).toBe(9800);
    expect(hostEngine.players[1].lives).toBe(5);
    expect(guestEngine.players[1].lives).toBe(5);

    const idle: PlayerInputState = {
      up: false,
      down: false,
      left: false,
      right: false,
      fireNormal: false,
      fireSpecial: false,
      join: false,
    };

    for (let f = 0; f < 300; f++) {
      hostSession.update(20, { ...idle, up: f % 20 < 10, fireNormal: f % 9 === 0 });
      guestSession.update(20, { ...idle, right: f % 20 < 10, fireNormal: f % 11 === 0 });
      advanceClock(20);
    }
    advanceClock(80);

    expect(hostSession.currentTick).toBeGreaterThanOrEqual(200);
    expect(guestSession.currentTick).toBeGreaterThanOrEqual(200);
    expect(desyncCount).toBe(0);
    expect(hostSession.desynced).toBe(false);
    expect(guestSession.desynced).toBe(false);
  });
});
