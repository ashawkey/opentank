import { describe, expect, it } from 'vitest';
import { FIXED_TICK_MS } from '../../data/constants';
import { BattleManager, ROGUELIKE_BATTLE_ID } from '../../data/battleManager';
import { GameEngine, OnlineMatchConfig } from '../../engine/gameEngine';
import { emptyInput } from '../../input/inputManager';
import { LockstepSession } from '../../net/lockstepSession';
import { createInMemoryTransportPair } from '../../net/transport';
import { ModHost } from '../modHost';
import { ironProtocolMod, ROGUELIKE_MOD_ID } from '../builtin/roguelike';
import { CoopFlow, getDepotRepairAmount } from '../builtin/roguelike/core/coopFlow';
import { RunScreens } from '../builtin/roguelike/ui/runScreens';
import type { ModApi } from '../modHost';
import { getSelectableNodeIds } from '../builtin/roguelike/core/runDirector';
import { getMenu, getRunState, grantRelicToBuild } from '../builtin/roguelike/state';
import { DEPOT_SUPPLY_GOLD } from '../builtin/roguelike/systems/depotSystem';
import { FIELD_EVENT_MAP } from '../builtin/roguelike/content/events';
import type { RunState } from '../builtin/roguelike/types';

/**
 * The mod's menus need a DOM only for rendering; the flow itself is DOM-free, so these tests
 * drive `CoopFlow` directly (the same object the screens call) and inspect RunState.
 */
function setupEngine(seed: number) {
  const engine = new GameEngine([], {}, seed);
  engine.setBattle(new BattleManager().getBattle(ROGUELIKE_BATTLE_ID)!);
  const host = new ModHost(engine);
  host.register(ironProtocolMod, { defaultEnabled: true });
  return engine;
}

/** CoopFlow bound to an engine's mod data (shares state with the mod's own instance) */
function flowFor(engine: GameEngine): CoopFlow {
  return new CoopFlow(engine);
}

function finishBattle(engine: GameEngine): void {
  engine.enemyPool = [];
  engine.enemiesRemainingToSpawn = 0;
  for (let i = 0; i < 2000 && getRunState(engine).phase === 'in_battle'; i++) {
    for (const t of engine.tanks) if (!t.isPlayer) t.dead = true;
    engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());
  }
}

describe('Iron Protocol co-op flow', () => {
  it('solo: chassis -> map -> battle -> reward -> map, simulation held only during menus', () => {
    const engine = setupEngine(11);
    engine.startNewGame(false);
    const flow = flowFor(engine);
    let run = getRunState(engine);
    expect(run.phase).toBe('chassis_pick');
    expect(engine.simulationHeld).toBe(true);

    flow.dispatch({ t: 'pick_chassis', chassis: 'bastion' });
    flow.dispatch({ t: 'start_run', protocol: 0 });
    run = getRunState(engine);
    expect(run.phase).toBe('briefing');
    expect(getMenu(run, 1).briefing?.length).toBe(3);
    flow.dispatch({ t: 'briefing_skip' });
    run = getRunState(engine);
    expect(run.phase).toBe('sector_map');
    expect(run.players['1'].chassisId).toBe('bastion');

    const first = getSelectableNodeIds(run)[0];
    flow.dispatch({ t: 'vote_node', nodeId: first });
    run = getRunState(engine);
    expect(run.phase).toBe('in_battle');
    expect(engine.simulationHeld).toBe(false);

    finishBattle(engine);
    run = getRunState(engine);
    expect(run.phase).toBe('reward_draft');
    expect(engine.simulationHeld).toBe(true);
    const opt = getMenu(run, 1).draft![1];
    flow.dispatch({ t: 'draft_take', uid: opt.uid });
    expect(getRunState(engine).phase).toBe('sector_map');
  });

  it('solo: Smuggler requires gold and blocks duplicate purchases; depot refuses unavailable choices', () => {
    const engine = setupEngine(13);
    engine.startNewGame(false);
    const flow = flowFor(engine);
    flow.dispatch({ t: 'pick_chassis', chassis: 'vanguard' });
    flow.dispatch({ t: 'start_run', protocol: 0 });
    flow.dispatch({ t: 'briefing_skip' });
    let run = getRunState(engine);
    const b = run.players['1'];
    b.gold = 0;
    const shopNode = run.sectorMap!.nodes.find((n) => getSelectableNodeIds(run).includes(n.id))!;
    shopNode.type = 'shop';
    shopNode.envTag = 'smuggler';
    flow.dispatch({ t: 'vote_node', nodeId: shopNode.id });
    run = getRunState(engine);
    expect(run.phase).toBe('shop');
    const offer = getMenu(run, 1).shop!.find((i) => i.kind === 'relic')!;
    expect(offer).toBeDefined();
    flow.dispatch({ t: 'shop_buy', uid: offer.uid }); // not enough gold
    expect(getRunState(engine).players['1'].relics[offer.refId]).toBeUndefined();
    run.players['1'].gold = offer.price + 20;
    flow.dispatch({ t: 'shop_buy', uid: offer.uid });
    run = getRunState(engine);
    expect(run.players['1'].gold).toBe(20);
    expect(run.players['1'].relics[offer.refId]).toBe(1);
    flow.dispatch({ t: 'shop_buy', uid: offer.uid }); // already sold
    expect(getRunState(engine).players['1'].gold).toBe(20);
    flow.dispatch({ t: 'shop_leave' });

    run = getRunState(engine);
    const depotNode = run.sectorMap!.nodes.find((n) => getSelectableNodeIds(run).includes(n.id))!;
    depotNode.type = 'depot';
    run.players['1'].hull = run.players['1'].maxHull;
    flow.dispatch({ t: 'vote_node', nodeId: depotNode.id });
    expect(getRunState(engine).phase).toBe('depot');
    flow.dispatch({ t: 'depot', choice: 'heal' }); // full hull: refused
    run.players['1'].subLevel = 3;
    flow.dispatch({ t: 'depot', choice: 'sub' }); // Lv3: refused
    expect(getRunState(engine).phase).toBe('depot');
    const gold = getRunState(engine).players['1'].gold;
    flow.dispatch({ t: 'depot', choice: 'supply' });
    run = getRunState(engine);
    expect(run.phase).toBe('sector_map');
    expect(run.players['1'].gold).toBe(gold + DEPOT_SUPPLY_GOLD);
  });

  it('local 2P: shared screens, P1 chooses then P2, each with their own reward / shop / gold', () => {
    const engine = setupEngine(22);
    engine.startNewGame(true);
    const flow = flowFor(engine);
    let run = getRunState(engine);
    expect(run.playerCount).toBe(2);

    expect(flow.actingPlayer()).toBe(1);
    flow.dispatch({ t: 'pick_chassis', chassis: 'vanguard' });
    expect(flow.actingPlayer()).toBe(2);
    flow.dispatch({ t: 'pick_chassis', chassis: 'pyromancer' });
    flow.dispatch({ t: 'start_run', protocol: 0 });
    flow.dispatch({ t: 'briefing_skip' });
    flow.dispatch({ t: 'briefing_skip' });
    run = getRunState(engine);
    expect(run.players['2'].chassisId).toBe('pyromancer');
    expect(run.players['1'].gold).toBe(50);
    expect(run.players['2'].gold).toBe(50);

    // Shared map: one pick (P1) moves the team
    flow.dispatch({ t: 'vote_node', nodeId: getSelectableNodeIds(run)[0] });
    finishBattle(engine);
    run = getRunState(engine);
    expect(run.phase).toBe('reward_draft');
    // Personal rewards: different option lists per player
    expect(getMenu(run, 1).draft).not.toEqual(getMenu(run, 2).draft);

    flow.dispatch({ t: 'draft_skip' }); // P1 skips (+gold)
    expect(getRunState(engine).phase).toBe('reward_draft'); // still waiting on P2
    expect(flow.actingPlayer()).toBe(2);
    const p2Opt = getMenu(getRunState(engine), 2).draft![0];
    flow.dispatch({ t: 'draft_take', uid: p2Opt.uid });
    run = getRunState(engine);
    expect(run.phase).toBe('sector_map');
    expect(run.players['1'].gold).toBeGreaterThan(run.players['2'].gold - 1); // P1 got the skip bonus

    // Depot: each player picks once; the run waits for both
    run.phase = 'sector_map';
    const fake = run.sectorMap!.nodes.find((n) => getSelectableNodeIds(run).includes(n.id))!;
    fake.type = 'depot';
    run.players['1'].hull = 1;
    run.players['2'].hull = 1;
    flow.dispatch({ t: 'vote_node', nodeId: fake.id });
    run = getRunState(engine);
    expect(run.phase).toBe('depot');
    flow.dispatch({ t: 'depot', choice: 'heal' });
    expect(getRunState(engine).phase).toBe('depot');
    flow.dispatch({ t: 'depot', choice: 'heal' });
    run = getRunState(engine);
    expect(run.phase).toBe('sector_map');
    expect(run.players['1'].hull).toBe(1 + getDepotRepairAmount(run, 1));
    expect(run.players['2'].hull).toBe(1 + getDepotRepairAmount(run, 2));
  });

  it('online 2P: shared map needs both votes, personal phases wait for both, peers stay in sync', () => {
    const { a, b, advanceClock } = createInMemoryTransportPair({ latencyMs: 30 });
    const hostEngine = setupEngine(1);
    const guestEngine = setupEngine(2);
    const versions = { [ROGUELIKE_MOD_ID]: ironProtocolMod.manifest.version };
    let desyncs = 0;
    const hostS = new LockstepSession('host', a, hostEngine, 'Host', { onDesync: () => desyncs++ }, { modVersions: versions });
    const guestS = new LockstepSession('guest', b, guestEngine, 'Guest', { onDesync: () => desyncs++ }, { modVersions: versions });
    hostS.sendHello();
    guestS.sendHello();
    advanceClock(40);
    expect(guestS.peerModVersions).toEqual(versions);

    const cfg: OnlineMatchConfig = {
      seed: 0x1234,
      battleId: ROGUELIKE_BATTLE_ID,
      difficulty: 2,
      credits: 0,
      gameSpeed: 1,
      startStage: 0,
      friendlyFire: false,
      randomStages: true,
      p1Name: 'Host',
      p2Name: 'Guest',
    };
    hostS.hostStartMatch(cfg, 3);
    advanceClock(40);
    expect(guestS.phase).toBe('playing');

    // The mod's own flow already listens on the link (attached in onNewGame); these only dispatch
    const hostFlow = flowFor(hostEngine);
    const guestFlow = flowFor(guestEngine);
    const pump = (frames = 4) => {
      for (let i = 0; i < frames; i++) {
        hostS.update(20, emptyInput());
        guestS.update(20, emptyInput());
        advanceClock(20);
      }
    };
    const runs = (): [RunState, RunState] => [getRunState(hostEngine), getRunState(guestEngine)];
    const expectSameRun = () => {
      const [h, g] = runs();
      expect(JSON.stringify(g)).toBe(JSON.stringify(h));
    };

    // Guest received the chassis-pick phase from the host
    pump();
    expect(runs()[1].phase).toBe('chassis_pick');
    expect(guestEngine.simulationHeld).toBe(true);
    expect(guestFlow.actingPlayer()).toBe(2);

    hostFlow.dispatch({ t: 'pick_chassis', chassis: 'vanguard' });
    guestFlow.dispatch({ t: 'pick_chassis', chassis: 'sapper' });
    pump();
    hostFlow.dispatch({ t: 'start_run', protocol: 0 });
    pump();
    hostFlow.dispatch({ t: 'briefing_skip' });
    guestFlow.dispatch({ t: 'briefing_skip' });
    pump();
    expectSameRun();
    let [hr] = runs();
    expect(hr.phase).toBe('sector_map');
    expect(hr.players['2'].chassisId).toBe('sapper');

    // Disagreeing votes do not move; agreeing votes start the battle on both peers
    const [n1, n2] = getSelectableNodeIds(hr);
    hostFlow.dispatch({ t: 'vote_node', nodeId: n1 });
    guestFlow.dispatch({ t: 'vote_node', nodeId: n2 ?? n1 });
    pump();
    if (n2) {
      expect(runs()[0].phase).toBe('sector_map');
      expect(getMenu(runs()[1], 1).vote).toBe(n1);
      guestFlow.dispatch({ t: 'vote_node', nodeId: n1 });
      pump();
    }
    expect(runs()[0].phase).toBe('in_battle');
    expect(runs()[1].phase).toBe('in_battle');
    expect(hostEngine.simulationHeld).toBe(false);
    expect(guestEngine.simulationHeld).toBe(false);

    // Play a few lockstep seconds; then end the battle on both peers at the same tick.
    // The reward phase is built by the host inside that tick; run enough sync-hash checkpoints
    // (every 50 ticks) around it to make sure that never reads as a desync.
    pump(200);
    expect(hostS.currentTick).toBeGreaterThan(100);
    for (const e of [hostEngine, guestEngine]) {
      e.enemyPool = [];
      e.enemiesRemainingToSpawn = 0;
      for (const t of e.tanks) if (!t.isPlayer) t.dead = true;
    }
    // Step one lockstep tick at a time so we know exactly which tick the reward phase starts on
    let rewardTick = -1;
    for (let i = 0; i < 4000 && runs()[0].phase === 'in_battle'; i++) {
      hostS.update(20, emptyInput());
      guestS.update(20, emptyInput());
      advanceClock(20);
      if (runs()[0].phase !== 'in_battle') rewardTick = hostS.currentTick;
    }
    pump();
    advanceClock(100);
    expect(rewardTick).toBeGreaterThan(0);
    expect(desyncs).toBe(0);
    [hr] = runs();
    expect(hr.phase).toBe('reward_draft');
    expect(hostEngine.simulationHeld).toBe(true);
    expect(guestEngine.simulationHeld).toBe(true);
    // Both peers froze on the same lockstep tick
    expect(hostS.currentTick).toBe(guestS.currentTick);
    expect(hostEngine.computeSyncHash()).toBe(guestEngine.computeSyncHash());
    expectSameRun();

    // Each player takes their own reward; the phase only ends when both are done
    hostFlow.dispatch({ t: 'draft_skip' });
    pump();
    expect(runs()[1].phase).toBe('reward_draft');
    expect(getMenu(runs()[1], 1).done).toBe(true);
    const gOpt = getMenu(runs()[1], 2).draft![0];
    guestFlow.dispatch({ t: 'draft_take', uid: gOpt.uid });
    pump();
    expectSameRun();
    expect(runs()[1].phase).toBe('sector_map');

    // Next battle after a full menu round trip: lockstep resumes in sync
    hostFlow.dispatch({ t: 'vote_node', nodeId: getSelectableNodeIds(runs()[0])[0] });
    guestFlow.dispatch({ t: 'vote_node', nodeId: getSelectableNodeIds(runs()[1])[0] });
    pump();
    expect(runs()[0].phase).toBe(runs()[1].phase);
    // Several sync-hash checkpoints (every 50 ticks) after resuming must all match
    const resumeTick = hostS.currentTick;
    pump(300);
    advanceClock(100);
    expect(hostS.currentTick - resumeTick).toBeGreaterThan(150);
    expect(desyncs).toBe(0);
    expect(hostS.desynced).toBe(false);
    expect(guestS.desynced).toBe(false);
  });

  it('local 2P: a partner destroyed in one battle redeploys in the next', () => {
    const engine = setupEngine(5);
    engine.startNewGame(true);
    const flow = flowFor(engine);
    flow.dispatch({ t: 'pick_chassis', chassis: 'vanguard' });
    flow.dispatch({ t: 'pick_chassis', chassis: 'bastion' });
    flow.dispatch({ t: 'start_run', protocol: 0 });
    flow.dispatch({ t: 'briefing_skip' });
    flow.dispatch({ t: 'briefing_skip' });
    flow.dispatch({ t: 'vote_node', nodeId: getSelectableNodeIds(getRunState(engine))[0] });
    for (let i = 0; i < 200; i++) engine.stepFixedTick(FIXED_TICK_MS, emptyInput(), emptyInput());

    const p2Tank = engine.tanks.find((t) => t.isPlayer && t.playerNum === 2)!;
    p2Tank.dead = true;
    engine.players[1].lives = 0;
    finishBattle(engine);
    flow.dispatch({ t: 'draft_skip' });
    flow.dispatch({ t: 'draft_skip' });

    const run = getRunState(engine);
    const ids = getSelectableNodeIds(run);
    const node = run.sectorMap!.nodes.find((n) => ids.includes(n.id))!;
    node.type = 'skirmish';
    flow.dispatch({ t: 'vote_node', nodeId: node.id });
    expect(engine.players[1].lives).toBe(1);
    expect(engine.tanks.some((t) => t.isPlayer && t.playerNum === 2 && !t.dead)).toBe(true);
  });

  it('online 2P: guest lagging behind the host still freezes on the same tick after a battle', () => {
    const { a, b, advanceClock } = createInMemoryTransportPair({ latencyMs: 5 });
    const hostEngine = setupEngine(1);
    const guestEngine = setupEngine(2);
    let desyncs = 0;
    const hostS = new LockstepSession('host', a, hostEngine, 'Host', { onDesync: () => desyncs++ });
    const guestS = new LockstepSession('guest', b, guestEngine, 'Guest', { onDesync: () => desyncs++ });
    hostS.sendHello();
    guestS.sendHello();
    advanceClock(10);
    hostS.hostStartMatch({ seed: 99, battleId: ROGUELIKE_BATTLE_ID, difficulty: 2, credits: 0, gameSpeed: 1, startStage: 0, friendlyFire: false, randomStages: true, p1Name: 'Host', p2Name: 'Guest' }, 3);
    advanceClock(10);
    const hostFlow = flowFor(hostEngine);
    const guestFlow = flowFor(guestEngine);
    const pump = (frames = 4) => {
      for (let i = 0; i < frames; i++) {
        hostS.update(20, emptyInput());
        guestS.update(20, emptyInput());
        advanceClock(20);
      }
    };
    pump();
    hostFlow.dispatch({ t: 'pick_chassis', chassis: 'vanguard' });
    guestFlow.dispatch({ t: 'pick_chassis', chassis: 'vanguard' });
    pump();
    hostFlow.dispatch({ t: 'start_run', protocol: 0 });
    pump();
    hostFlow.dispatch({ t: 'briefing_skip' });
    guestFlow.dispatch({ t: 'briefing_skip' });
    pump();
    const nodeId = getSelectableNodeIds(getRunState(hostEngine))[0];
    hostFlow.dispatch({ t: 'vote_node', nodeId });
    guestFlow.dispatch({ t: 'vote_node', nodeId });
    pump(150);

    // Clear the field on both peers at the same simulation tick (deterministically)
    const clearAt = Math.max(hostEngine.tickCount, guestEngine.tickCount) + 20;
    for (const e of [hostEngine, guestEngine]) {
      const step = e.stepFixedTick.bind(e);
      e.stepFixedTick = (dt, i1, i2) => {
        if (e.tickCount >= clearAt && getRunState(e).currentNodeId === nodeId) {
          e.enemyPool = [];
          e.enemiesRemainingToSpawn = 0;
          for (const t of e.tanks) if (!t.isPlayer) t.dead = true;
        }
        step(dt, i1, i2);
      };
    }
    // Host frames land before guest frames, so the host reaches the reward tick (and broadcasts) first
    for (let i = 0; i < 4000 && getRunState(hostEngine).phase === 'in_battle'; i++) {
      hostS.update(20, emptyInput());
      advanceClock(10);
      guestS.update(20, emptyInput());
      advanceClock(10);
    }
    pump(10);
    expect(getRunState(guestEngine).phase).toBe('reward_draft');
    expect(guestS.currentTick).toBe(hostS.currentTick);

    hostFlow.dispatch({ t: 'draft_skip' });
    guestFlow.dispatch({ t: 'draft_skip' });
    pump();
    const run = getRunState(hostEngine);
    const ids = getSelectableNodeIds(run);
    const next = run.sectorMap!.nodes.find((n) => ids.includes(n.id))!;
    next.type = 'skirmish';
    getRunState(guestEngine).sectorMap!.nodes.find((n) => n.id === next.id)!.type = 'skirmish';
    hostFlow.dispatch({ t: 'vote_node', nodeId: next.id });
    guestFlow.dispatch({ t: 'vote_node', nodeId: next.id });
    pump(400);
    advanceClock(100);
    expect(desyncs).toBe(0);
  });

  it('2P co-op: players receive distinct events and disjoint 3-choice rewards (including boss & rerolls)', () => {
    const engine = setupEngine(77);
    engine.startNewGame(true);
    const flow = flowFor(engine);
    flow.dispatch({ t: 'pick_chassis', chassis: 'vanguard' });
    flow.dispatch({ t: 'pick_chassis', chassis: 'vanguard' });
    flow.dispatch({ t: 'start_run', protocol: 0 });
    flow.dispatch({ t: 'briefing_skip' });
    flow.dispatch({ t: 'briefing_skip' });

    const optionKey = (o: { kind: string; refId: string }) => `${o.kind}:${o.refId}`;

    // 1. Event node: P1 and P2 get different events and resolve their own choices independently
    let run = getRunState(engine);
    const firstId = getSelectableNodeIds(run)[0];
    const firstNode = run.sectorMap!.nodes.find((n) => n.id === firstId)!;
    firstNode.type = 'event';
    flow.dispatch({ t: 'vote_node', nodeId: firstId });
    run = getRunState(engine);
    expect(run.phase).toBe('event');
    const e1 = getMenu(run, 1).eventId;
    const e2 = getMenu(run, 2).eventId;
    expect(e1).toBeTruthy();
    expect(e2).toBeTruthy();
    expect(e1).not.toBe(e2);
    // Each player resolves a choice from their own event
    const c1 = FIELD_EVENT_MAP[e1!]!.choices[FIELD_EVENT_MAP[e1!]!.choices.length - 1].id;
    const c2 = FIELD_EVENT_MAP[e2!]!.choices[FIELD_EVENT_MAP[e2!]!.choices.length - 1].id;
    flow.dispatch({ t: 'event_choose', choiceId: c1 });
    flow.dispatch({ t: 'event_continue' });
    expect(getRunState(engine).phase).toBe('event');
    flow.dispatch({ t: 'event_choose', choiceId: c2 });
    flow.dispatch({ t: 'event_continue' });
    expect(getRunState(engine).phase).toBe('sector_map');

    // 2. Normal reward draft + reroll: P1 and P2 options never overlap
    run = getRunState(engine);
    grantRelicToBuild(run.players['1'], 'tactical_blueprint');
    const secondId = getSelectableNodeIds(run)[0];
    const secondNode = run.sectorMap!.nodes.find((n) => n.id === secondId)!;
    secondNode.type = 'skirmish';
    flow.dispatch({ t: 'vote_node', nodeId: secondId });
    finishBattle(engine);
    run = getRunState(engine);
    expect(run.phase).toBe('reward_draft');
    const d1 = new Set(getMenu(run, 1).draft!.map(optionKey));
    const d2 = new Set(getMenu(run, 2).draft!.map(optionKey));
    for (const k of d1) expect(d2.has(k), `overlap ${k}`).toBe(false);

    // Reroll by P1 also avoids P2's current options
    flow.dispatch({ t: 'draft_reroll' });
    const d1Rerolled = new Set(getMenu(getRunState(engine), 1).draft!.map(optionKey));
    for (const k of d1Rerolled) expect(d2.has(k), `reroll overlap ${k}`).toBe(false);
    flow.dispatch({ t: 'draft_skip' });
    flow.dispatch({ t: 'draft_skip' });

    // 3. Boss reward draft: P1 and P2 get disjoint boss relics (signature relic is not duplicated)
    run = getRunState(engine);
    const bossNode = run.sectorMap!.nodes.find((n) => n.type === 'boss')!;
    run.currentNodeId = bossNode.id;
    run.battleNodeType = 'boss';
    run.battleBossId = bossNode.bossId ?? null;
    flow.enterPostBattle();
    run = getRunState(engine);
    expect(run.phase).toBe('boss_reward');
    const b1 = new Set(getMenu(run, 1).draft!.map(optionKey));
    const b2 = new Set(getMenu(run, 2).draft!.map(optionKey));
    expect(b1.size).toBe(3);
    expect(b2.size).toBe(3);
    for (const k of b1) expect(b2.has(k), `boss overlap ${k}`).toBe(false);
  });

  it('2P difficulty scaling: Boss HP x2, Elite HP x1.5, and more stage enemies (capped at 50)', () => {
    const startNodeBattle = (twoPlayers: boolean, nodeType: 'boss' | 'elite') => {
      const engine = setupEngine(99);
      engine.startNewGame(twoPlayers);
      const flow = flowFor(engine);
      flow.dispatch({ t: 'pick_chassis', chassis: 'vanguard' });
      if (twoPlayers) flow.dispatch({ t: 'pick_chassis', chassis: 'bastion' });
      flow.dispatch({ t: 'start_run', protocol: 0 });
      flow.dispatch({ t: 'briefing_skip' });
      if (twoPlayers) flow.dispatch({ t: 'briefing_skip' });
      const run = getRunState(engine);
      const firstId = getSelectableNodeIds(run)[0];
      const node = run.sectorMap!.nodes.find((n) => n.id === firstId)!;
      node.type = nodeType;
      if (nodeType === 'boss') node.bossId = 'inferno_juggernaut';
      // Align RNG before entering the node so solo & 2P roll the same elite archetype
      engine.rng.setSeed(99);
      flow.dispatch({ t: 'vote_node', nodeId: firstId });
      if (twoPlayers) flow.dispatch({ t: 'vote_node', nodeId: firstId });
      return { engine, run: getRunState(engine) };
    };

    const soloBoss = startNodeBattle(false, 'boss');
    const coopBoss = startNodeBattle(true, 'boss');
    expect(coopBoss.run.bosses.length).toBe(1);
    expect(coopBoss.run.bosses[0].maxHp).toBe(soloBoss.run.bosses[0].maxHp * 2);

    const soloElite = startNodeBattle(false, 'elite');
    const coopElite = startNodeBattle(true, 'elite');
    expect(coopElite.run.elites.length).toBe(soloElite.run.elites.length);
    expect(coopElite.run.elites[0].maxHp).toBeGreaterThan(soloElite.run.elites[0].maxHp);
    expect(coopElite.engine.enemiesRemainingToSpawn).toBeLessThanOrEqual(50);
    expect(coopElite.engine.enemiesRemainingToSpawn).toBeGreaterThan(soloElite.engine.enemiesRemainingToSpawn);
  });

  it('custom seed reproduces identical Act 1 map, boss, and Quartermaster Briefing options', () => {
    const runWithSeed = (seed: number) => {
      const engine = setupEngine(999);
      engine.startNewGame(false, undefined, 1, seed);
      const flow = flowFor(engine);
      flow.dispatch({ t: 'pick_chassis', chassis: 'vanguard' });
      flow.dispatch({ t: 'start_run', protocol: 0 });
      return { engine, flow, run: getRunState(engine) };
    };
    const a = runWithSeed(20261205);
    const b = runWithSeed(20261205);
    expect(a.run.seed).toBe(20261205);
    expect(a.run.customSeed).toBe(true);
    expect(a.run.sectorMap).toEqual(b.run.sectorMap);
    expect(getMenu(a.run, 1).briefing).toEqual(getMenu(b.run, 1).briefing);

    // Taking a briefing option applies its reward and advances to sector_map
    const optId = getMenu(a.run, 1).briefing![0];
    a.flow.dispatch({ t: 'briefing_take', optionId: optId });
    expect(getRunState(a.engine).phase).toBe('sector_map');
  });

  it('Continue Game and Load Save resume at the Sector Map without entering stage_intro', () => {
    const engine = setupEngine(31415);
    engine.startNewGame(false);
    const flow = flowFor(engine);

    // Backing out of chassis_pick clears hasActiveRun so Continue is not offered
    flow.dispatch({ t: 'summary_title' });
    expect(engine.state).toBe('title');
    expect(engine.canContinueFromTitle()).toBe(false);

    // Start a real run and reach sector_map
    engine.startNewGame(false);
    flow.dispatch({ t: 'pick_chassis', chassis: 'vanguard' });
    flow.dispatch({ t: 'start_run', protocol: 0 });
    flow.dispatch({ t: 'briefing_skip' });
    expect(getRunState(engine).phase).toBe('sector_map');
    const preBattleHull = getRunState(engine).players['1'].hull;

    // 1. Leave to Title from sector_map -> Continue resumes directly at sector_map (not stage_intro)
    flow.dispatch({ t: 'summary_title' });
    expect(engine.state).toBe('title');
    expect(engine.canContinueFromTitle()).toBe(true);
    engine.startOrContinueFromTitle(1);
    expect(engine.state).toBe('title');
    expect(engine.simulationHeld).toBe(true);
    expect(getRunState(engine).phase).toBe('sector_map');
    expect(getRunState(engine).currentNodeId).toBeNull();

    // 2. Enter a Floor 0 combat node, take damage mid-battle, leave to Title -> Continue returns to sector_map with pre-battle hull
    const firstNode = getRunState(engine).sectorMap!.nodes.find((n) => n.floor === 0)!;
    flow.dispatch({ t: 'vote_node', nodeId: firstNode.id });
    expect(getRunState(engine).phase).toBe('in_battle');
    expect(engine.state).toBe('stage_intro');

    getRunState(engine).players['1'].hull = Math.max(1, preBattleHull - 3);
    // Exporting a save mid-battle checkpoints at sector_map with pre-battle state
    const midBattleSave = engine.exportSaveSlot('Iron Protocol');
    const savedRun = midBattleSave.modData?.[ROGUELIKE_MOD_ID] as ReturnType<typeof getRunState>;
    expect(savedRun.phase).toBe('sector_map');
    expect(savedRun.players['1'].hull).toBe(preBattleHull);

    // Returning to Title mid-battle & continuing restores pre-battle sector_map without starting stage_intro
    engine.returnToTitle();
    expect(engine.state).toBe('title');
    engine.startOrContinueFromTitle(1);
    expect(engine.state).toBe('title');
    expect(engine.simulationHeld).toBe(true);
    expect(getRunState(engine).phase).toBe('sector_map');
    expect(getRunState(engine).players['1'].hull).toBe(preBattleHull);

    // 3. Loading a save (even a legacy save stuck in in_battle) resumes at sector_map without entering stage_intro
    const freshEngine = setupEngine(99999);
    const legacySlot = JSON.parse(JSON.stringify(midBattleSave));
    legacySlot.modData[ROGUELIKE_MOD_ID].phase = 'in_battle';
    freshEngine.loadSaveSlot(legacySlot);
    expect(freshEngine.state).toBe('title');
    expect(freshEngine.simulationHeld).toBe(true);
    expect(getRunState(freshEngine).phase).toBe('sector_map');
    expect(getRunState(freshEngine).players['1'].hull).toBe(preBattleHull);
  });

  it('Online 2P resume loads a saved run (including 1P saves) onto sector_map in sync and lets both peers vote', () => {
    // Create a 1P save at sector_map
    const solo = setupEngine(4242);
    solo.startNewGame(false);
    const soloFlow = flowFor(solo);
    soloFlow.dispatch({ t: 'pick_chassis', chassis: 'vanguard' });
    soloFlow.dispatch({ t: 'start_run', protocol: 0 });
    soloFlow.dispatch({ t: 'briefing_skip' });
    const soloSave = solo.exportSaveSlot('Iron Protocol');

    // Resume that save in a 2P online match (host + guest over LockstepSession)
    const { a, b, advanceClock } = createInMemoryTransportPair({ latencyMs: 10 });
    const hostEngine = setupEngine(1);
    const guestEngine = setupEngine(2);
    let desyncs = 0;
    const hostS = new LockstepSession('host', a, hostEngine, 'Host', { onDesync: () => desyncs++ });
    const guestS = new LockstepSession('guest', b, guestEngine, 'Guest', { onDesync: () => desyncs++ });
    hostS.sendHello();
    guestS.sendHello();
    advanceClock(20);

    const cfg: OnlineMatchConfig = {
      seed: 7777,
      battleId: ROGUELIKE_BATTLE_ID,
      difficulty: 2,
      credits: 3,
      gameSpeed: 3,
      startStage: 0,
      friendlyFire: false,
      friendlyFlagDamage: false,
      randomStages: true,
      p1Name: 'Host',
      p2Name: 'Guest',
    };
    hostS.hostStartMatch(cfg, 3, soloSave);
    advanceClock(20);

    // Both peers land on sector_map (not stage_intro), upgraded to 2P co-op
    expect(hostEngine.state).toBe('title');
    expect(guestEngine.state).toBe('title');
    expect(hostEngine.simulationHeld).toBe(true);
    expect(guestEngine.simulationHeld).toBe(true);
    expect(getRunState(hostEngine).phase).toBe('sector_map');
    expect(getRunState(guestEngine).phase).toBe('sector_map');
    expect(getRunState(hostEngine).playerCount).toBe(2);
    expect(getRunState(guestEngine).playerCount).toBe(2);
    expect(getMenu(getRunState(hostEngine), 2).done).toBe(false);

    // Both peers vote for the same Floor 0 node -> battle starts in lockstep with identical sync hash
    const hostFlow = flowFor(hostEngine);
    const guestFlow = flowFor(guestEngine);
    const firstNode = getRunState(hostEngine).sectorMap!.nodes.find((n) => n.floor === 0)!;
    guestFlow.dispatch({ t: 'vote_node', nodeId: firstNode.id });
    advanceClock(20);
    expect(getRunState(hostEngine).phase).toBe('sector_map'); // still waiting for Host
    hostFlow.dispatch({ t: 'vote_node', nodeId: firstNode.id });
    advanceClock(20);

    expect(hostEngine.simulationHeld).toBe(false);
    expect(guestEngine.simulationHeld).toBe(false);
    expect(hostEngine.state).toBe('stage_intro');
    expect(guestEngine.state).toBe('stage_intro');
    expect(hostEngine.computeSyncHash()).toBe(guestEngine.computeSyncHash());
    expect(desyncs).toBe(0);
  });

  it('leaving sector_map via summary_title closes the overlay instead of reopening it over Title', () => {
    const engine = setupEngine(777);
    engine.startNewGame(false);
    const flow = flowFor(engine);
    flow.dispatch({ t: 'pick_chassis', chassis: 'vanguard' });
    flow.dispatch({ t: 'start_run', protocol: 0 });
    flow.dispatch({ t: 'briefing_skip' });
    expect(getRunState(engine).phase).toBe('sector_map');
    expect(engine.simulationHeld).toBe(true);

    let openCalls = 0;
    let closeCalls = 0;
    const fakeApi = {
      engine,
      getLang: () => 'zh' as const,
      ui: {
        openOverlay: () => {
          openCalls++;
          return { id: 'run', root: {} as HTMLElement, close: () => {} };
        },
        closeOverlay: () => {
          closeCalls++;
        },
        closeAllOverlays: () => {},
      },
    } as unknown as ModApi;

    const screens = new RunScreens(fakeApi, flow);
    flow.onChange = () => screens.sync();

    const prevDoc = (globalThis as Record<string, unknown>).document;
    (globalThis as Record<string, unknown>).document = {};
    try {
      // Simulate an already-open overlay before clicking "MENU" on sector_map
      (screens as unknown as { root: unknown }).root = { isConnected: true };
      flow.dispatch({ t: 'summary_title' });

      expect(engine.state).toBe('title');
      expect(engine.simulationHeld).toBe(false);
      expect(getRunState(engine).active).toBe(true);
      expect(getRunState(engine).phase).toBe('sector_map');
      expect(openCalls).toBe(0);
      expect(closeCalls).toBe(1);
    } finally {
      if (prevDoc === undefined) delete (globalThis as Record<string, unknown>).document;
      else (globalThis as Record<string, unknown>).document = prevDoc;
    }

    // Local 2P: backing out of chassis_pick still works after P1 confirmed and P2 is acting
    engine.startNewGame(true);
    flow.dispatch({ t: 'pick_chassis', chassis: 'vanguard' });
    expect(flow.actingPlayer()).toBe(2);
    flow.dispatch({ t: 'summary_title' });
    expect(engine.state).toBe('title');
    expect(engine.simulationHeld).toBe(false);
    expect(engine.canContinueFromTitle()).toBe(false);
  });

  it('field event (?) nodes have a 10% chance to turn into an Elite Ambush, prevented by Recon Radar', () => {
    let ambushes = 0;
    let normalEvents = 0;
    const TRIALS = 200;

    for (let i = 0; i < TRIALS; i++) {
      const engine = setupEngine(1000 + i * 17);
      engine.startNewGame(false);
      const flow = flowFor(engine);
      flow.dispatch({ t: 'pick_chassis', chassis: 'vanguard' });
      flow.dispatch({ t: 'start_run', protocol: 0 });
      flow.dispatch({ t: 'briefing_skip' });
      const run = getRunState(engine);
      const node = run.sectorMap!.nodes.find((n) => getSelectableNodeIds(run).includes(n.id))!;
      node.type = 'event';
      flow.dispatch({ t: 'vote_node', nodeId: node.id });
      const after = getRunState(engine);
      if (after.phase === 'in_battle') {
        ambushes++;
        expect(node.type).toBe('elite');
        expect(after.battleNodeType).toBe('elite');
        expect(after.battleWasEventAmbush).toBe(true);
      } else {
        normalEvents++;
        expect(after.phase).toBe('event');
        expect(after.battleWasEventAmbush).toBe(false);
      }
    }
    expect(ambushes).toBeGreaterThan(5);
    expect(ambushes).toBeLessThan(40);
    expect(normalEvents).toBeGreaterThan(150);

    // With Recon Radar on P1 (solo) or P2 (co-op), Field Event (?) nodes NEVER trigger an ambush
    for (const twoPlayers of [false, true]) {
      for (let i = 0; i < TRIALS; i++) {
        const engine = setupEngine(1000 + i * 17);
        engine.startNewGame(twoPlayers);
        const flow = flowFor(engine);
        flow.dispatch({ t: 'pick_chassis', chassis: 'vanguard' });
        if (twoPlayers) flow.dispatch({ t: 'pick_chassis', chassis: 'bastion' });
        flow.dispatch({ t: 'start_run', protocol: 0 });
        flow.dispatch({ t: 'briefing_skip' });
        if (twoPlayers) flow.dispatch({ t: 'briefing_skip' });
        const run = getRunState(engine);
        grantRelicToBuild(run.players[twoPlayers ? '2' : '1'], 'recon_radar', true, run);
        const node = run.sectorMap!.nodes.find((n) => getSelectableNodeIds(run).includes(n.id))!;
        node.type = 'event';
        flow.dispatch({ t: 'vote_node', nodeId: node.id });
        const after = getRunState(engine);
        expect(after.phase).toBe('event');
        expect(node.type).toBe('event');
        expect(after.battleWasEventAmbush).toBe(false);
      }
    }
  });
});
