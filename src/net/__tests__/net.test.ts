import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseStageDat } from '../../data/stageLoader';
import { GameEngine, OnlineMatchConfig, PlayerInputState } from '../../engine/gameEngine';
import {
  PROTOCOL_VERSION,
  computeStagesHash,
  decodeInputPacket,
  encodeInputPacket,
  packInput,
  unpackInput,
} from '../protocol';
import { decodeSdpBlob, encodeSdpBlob, hasPublicIceCandidate } from '../sdpCodec';
import { createInMemoryTransportPair } from '../transport';
import { LockstepSession } from '../lockstepSession';
import { emptyInput } from '../../input/inputManager';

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

  it('encodes and decodes redundant binary input packets with epoch', () => {
    const pkt = encodeInputPacket(42, [1, 2, 4, 8, 16, 32, 64, 17], 7);
    expect(pkt.byteLength).toBe(15);
    const decoded = decodeInputPacket(pkt);
    expect(decoded).toEqual({
      epoch: 7,
      latestTick: 42,
      inputs: [1, 2, 4, 8, 16, 32, 64, 17],
    });
  });

  it('compresses and round-trips Offer/Answer SDP blobs, normalizes corrupt payloads, and detects public ICE candidates', async () => {
    const sampleSdp = [
      'v=0',
      'o=- 4611731400430051336 2 IN IP4 127.0.0.1',
      's=-',
      't=0 0',
      'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
      'a=candidate:1 1 udp 2122260223 192.168.1.10 54321 typ host',
      '',
    ].join('\r\n');

    expect(hasPublicIceCandidate(sampleSdp)).toBe(false);
    expect(
      hasPublicIceCandidate(`${sampleSdp}a=candidate:2 1 udp 1686052607 203.0.113.5 54321 typ srflx raddr 192.168.1.10 rport 54321\r\n`)
    ).toBe(true);

    const offerBlob = await encodeSdpBlob({ type: 'offer', sdp: sampleSdp });
    expect(offerBlob.startsWith('T1:') || offerBlob.startsWith('T1R:')).toBe(true);
    const decodedOffer = await decodeSdpBlob(offerBlob, 'offer');
    expect(decodedOffer).toEqual({ type: 'offer', sdp: sampleSdp });

    await expect(decodeSdpBlob(offerBlob, 'answer')).rejects.toThrow('WRONG_CODE_TYPE');
    await expect(decodeSdpBlob('garbage', 'offer')).rejects.toThrow('INVALID_FORMAT');
    await expect(decodeSdpBlob('T1:%%%not_base64%%%', 'offer')).rejects.toThrow('INVALID_FORMAT');
    await expect(decodeSdpBlob('T1:AAAA', 'offer')).rejects.toThrow('INVALID_FORMAT');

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

  it('recovers from 100% UDP input blackout via reliable NACK (input_req/input_res) without desync', () => {
    const stages = loadOfficialStages();
    const { a, b, advanceClock, setDropInputs, setConnectionState } = createInMemoryTransportPair({
      latencyMs: 30,
      dropRate: 0,
      seed: 101,
    });
    const hostEngine = new GameEngine(stages);
    const guestEngine = new GameEngine(stages);

    let desyncCount = 0;
    let disconnectCount = 0;
    const hostSession = new LockstepSession('host', a, hostEngine, 'HostP1', {
      onDesync: () => desyncCount++,
      onDisconnect: () => disconnectCount++,
    });
    const guestSession = new LockstepSession('guest', b, guestEngine, 'GuestP2', {
      onDesync: () => desyncCount++,
      onDisconnect: () => disconnectCount++,
    });

    hostSession.hostStartMatch(
      {
        seed: 0x22334455,
        difficulty: 2,
        credits: 5,
        gameSpeed: 1,
        startStage: 1,
        friendlyFire: false,
        randomStages: false,
        p1Name: 'HostP1',
        p2Name: 'GuestP2',
      },
      3
    );
    advanceClock(40);

    const makeInput = (f: number, off: number): PlayerInputState => ({
      up: (f + off) % 20 < 10,
      down: false,
      left: (f + off) % 20 >= 10,
      right: false,
      fireNormal: (f + off) % 7 === 0,
      fireSpecial: false,
      join: false,
    });

    // Run 40 frames normally, then drop 100% of UDP input packets for 120 frames (2.4s)
    // and simulate a transient WebRTC 'reconnecting' -> 'connected' transition
    setDropInputs(true);
    setConnectionState('reconnecting');
    expect(hostSession.reconnecting).toBe(true);
    expect(guestSession.reconnecting).toBe(true);

    for (let f = 0; f < 160; f++) {
      if (f === 60) {
        setConnectionState('connected');
      }
      hostSession.update(20, makeInput(f, 0));
      guestSession.update(20, makeInput(f, 5));
      advanceClock(20);
    }
    advanceClock(100);

    expect(hostSession.reconnecting).toBe(false);
    expect(guestSession.reconnecting).toBe(false);
    expect(disconnectCount).toBe(0);
    expect(desyncCount).toBe(0);
    // Even with 100% UDP input loss over 3.2s, reliable NACK keeps both peers progressing smoothly in sync
    expect(hostSession.currentTick).toBeGreaterThanOrEqual(50);
    expect(guestSession.currentTick).toBeGreaterThanOrEqual(50);
  });

  it('ignores stale UDP input packets from a previous epoch after hostRestartStage', () => {
    const stages = loadOfficialStages();
    const { a, b, advanceClock } = createInMemoryTransportPair({ latencyMs: 20, dropRate: 0 });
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
        seed: 0xabcdef01,
        difficulty: 2,
        credits: 5,
        gameSpeed: 1,
        startStage: 1,
        friendlyFire: false,
        randomStages: false,
        p1Name: 'HostP1',
        p2Name: 'GuestP2',
      },
      3
    );
    advanceClock(40);

    const idle: PlayerInputState = {
      up: false,
      down: false,
      left: false,
      right: false,
      fireNormal: false,
      fireSpecial: false,
      join: false,
    };

    for (let f = 0; f < 40; f++) {
      hostSession.update(20, { ...idle, up: true });
      guestSession.update(20, { ...idle, down: true });
      advanceClock(20);
    }

    const oldEpoch = hostSession.epoch;
    hostSession.hostRestartStage();
    expect(hostSession.epoch).toBe(oldEpoch + 1);

    // Inject a stale UDP input packet from the previous epoch right after restart
    a.sendInput(encodeInputPacket(5, [0x7f, 0x7f, 0x7f], oldEpoch));
    b.sendInput(encodeInputPacket(5, [0x7f, 0x7f, 0x7f], oldEpoch));
    advanceClock(40);

    for (let f = 0; f < 120; f++) {
      hostSession.update(20, { ...idle, right: f % 10 < 5 });
      guestSession.update(20, { ...idle, left: f % 10 < 5 });
      advanceClock(20);
    }
    advanceClock(60);

    expect(desyncCount).toBe(0);
    expect(hostSession.currentTick).toBeGreaterThanOrEqual(100);
    expect(guestSession.currentTick).toBeGreaterThanOrEqual(100);
  });

  it('rejects mismatched protocolVersion and disconnects cleanly', () => {
    const stages = loadOfficialStages();
    const { a, b } = createInMemoryTransportPair({ latencyMs: 0 });
    const hostEngine = new GameEngine(stages);

    let mismatchSeen = false;
    let disconnectReason = '';
    const hostSession = new LockstepSession('host', a, hostEngine, 'HostP1', {
      onProtocolMismatch: () => {
        mismatchSeen = true;
      },
      onDisconnect: (reason) => {
        disconnectReason = reason;
      },
    });

    b.sendControl({
      type: 'hello',
      protocolVersion: PROTOCOL_VERSION + 99,
      name: 'OldPeer',
      stageCount: stages.length,
      stageHash: computeStagesHash(stages),
    });

    expect(mismatchSeen).toBe(true);
    expect(disconnectReason).toBe('protocol_mismatch');
    expect(hostSession.phase).toBe('disconnected');
  });

  it('disconnects via heartbeat timeout if peer stops responding in lobby', () => {
    const stages = loadOfficialStages();
    const { a, b } = createInMemoryTransportPair({ latencyMs: 0 });
    const hostEngine = new GameEngine(stages);

    let disconnectReason = '';
    const hostSession = new LockstepSession('host', a, hostEngine, 'HostP1', {
      onDisconnect: (reason) => {
        disconnectReason = reason;
      },
    });

    // Arm heartbeat with an initial hello from peer, then stop all responses
    b.sendControl({
      type: 'hello',
      protocolVersion: PROTOCOL_VERSION,
      name: 'SilentPeer',
      stageCount: stages.length,
    });

    const idle: PlayerInputState = {
      up: false,
      down: false,
      left: false,
      right: false,
      fireNormal: false,
      fireSpecial: false,
      join: false,
    };

    // Advance 16 seconds with no peer replies
    for (let i = 0; i < 80; i++) {
      hostSession.update(200, idle);
    }

    expect(disconnectReason).toBe('timeout');
    expect(hostSession.phase).toBe('disconnected');
  });

  it('holds both peers on the same tick when a mod raises simulationHeld, without false desync on a checkpoint tick', () => {
    const { a, b, advanceClock } = createInMemoryTransportPair({ latencyMs: 20 });
    const hostEngine = new GameEngine([]);
    const guestEngine = new GameEngine([]);
    let desyncs = 0;
    const hostS = new LockstepSession('host', a, hostEngine, 'H', { onDesync: () => desyncs++ });
    const guestS = new LockstepSession('guest', b, guestEngine, 'G', { onDesync: () => desyncs++ });

    // Mimic a mod menu phase: at lockstep tick 200 (a sync-hash checkpoint) both peers hold;
    // only the host builds the menu state inside that tick and later mirrors it to the guest.
    for (const [eng, isHost] of [[hostEngine, true], [guestEngine, false]] as const) {
      eng.hooks.on('afterTick', ({ engine }) => {
        if (engine.tickCount === 200) {
          engine.simulationHeld = true;
          if (isHost) engine.setModData('menu', { built: 1 });
        }
      });
    }
    let received: unknown = null;
    guestS.netLink.onMessage('menu', (p) => (received = p));

    hostS.hostStartMatch(
      { seed: 9, difficulty: 2, credits: 3, gameSpeed: 1, startStage: 0, friendlyFire: false, randomStages: true, p1Name: 'H', p2Name: 'G' },
      3
    );
    advanceClock(30);
    expect(hostEngine.net).toBe(hostS.netLink);
    expect(guestEngine.net).toBe(guestS.netLink);

    const step = (n: number) => {
      for (let i = 0; i < n; i++) {
        hostS.update(20, emptyInput());
        guestS.update(20, emptyInput());
        advanceClock(20);
      }
    };
    step(400);
    expect(hostS.currentTick).toBe(200);
    expect(guestS.currentTick).toBe(200);
    advanceClock(100);
    expect(desyncs).toBe(0);

    // Host mirrors its state through the mod channel, then both resume
    hostS.netLink.send('menu', hostEngine.getModData('menu'));
    advanceClock(30);
    expect(received).toEqual({ built: 1 });
    guestEngine.setModData('menu', received as Record<string, unknown>);
    hostEngine.simulationHeld = false;
    guestEngine.simulationHeld = false;
    step(200);
    advanceClock(100);
    expect(hostS.currentTick).toBeGreaterThan(350);
    expect(desyncs).toBe(0);

    // Leaving the match detaches the mod link on both sides
    let detached = 0;
    hostS.netLink.onDetach('menu', () => detached++);
    guestS.netLink.onDetach('menu', () => detached++);
    hostS.returnToLobby();
    advanceClock(30);
    expect(hostEngine.net).toBeNull();
    expect(guestEngine.net).toBeNull();
    expect(detached).toBe(2);
  });
});
