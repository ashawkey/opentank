/**
 * Co-op run flow for Iron Protocol (solo, local 2P and online 2P).
 *
 * Every out-of-battle decision is an `Action` that goes through `dispatch()`:
 * - Solo / local 2P: applied immediately (local 2P menus are shared; P1 chooses, then P2).
 * - Online: the host is authoritative. The guest sends its actions to the host; the host applies
 *   them and broadcasts a full RunState snapshot + RNG seed, which the guest adopts verbatim.
 *   Phases advance only when every player is done (map: both vote for the same node),
 *   in the spirit of Slay the Spire 2 co-op.
 *
 * While a menu phase is active `engine.simulationHeld` freezes the lockstep simulation on both
 * peers at the same tick; starting the next battle is a `pendingEffect` both peers execute right
 * after applying the same snapshot, so battles resume from identical state.
 */
import type { GameEngine } from '../../../../engine/gameEngine';
import { FIELD_EVENT_MAP, drawFieldEvent } from '../content/events';
import { applyBriefingOption, drawBriefingOptions } from '../content/briefings';
import { getLastAct1BossId, rememberAct1BossId } from '../systems/metaProgression';
import { drawActLaws } from '../content/actLaws';
import { advanceToNextAct, findSectorNode, generateSectorMap, getSelectableNodeIds, recordActBoss } from './runDirector';
import {
  anyPlayerHasRelic,
  createFreshRunState,
  createPlayerBuildFromChassis,
  createPlayerMenuState,
  getMenu,
  getPlayerBuild,
  getRelicStacks,
  runPlayerNums,
  WARDEN_BASE_HP_BONUS,
} from '../state';
import {
  applyOffer,
  canRerollShopStock,
  generateDraftOptions,
  generateShopStock,
  getEventChoiceBlock,
  rerollShopStock,
  resolveFieldEventChoice,
  SHOP_PRICES,
} from '../systems/lootSystem';
import { applyPostBattleRecovery } from '../systems/combatSystem';
import { settleExpiredChains } from '../systems/chainSystem';
import { applyDepotChoice, getDepotChoices } from '../systems/depotSystem';
import type { ChassisId, DepotChoiceId, DraftOption, RunPhase, RunState, SectorNode } from '../types';
import { ROGUELIKE_MOD_ID } from '../types';

export const DRAFT_SKIP_GOLD = 15;
/** Chance (%) for a Field Event (?) node to turn into a surprise Elite Ambush on entry */
export const EVENT_AMBUSH_CHANCE_PCT = 10;
/** Relic that prevents Field Event (?) nodes from triggering Elite Ambushes */
export const ANTI_AMBUSH_RELIC_ID = 'recon_radar';

export type Action =
  | { t: 'pick_chassis'; chassis: ChassisId }
  | { t: 'start_run'; protocol: number; seed?: number }
  | { t: 'briefing_take'; optionId: string }
  | { t: 'briefing_skip' }
  | { t: 'vote_node'; nodeId: string }
  | { t: 'draft_take'; uid: string }
  | { t: 'draft_reroll' }
  | { t: 'draft_skip' }
  | { t: 'shop_buy'; uid: string }
  | { t: 'shop_reroll' }
  | { t: 'shop_leave' }
  | { t: 'depot'; choice: DepotChoiceId | 'leave' }
  | { t: 'event_choose'; choiceId: string }
  | { t: 'event_continue' }
  | { t: 'summary_endless' }
  | { t: 'summary_title' };

type NetMsg =
  | { k: 'act'; p: 1 | 2; a: Action }
  | { k: 'snap'; run: RunState; seed: number };

export { getDepotRepairAmount } from '../systems/depotSystem';

/** Phases where every player acts and the run waits until all are done */
const MENU_PHASES: readonly RunPhase[] = ['chassis_pick', 'briefing', 'sector_map', 'reward_draft', 'boss_reward', 'shop', 'depot', 'event'];
/** Run-end screens: P1 (the host online) decides what happens next */
const SUMMARY_PHASES: readonly RunPhase[] = ['victory', 'defeat'];

export function isMenuPhase(phase: RunPhase): boolean {
  return MENU_PHASES.includes(phase);
}

/** Any phase that keeps the battle simulation frozen behind a full-screen menu */
export function isHeldPhase(phase: RunPhase): boolean {
  return MENU_PHASES.includes(phase) || SUMMARY_PHASES.includes(phase);
}

export class CoopFlow {
  /** Called whenever the run changed in a way the UI must reflect */
  onChange: (() => void) | null = null;
  /**
   * Guest: post-battle snapshot that arrived while this peer was still simulating the final
   * battle ticks (the host can run up to `inputDelayTicks` ahead). Adopted once the guest
   * reaches the same hold tick, so both peers freeze on the identical tick.
   */
  private pendingSnap: { run: RunState; seed: number } | null = null;

  constructor(private readonly engine: GameEngine) {}

  get run(): RunState {
    return this.engine.getModData<RunState>(ROGUELIKE_MOD_ID, () => createFreshRunState());
  }

  private set run(next: RunState) {
    this.engine.setModData(ROGUELIKE_MOD_ID, next);
  }

  get online(): boolean {
    return this.engine.net !== null;
  }

  get isHost(): boolean {
    return !this.engine.net || this.engine.net.role === 'host';
  }

  /** Which player this screen acts for. Online: the local seat; local co-op: whoever's turn it is. */
  actingPlayer(): 1 | 2 {
    const run = this.run;
    if (this.engine.net) return this.engine.net.localPlayerNum;
    if (run.playerCount === 2 && getMenu(run, 1).done && !getMenu(run, 2).done) return 2;
    return 1;
  }

  /** True when this screen can still act in the current phase */
  canAct(): boolean {
    const run = this.run;
    // Online map votes can be changed until both agree
    if (run.phase === 'sector_map' && this.online) return true;
    if (isMenuPhase(run.phase)) return !getMenu(run, this.actingPlayer()).done;
    // Summaries: P1 decides (the host online)
    return isHeldPhase(run.phase) && this.actingPlayer() === 1 && this.isHost;
  }

  /** Players the run is still waiting on */
  waitingOn(): (1 | 2)[] {
    const run = this.run;
    return runPlayerNums(run).filter((pn) => !getMenu(run, pn).done);
  }

  // ---------------------------------------------------------------- networking

  attachNet(): void {
    const net = this.engine.net;
    if (!net) return;
    net.onMessage(ROGUELIKE_MOD_ID, (payload) => this.onNet(payload as NetMsg));
    // Link lost: this peer keeps going on its own (it now owns the run and acts for both seats)
    net.onDetach(ROGUELIKE_MOD_ID, () => {
      this.pendingSnap = null;
      const run = this.run;
      // A guest frozen after the battle, still waiting for the host's reward snapshot: run it locally
      if (run.active && run.phase === 'in_battle' && this.engine.simulationHeld) {
        this.enterPostBattle();
        return;
      }
      // Disagreeing online votes would leave both seats "done" with no way to re-vote locally
      if (run.active && run.phase === 'sector_map') this.setPhase(run, 'sector_map');
      this.tryAdvance(run);
      this.afterStateChange();
    });
  }

  private onNet(msg: NetMsg): void {
    if (msg.k === 'act') {
      if (!this.isHost) return;
      this.apply(msg.p, msg.a);
      return;
    }
    // Guest: adopt host-authoritative state
    if (this.isHost) return;
    if (!this.engine.simulationHeld) {
      // Still stepping the battle's last ticks: adopting now would freeze this peer early
      this.pendingSnap = { run: msg.run, seed: msg.seed };
      return;
    }
    this.adoptSnapshot(msg.run, msg.seed);
  }

  private adoptSnapshot(run: RunState, seed: number): void {
    this.engine.rng.setSeed(seed);
    this.run = run;
    this.afterStateChange();
  }

  /** Guest: called when its own simulation reaches the post-battle hold tick */
  adoptPendingSnapshot(): void {
    const snap = this.pendingSnap;
    if (!snap) return;
    this.pendingSnap = null;
    this.adoptSnapshot(snap.run, snap.seed);
  }

  /** Host: broadcast the authoritative run after every change */
  private broadcast(): void {
    if (this.engine.net && this.isHost) {
      this.engine.net.send(ROGUELIKE_MOD_ID, { k: 'snap', run: this.run, seed: this.engine.rng.getSeed() } satisfies NetMsg);
    }
  }

  /** Entry point for UI decisions */
  dispatch(a: Action): void {
    const p = this.actingPlayer();
    if (this.engine.net && !this.isHost) {
      // Guest: the host applies the action and answers with an authoritative snapshot
      this.engine.net.send(ROGUELIKE_MOD_ID, { k: 'act', p, a } satisfies NetMsg);
      return;
    }
    this.apply(p, a);
  }

  // ---------------------------------------------------------------- run lifecycle

  /** New run: everyone picks a chassis (P1 sets the protocol). */
  beginChassisPick(playerCount: 1 | 2, customSeed?: number): void {
    const run = createFreshRunState('vanguard', 0);
    run.playerCount = playerCount;
    run.phase = 'chassis_pick';
    if (customSeed !== undefined) {
      run.seed = (customSeed >>> 0) || 1;
      run.customSeed = true;
    }
    this.run = run;
    this.engine.simulationHeld = true;
    this.commit();
  }

  /** Move into the sector map phase (clears per-player menu state). */
  enterMap(run: RunState): void {
    if (!run.sectorMap) run.sectorMap = generateSectorMap(run.act, run.protocol, this.engine.rng, run.bossHistory ?? []);
    this.setPhase(run, 'sector_map');
  }

  /** After a won battle: recovery, then reward / boss reward / victory. */
  enterPostBattle(): void {
    const run = this.run;
    const node = findSectorNode(run.sectorMap, run.currentNodeId);
    if (node) {
      node.visited = true;
      run.lastCompletedNodeId = node.id;
    }
    run.stats.floorsCleared += 1;
    if (run.battlePerfect && (node?.type === 'elite' || node?.type === 'boss')) {
      run.stats.perfectEliteOrBoss = true;
    }
    applyPostBattleRecovery(this.engine, run);

    const wasBoss = node?.type === 'boss';
    if (wasBoss && run.battleBossId) {
      const defeated = (run.stats.bossesDefeated ??= []);
      if (!defeated.includes(run.battleBossId)) defeated.push(run.battleBossId);
      if (run.battlePerfect) {
        const perf = (run.stats.perfectBosses ??= []);
        if (!perf.includes(run.battleBossId)) perf.push(run.battleBossId);
      }
    }
    if (wasBoss && run.act === 3 && run.endlessLoop === 0) {
      settleExpiredChains(run, this.engine.rng, 99);
      this.setPhase(run, 'victory');
    } else {
      this.enterDraft(run, wasBoss, node?.type === 'elite');
    }
    this.engine.simulationHeld = true;
    this.commit();
  }

  /**
   * Defeat: both peers reach game_over on the same lockstep tick, so each one switches to the
   * summary locally (no snapshot needed); only P1/host may then leave.
   */
  enterDefeat(): void {
    const run = this.run;
    run.phase = 'defeat';
    this.afterStateChange();
  }

  private enterDraft(run: RunState, isBoss: boolean, isElite: boolean, isCrate = false): void {
    this.setPhase(run, isBoss ? 'boss_reward' : 'reward_draft');
    run.draftIsBoss = isBoss;
    run.draftIsCrate = isCrate;
    const order: (1 | 2)[] =
      run.playerCount === 2 && this.engine.rng.random(2) === 1 ? [2, 1] : runPlayerNums(run);
    const excluded: DraftOption[] = [];
    for (const pn of order) {
      const m = getMenu(run, pn);
      m.draft = generateDraftOptions(run, isBoss, isElite, this.engine.rng, pn, isCrate, excluded);
      excluded.push(...m.draft);
      const pb = getPlayerBuild(run, pn);
      m.draftRerolls = isBoss ? 0 : getRelicStacks(pb, 'tactical_blueprint') + (pb.chassisId === 'blackbox' ? 1 : 0);
    }
  }

  private setPhase(run: RunState, phase: RunPhase): void {
    run.phase = phase;
    run.menu = { '1': createPlayerMenuState(), '2': createPlayerMenuState() };
    // Solo runs never wait on P2
    if (run.playerCount === 1) run.menu['2'].done = true;
  }

  private enterNode(run: RunState, node: SectorNode): void {
    run.chainNotices = undefined;
    run.currentNodeId = node.id;
    run.battleNodeType = node.type;
    run.battleBossId = node.bossId ?? null;
    run.battleWasEventAmbush = false;

    if (node.type === 'depot') {
      this.setPhase(run, 'depot');
      return;
    }
    if (node.type === 'shop') {
      this.setPhase(run, 'shop');
      for (const pn of runPlayerNums(run)) {
        const m = getMenu(run, pn);
        m.shop = generateShopStock(run, this.engine.rng, pn);
        m.shopRerollCost = getPlayerBuild(run, pn).chassisId === 'blackbox' ? 0 : SHOP_PRICES.rerollBase;
      }
      return;
    }
    if (node.type === 'event') {
      const protectedFromAmbush = anyPlayerHasRelic(this.engine, run, ANTI_AMBUSH_RELIC_ID);
      if (!protectedFromAmbush && this.engine.rng.random(100) < EVENT_AMBUSH_CHANCE_PCT) {
        // Slay-the-Spire style ?-room ambush: reveal node as Elite and launch an Elite Ambush battle
        node.type = 'elite';
        run.battleNodeType = 'elite';
        run.battleWasEventAmbush = true;
        run.phase = 'in_battle';
        run.pendingEffect = 'start_battle';
        return;
      }
      this.setPhase(run, 'event');
      const order: (1 | 2)[] =
        run.playerCount === 2 && this.engine.rng.random(2) === 1 ? [2, 1] : runPlayerNums(run);
      const drawn = new Set<string>();
      for (const pn of order) {
        const id = drawFieldEvent(run, this.engine.rng, drawn, pn);
        getMenu(run, pn).eventId = id;
        drawn.add(id);
      }
      run.activeEventId = getMenu(run, 1).eventId ?? null;
      return;
    }
    // Combat node
    run.phase = 'in_battle';
    run.pendingEffect = 'start_battle';
  }

  private completeNonCombatNode(run: RunState): void {
    const node = findSectorNode(run.sectorMap, run.currentNodeId);
    if (node) {
      node.visited = true;
      run.lastCompletedNodeId = node.id;
    }
    run.stats.floorsCleared += 1;
    this.enterMap(run);
  }

  // ---------------------------------------------------------------- reducer (host / local only)

  private apply(p: 1 | 2, a: Action): void {
    const run = this.run;
    if (p === 2 && run.playerCount !== 2) return;
    const m = getMenu(run, p);
    const b = getPlayerBuild(run, p);

    switch (a.t) {
      case 'pick_chassis':
        if (run.phase !== 'chassis_pick') return;
        m.chassis = a.chassis;
        m.done = true;
        break;
      case 'start_run':
        // Only P1 starts (after everyone has picked)
        if (run.phase !== 'chassis_pick' || p !== 1 || this.waitingOn().length > 0) return;
        this.startRun(run, a.protocol, a.seed);
        return this.commit();
      case 'briefing_take': {
        if (run.phase !== 'briefing' || m.done || !m.briefing?.includes(a.optionId)) return;
        const out = applyBriefingOption(run, p, a.optionId, this.engine.rng);
        if (!out) return;
        this.engine.playSfx('GetCookie');
        m.done = true;
        break;
      }
      case 'briefing_skip':
        if (run.phase !== 'briefing' || m.done) return;
        m.done = true;
        break;
      case 'vote_node': {
        if (run.phase !== 'sector_map' || !getSelectableNodeIds(run).includes(a.nodeId)) return;
        if (this.online) {
          // Online: both must agree; you may change your vote until the votes match
          m.vote = a.nodeId;
          m.done = true;
        } else {
          // Local: P1's pick decides for the team
          for (const pn of runPlayerNums(run)) {
            getMenu(run, pn).vote = a.nodeId;
            getMenu(run, pn).done = true;
          }
        }
        break;
      }
      case 'draft_take': {
        if ((run.phase !== 'reward_draft' && run.phase !== 'boss_reward') || m.done) return;
        const opt = m.draft?.find((o) => o.uid === a.uid);
        if (!opt || !applyOffer(run, b, opt.kind, opt.refId, opt.goldAmount ?? 0)) return;
        if (run.phase === 'boss_reward') this.engine.playSfx('Reware', 0.4);
        else this.engine.playSfx('GetCookie');
        m.done = true;
        break;
      }
      case 'draft_reroll': {
        if (m.done || m.draftRerolls <= 0 || run.draftIsBoss) return;
        m.draftRerolls -= 1;
        const partnerDraft = run.playerCount === 2 ? getMenu(run, p === 1 ? 2 : 1).draft ?? [] : [];
        m.draft = generateDraftOptions(
          run,
          run.draftIsBoss,
          run.battleNodeType === 'elite' && !run.draftIsCrate,
          this.engine.rng,
          p,
          run.draftIsCrate ?? false,
          partnerDraft
        );
        break;
      }
      case 'draft_skip':
        if ((run.phase !== 'reward_draft' && run.phase !== 'boss_reward') || m.done) return;
        b.gold += DRAFT_SKIP_GOLD;
        run.stats.goldEarned += DRAFT_SKIP_GOLD;
        m.done = true;
        break;
      case 'shop_buy': {
        if (run.phase !== 'shop' || m.done) return;
        const item = m.shop?.find((i) => i.uid === a.uid);
        if (!item || item.sold || b.gold < item.price) return;
        if (!applyOffer(run, b, item.kind, item.refId, 0, this.engine.rng)) return;
        b.gold -= item.price;
        item.sold = true;
        if (m.shop && m.shop.length > 0 && m.shop.every((s) => s.sold)) {
          run.stats.clearedShop = true;
        }
        this.engine.playSfx('GetCookie');
        break;
      }
      case 'shop_reroll':
        if (run.phase !== 'shop' || m.done || b.gold < m.shopRerollCost || !canRerollShopStock(m.shop)) return;
        b.gold -= m.shopRerollCost;
        m.shopRerollCost = m.shopRerollCost === 0 ? SHOP_PRICES.rerollBase : m.shopRerollCost + SHOP_PRICES.rerollStep;
        m.shop = rerollShopStock(run, m.shop!, this.engine.rng, p);
        break;
      case 'shop_leave':
        if (run.phase !== 'shop') return;
        m.done = true;
        break;
      case 'depot': {
        if (run.phase !== 'depot' || m.done) return;
        if (a.choice !== 'leave') {
          if (!getDepotChoices(run, p).includes(a.choice)) return;
          if (!applyDepotChoice(run, p, a.choice, this.engine.rng)) return;
          this.engine.playSfx('UpRest');
        }
        m.done = true;
        break;
      }
      case 'event_choose': {
        const eventId = m.eventId ?? run.activeEventId;
        if (run.phase !== 'event' || m.outcome || !eventId) return;
        const choice = FIELD_EVENT_MAP[eventId]?.choices.find((c) => c.id === a.choiceId);
        if (!choice || getEventChoiceBlock(b, choice, run)) return;
        m.outcome = resolveFieldEventChoice(run, eventId, a.choiceId, this.engine.rng, p);
        break;
      }
      case 'event_continue':
        if (run.phase !== 'event' || !m.outcome) return;
        m.done = true;
        break;
      case 'summary_endless':
        // Endless Abyss: one more boss relic each, then Act 4+
        if (run.phase !== 'victory' || p !== 1) return;
        this.enterDraft(run, true, false);
        return this.commit();
      case 'summary_title':
        // Online: only host (P1) may leave the run; local: either seat shares the same screen
        if ((this.online && p !== 1) || run.phase === 'in_battle') return;
        run.pendingEffect = 'return_title';
        return this.commit();
    }

    this.tryAdvance(run);
    this.commit();
  }

  private startRun(run: RunState, protocol: number, customSeed?: number): void {
    const fresh = createFreshRunState(getMenu(run, 1).chassis ?? 'vanguard', protocol);
    fresh.playerCount = run.playerCount;
    if (run.playerCount === 2) {
      fresh.players['2'] = createPlayerBuildFromChassis(2, getMenu(run, 2).chassis ?? 'bastion', protocol);
      // Each Warden adds +1 base max HP (P1's is already part of createFreshRunState)
      if (fresh.players['2'].chassisId === 'warden') {
        fresh.flagMaxHp += WARDEN_BASE_HP_BONUS;
        fresh.flagHp += WARDEN_BASE_HP_BONUS;
      }
    }
    const effectiveSeed = customSeed !== undefined ? customSeed : run.customSeed ? run.seed : undefined;
    if (effectiveSeed !== undefined) {
      const normalized = (effectiveSeed >>> 0) || 1;
      this.engine.rng.setSeed(normalized);
      fresh.seed = normalized;
      fresh.customSeed = true;
    } else {
      fresh.seed = this.engine.rng.getSeed();
    }
    const prevAct1Boss = fresh.customSeed ? undefined : getLastAct1BossId();
    drawActLaws(fresh, this.engine.rng);
    fresh.sectorMap = generateSectorMap(1, protocol, this.engine.rng, prevAct1Boss ? [prevAct1Boss] : []);
    recordActBoss(fresh);
    if (!fresh.customSeed) rememberAct1BossId(fresh.sectorMap.nodes.find((n) => n.type === 'boss')?.bossId);
    // Wall-clock id is fine here: it is host-only state that the guest adopts via the snapshot
    fresh.runId = Date.now();
    this.setPhase(fresh, 'briefing');
    for (const pn of runPlayerNums(fresh)) {
      getMenu(fresh, pn).briefing = drawBriefingOptions(fresh, pn, this.engine.rng);
    }
    this.run = fresh;
  }

  /** Advance once every player finished the current phase */
  private tryAdvance(run: RunState): void {
    if (this.waitingOn().length > 0) return;
    switch (run.phase) {
      case 'briefing':
        return this.enterMap(run);
      case 'sector_map': {
        // Votes stay visible on the map; keep waiting until both players pick the same node
        const votes = runPlayerNums(run).map((pn) => getMenu(run, pn).vote);
        if (votes.some((v) => v !== votes[0])) return;
        const node = findSectorNode(run.sectorMap, votes[0]);
        if (node) this.enterNode(run, node);
        return;
      }
      case 'reward_draft':
        // Vault relic crates: one extra Rare-leaning draft each before returning to the map
        if ((run.bonusDrafts ?? 0) > 0) {
          run.bonusDrafts = (run.bonusDrafts ?? 0) - 1;
          return this.enterDraft(run, false, false, true);
        }
        return this.enterMap(run);
      case 'boss_reward':
        settleExpiredChains(run, this.engine.rng, run.act + 1);
        advanceToNextAct(run, this.engine.rng);
        return this.enterMap(run);
      case 'shop':
      case 'depot':
      case 'event':
        return this.completeNonCombatNode(run);
    }
  }

  /** Apply the change locally (effects + UI) and broadcast to the guest */
  private commit(): void {
    this.broadcast();
    this.afterStateChange();
  }

  /** Sync engine.stageNumber with the active DAG node so auto-save labels reflect the current floor */
  private syncStageNumber(run: RunState): void {
    const node = findSectorNode(run.sectorMap, run.currentNodeId);
    if (node) {
      this.engine.stageNumber = (run.act - 1) * 12 + node.floor + 1;
    } else if (run.sectorMap) {
      this.engine.stageNumber = (run.act - 1) * 12 + 1;
    }
  }

  /** Shared post-apply hook: runs on host and guest after the same state is in place */
  private afterStateChange(): void {
    const run = this.run;
    const effect = run.pendingEffect;
    if (effect) {
      run.pendingEffect = null;
      if (effect === 'start_battle') {
        this.syncStageNumber(run);
        this.engine.simulationHeld = false;
        this.engine.beginStage(true);
      } else if (effect === 'return_title') {
        const resumable =
          run.active &&
          run.phase !== 'chassis_pick' &&
          run.phase !== 'victory' &&
          run.phase !== 'defeat';
        if (resumable) {
          this.syncStageNumber(run);
          this.engine.requestAutoSave();
        }
        if (this.engine.net) {
          // Online: the host ends the match for both peers (guest follows via the lobby message)
          run.active = false;
          this.engine.net.leaveToLobby();
        } else {
          // Local: keep run.active when leaving mid-run so Continue on Title resumes cleanly;
          // non-resumable screens (chassis pick / victory / defeat) clear the active run completely
          if (!resumable) {
            run.active = false;
            this.engine.hasActiveRun = false;
          }
          this.engine.returnToTitle();
        }
      }
    } else {
      this.engine.simulationHeld = run.active && isHeldPhase(run.phase);
      if (
        run.active &&
        (run.phase === 'briefing' ||
          run.phase === 'sector_map' ||
          run.phase === 'shop' ||
          run.phase === 'depot' ||
          run.phase === 'event' ||
          run.phase === 'reward_draft' ||
          run.phase === 'boss_reward')
      ) {
        this.syncStageNumber(run);
        this.engine.requestAutoSave();
      }
    }
    this.onChange?.();
  }
}
