import type { LocalizedText } from '../../../../modHost';
import { hasRelic, runPlayerNums } from '../../state';
import type { EventCtx, EventOutcome, FieldEventDef, PlayerBuildState, RunState } from '../../types';
import { needGold, needHull } from './helpers';

/** Run flags (run.eventFlags) linking chain events to their pay-offs */
export const CHAIN_FLAGS = {
  scout: 'chain_scout_rescued',
  bounty: 'chain_bounty_posted',
  cache: 'chain_cache_buried',
  engineer: 'chain_engineer_hired',
  signal: 'chain_signal_powered',
  pow: 'chain_pow_freed',
  ledger: 'chain_ledger_bought',
  command: 'chain_command_cut',
} as const;

/** Chain flags are per player (`<flag>_p<n>`): in co-op only the player who invested collects */
export function chainKey(key: string, playerNum: 1 | 2): string {
  return `${key}_p${playerNum}`;
}

const playerFlag = (run: RunState, key: string, pn: 1 | 2) => run.eventFlags?.[chainKey(key, pn)] ?? 0;

/** Opener: nobody has started this chain yet */
export const unstarted = (key: string) => (run: RunState) =>
  runPlayerNums(run).every((pn) => playerFlag(run, key, pn) === 0);

/** Follow-up: the target player (or somebody in the run when omitted) has a pending pay-off */
export const pending = (key: string) => (run: RunState, playerNum?: 1 | 2) =>
  playerNum
    ? playerFlag(run, key, playerNum) > 0
    : runPlayerNums(run).some((pn) => playerFlag(run, key, pn) > 0);

/** Only the player(s) holding the pending pay-off may take it */
export const ownsPayoff = (key: string) => (b: PlayerBuildState, run: RunState): EventOutcome | null =>
  playerFlag(run, key, b.playerNum) > 0
    ? null
    : { en: 'Your partner set this up, not you.', zh: '这是队友的安排，与你无关。' };

export const chainValue = (c: EventCtx, key: string) => c.getFlag(chainKey(key, c.playerNum));

/** Opens a chain promise: stores its tier/value, resets its wait counter and remembers the Act */
export function openChain(c: EventCtx, key: string, value: number): void {
  const k = chainKey(key, c.playerNum);
  c.setFlag(k, value);
  c.run.chainWaits = { ...(c.run.chainWaits ?? {}), [k]: 0 };
  c.run.chainOpenedAct = { ...(c.run.chainOpenedAct ?? {}), [k]: c.run.act };
}

/** Consumes a chain promise (any follow-up choice), so it can never reopen this run */
export function settleChain(c: EventCtx, key: string): void {
  const k = chainKey(key, c.playerNum);
  c.setFlag(k, -1);
  if (c.run.chainWaits) delete c.run.chainWaits[k];
  if (c.run.chainOpenedAct) delete c.run.chainOpenedAct[k];
}

/** Promise Broker: Gold payouts from chain promises are worth 25% more */
export function chainGold(c: EventCtx, gold: number): number {
  return hasRelic(c.build, 'promise_broker') ? Math.round(gold * 1.25) : gold;
}

export interface ChainDef {
  id: string;
  flag: string;
  name: LocalizedText;
  openerId: string;
  followUpId: string;
  /** Weight ramp: baseWeight × 2^waits, capped at capWeight */
  baseWeight: number;
  capWeight: number;
  /** Fallback when the promise window expires before the follow-up is drawn */
  fallback: (ctx: EventCtx, value: number) => EventOutcome;
}

export interface PendingChain {
  def: ChainDef;
  key: string;
  value: number;
  waits: number;
  openedAct: number;
  playerNum: 1 | 2;
}

/** All live promises for one player (or every player when omitted) */
export function pendingChains(run: RunState, playerNum?: 1 | 2): PendingChain[] {
  const players = playerNum ? [playerNum] : runPlayerNums(run);
  const out: PendingChain[] = [];
  for (const pn of players) {
    for (const def of CHAIN_DEFS) {
      const key = chainKey(def.flag, pn);
      const value = run.eventFlags?.[key] ?? 0;
      if (value <= 0) continue;
      out.push({
        def,
        key,
        value,
        waits: run.chainWaits?.[key] ?? 0,
        openedAct: run.chainOpenedAct?.[key] ?? run.act,
        playerNum: pn,
      });
    }
  }
  return out;
}

export function getChainDefByFollowUp(eventId: string): ChainDef | undefined {
  return CHAIN_DEFS.find((c) => c.followUpId === eventId);
}

/** Two-part events: the opener sets a flag, a follow-up (only drawn once the flag is set) pays it off */
export const CHAIN_EVENTS: readonly FieldEventDef[] = [
  // ---------------------------------------------------------------- scout
  {
    id: 'stranded_scout',
    title: { en: 'Stranded Recon Scout', zh: '受困的侦察兵' },
    body: {
      en: 'A recon scout waves from a burning half-track. Taking her aboard will cost you — but scouts remember their friends.',
      zh: '一名侦察兵在燃烧的半履带车旁挥手求救。带上她要付出代价——但侦察兵从不忘记朋友。',
    },
    accentColor: '#86efac',
    weight: 16,
    available: unstarted(CHAIN_FLAGS.scout),
    choices: [
      {
        id: 'rescue_hull',
        label: { en: 'Drive through the fire', zh: '冲进火场救人' },
        hint: {
          en: 'Lose 2 Hull. She returns before this Act or the next ends; if not, 50G.',
          zh: '损失 2 点车体。她会在本战区或下一战区结束前回报；未兑现则保底 50G。',
        },
        requires: needHull(3),
        resolve: (c) => {
          c.loseHull(2);
          openChain(c, CHAIN_FLAGS.scout, 2);
          return {
            en: 'Scout rescued (-2 Hull). She promises to find you again before this Act or the next ends.',
            zh: '救出了侦察兵（-2 车体）。她承诺会在本战区或下一战区结束前再来找你。',
          };
        },
      },
      {
        id: 'rescue_gold',
        label: { en: 'Pay a medevac (70G)', zh: '呼叫医疗撤离 (70G)' },
        hint: {
          en: 'Pay 70G. She returns before this Act or the next ends; if not, she sends 45G.',
          zh: '支付 70G。她会在本战区或下一战区结束前回报；未兑现则寄来 45G。',
        },
        requires: needGold(70),
        resolve: (c) => {
          if (!c.pay(70)) return c.noGold(70);
          openChain(c, CHAIN_FLAGS.scout, 1);
          return {
            en: 'Medevac called (-70G). She promises to find you again before this Act or the next ends.',
            zh: '呼叫了医疗撤离（-70G）。她承诺会在本战区或下一战区结束前再来找你。',
          };
        },
      },
      {
        id: 'loot_halftrack',
        label: { en: 'Loot the half-track', zh: '搜刮半履带车' },
        hint: { en: 'Gain +30 Gold.', zh: '获得 +30 金币。' },
        resolve: (c) => {
          c.gainGold(30);
          return { en: 'Grabbed +30G and drove off.', zh: '拿走 +30G 扬长而去。' };
        },
      },
    ],
  },
  {
    id: 'scouts_return',
    title: { en: "Scout's Return", zh: '侦察兵归来' },
    body: {
      en: 'The scout you saved flags you down, grinning. She has mapped an enemy depot and brought a gift.',
      zh: '你救下的侦察兵笑着拦下了你。她摸清了一座敌军仓库，还带来了一份谢礼。',
    },
    accentColor: '#4ade80',
    noLeave: true,
    available: pending(CHAIN_FLAGS.scout),
    choices: [
      {
        id: 'scout_relic',
        label: { en: 'Take her prize', zh: '收下她的战利品' },
        hint: { en: 'Gain a random Common/Rare relic and +15G (+30G if you braved the fire).', zh: '获得 1 件随机普通/稀有遗物与 +15G（冲进火场则 +30G）。' },
        requires: ownsPayoff(CHAIN_FLAGS.scout),
        resolve: (c) => {
          const brave = chainValue(c, CHAIN_FLAGS.scout) >= 2;
          settleChain(c, CHAIN_FLAGS.scout);
          c.gainGold(chainGold(c, brave ? 30 : 15));
          return c.randomRelic(
            ['common', 'rare'],
            brave ? ' (+30G)' : ' (+15G)',
            brave ? '（+30G）' : '（+15G）'
          );
        },
      },
      {
        id: 'scout_intel',
        label: { en: 'Raid the depot she found', zh: '突袭她发现的仓库' },
        hint: { en: 'Gain +90 Gold and refill ammo.', zh: '获得 +90 金币并补满弹药。' },
        requires: ownsPayoff(CHAIN_FLAGS.scout),
        resolve: (c) => {
          settleChain(c, CHAIN_FLAGS.scout);
          c.gainGold(chainGold(c, 90));
          c.refillAmmo();
          return { en: 'Depot raided: +90G, ammo refilled.', zh: '突袭仓库：+90G，弹药补满。' };
        },
      },
      {
        id: 'scout_map',
        label: { en: 'Take only her map', zh: '只拿走她的地图' },
        hint: { en: 'Gain +50 Gold, no risk.', zh: '获得 +50 金币，无风险。' },
        requires: ownsPayoff(CHAIN_FLAGS.scout),
        resolve: (c) => {
          settleChain(c, CHAIN_FLAGS.scout);
          c.gainGold(chainGold(c, 50));
          return { en: 'Sold the map: +50G.', zh: '卖掉地图：+50G。' };
        },
      },
    ],
  },

  // ---------------------------------------------------------------- bounty
  {
    id: 'bounty_board',
    title: { en: 'Mercenary Bounty Board', zh: '雇佣兵悬赏板' },
    body: {
      en: 'A battered noticeboard lists warlords with prices on their heads. Post a bounty now and collect when the job is done.',
      zh: '一块破旧的告示板上列着被悬赏的军阀。现在下注悬赏，任务完成后再来领钱。',
    },
    accentColor: '#fbbf24',
    weight: 16,
    available: unstarted(CHAIN_FLAGS.bounty),
    choices: [
      {
        id: 'post_big',
        label: { en: 'Post a big bounty (80G)', zh: '发布高额悬赏 (80G)' },
        hint: {
          en: 'Pay 80G; collect 140G before this Act or the next ends, or 50G fallback.',
          zh: '支付 80G；在本战区或下一战区结束前可领取 140G，未兑现则保底 50G。',
        },
        requires: needGold(80),
        resolve: (c) => {
          if (!c.pay(80)) return c.noGold(80);
          openChain(c, CHAIN_FLAGS.bounty, 140);
          return {
            en: 'Bounty posted (-80G). Collect it before this Act or the next ends.',
            zh: '已发布悬赏（-80G）。请在本战区或下一战区结束前领取。',
          };
        },
      },
      {
        id: 'post_small',
        label: { en: 'Post a small bounty (30G)', zh: '发布小额悬赏 (30G)' },
        hint: {
          en: 'Pay 30G; collect 60G before this Act or the next ends, or 20G fallback.',
          zh: '支付 30G；在本战区或下一战区结束前可领取 60G，未兑现则保底 20G。',
        },
        requires: needGold(30),
        resolve: (c) => {
          if (!c.pay(30)) return c.noGold(30);
          openChain(c, CHAIN_FLAGS.bounty, 60);
          return {
            en: 'Bounty posted (-30G). Collect it before this Act or the next ends.',
            zh: '已发布悬赏（-30G）。请在本战区或下一战区结束前领取。',
          };
        },
      },
      {
        id: 'tear_down',
        label: { en: 'Tear down a wanted poster', zh: '撕下一张通缉令' },
        hint: { en: 'Gain +20 Gold.', zh: '获得 +20 金币。' },
        resolve: (c) => {
          c.gainGold(20);
          return { en: 'Claimed a stale reward: +20G.', zh: '领到一笔过期赏金：+20G。' };
        },
      },
    ],
  },
  {
    id: 'bounty_collected',
    title: { en: 'Bounty Collected', zh: '悬赏兑现' },
    body: {
      en: 'A mercenary courier finds you with a sealed case. The warlord you posted is no more — and the bounty pays out.',
      zh: '一名雇佣兵信使带着密封箱找到了你。你悬赏的军阀已经伏诛——赏金如约兑现。',
    },
    accentColor: '#fde047',
    noLeave: true,
    available: pending(CHAIN_FLAGS.bounty),
    choices: [
      {
        id: 'collect',
        label: { en: 'Collect the bounty', zh: '领取赏金' },
        hint: { en: 'Gain the posted payout (Gold).', zh: '领取悬赏回报（金币）。' },
        requires: ownsPayoff(CHAIN_FLAGS.bounty),
        resolve: (c) => {
          const pay = chainGold(c, chainValue(c, CHAIN_FLAGS.bounty));
          settleChain(c, CHAIN_FLAGS.bounty);
          c.gainGold(pay);
          return { en: `Bounty paid out: +${pay}G.`, zh: `赏金到账：+${pay}G。` };
        },
      },
      {
        id: 'reinvest',
        label: { en: 'Trade the payout for a relic', zh: '用赏金换一件遗物' },
        hint: { en: 'Forfeit the Gold, gain a random Rare relic.', zh: '放弃赏金，获得 1 件随机稀有遗物。' },
        requires: ownsPayoff(CHAIN_FLAGS.bounty),
        resolve: (c) => {
          settleChain(c, CHAIN_FLAGS.bounty);
          return c.randomRelic(['rare']);
        },
      },
      {
        id: 'early_cash',
        label: { en: 'Settle early for 60%', zh: '提前兑现 60%' },
        hint: { en: 'Gain 60% of the posted payout now.', zh: '立即领取悬赏回报的 60%。' },
        requires: ownsPayoff(CHAIN_FLAGS.bounty),
        resolve: (c) => {
          const pay = chainGold(c, Math.round(chainValue(c, CHAIN_FLAGS.bounty) * 0.6));
          settleChain(c, CHAIN_FLAGS.bounty);
          c.gainGold(pay);
          return { en: `Settled early: +${pay}G.`, zh: `提前结算：+${pay}G。` };
        },
      },
    ],
  },

  // ---------------------------------------------------------------- cache
  {
    id: 'buried_cache',
    title: { en: 'Burial Ground Cache', zh: '战场埋藏点' },
    body: {
      en: 'Soft earth near a crater would hide a supply cache well. Bury something now, dig it up deeper in the war.',
      zh: '弹坑旁的松软泥土很适合藏匿物资。现在埋下一些东西，等战争更深入时再挖出来。',
    },
    accentColor: '#a3a3a3',
    weight: 16,
    available: unstarted(CHAIN_FLAGS.cache),
    choices: [
      {
        id: 'bury_gold',
        label: { en: 'Bury 50 Gold', zh: '埋下 50 金币' },
        hint: {
          en: 'Pay 50G; dig up 90G + 1 Hull repair before this Act or the next ends, or 30G fallback.',
          zh: '支付 50G；在本战区或下一战区结束前可挖出 90G 并修复 1 车体，未兑现则保底 30G。',
        },
        requires: needGold(50),
        resolve: (c) => {
          if (!c.pay(50)) return c.noGold(50);
          openChain(c, CHAIN_FLAGS.cache, 1);
          return {
            en: 'Cache buried (-50G). Dig it up before this Act or the next ends.',
            zh: '物资已埋下（-50G）。请在本战区或下一战区结束前挖出。',
          };
        },
      },
      {
        id: 'dig_now',
        label: { en: 'Dig for old caches', zh: '挖掘旧埋藏点' },
        hint: { en: 'Lose 1 Hull, gain +45 Gold.', zh: '损失 1 点车体，获得 +45 金币。' },
        requires: needHull(2),
        resolve: (c) => {
          c.loseHull(1);
          c.gainGold(45);
          return { en: 'Dug up +45G (-1 Hull).', zh: '挖出 +45G（-1 车体）。' };
        },
      },
    ],
  },
  {
    id: 'cache_recovered',
    title: { en: 'Cache Recovered', zh: '取回埋藏物资' },
    body: {
      en: 'Your map marks lead back to the crater. The cache is intact — and someone left extra supplies beside it.',
      zh: '地图标记把你带回了那个弹坑。埋藏的物资完好无损——旁边还多了一份补给。',
    },
    accentColor: '#d4d4d4',
    noLeave: true,
    available: pending(CHAIN_FLAGS.cache),
    choices: [
      {
        id: 'dig_up',
        label: { en: 'Dig up the cache', zh: '挖出物资' },
        hint: { en: 'Gain +90 Gold and repair 1 Hull.', zh: '获得 +90 金币并修复 1 点车体。' },
        requires: ownsPayoff(CHAIN_FLAGS.cache),
        resolve: (c) => {
          settleChain(c, CHAIN_FLAGS.cache);
          c.gainGold(chainGold(c, 90));
          c.repair(1);
          return { en: 'Cache recovered: +90G, +1 Hull.', zh: '取回物资：+90G，修复 1 车体。' };
        },
      },
      {
        id: 'donate_cache',
        label: { en: 'Share the cache with locals', zh: '把物资分给当地人' },
        hint: { en: 'Gain +40 Gold and repair 1 Base HP.', zh: '获得 +40 金币并修复 1 点基地耐久。' },
        requires: ownsPayoff(CHAIN_FLAGS.cache),
        resolve: (c) => {
          settleChain(c, CHAIN_FLAGS.cache);
          c.gainGold(chainGold(c, 40));
          c.run.flagHp = Math.min(c.run.flagMaxHp, c.run.flagHp + 1);
          return { en: 'Shared the cache: +40G, +1 Base HP.', zh: '分掉物资：+40G，修复 1 基地耐久。' };
        },
      },
    ],
  },

  // ---------------------------------------------------------------- engineer
  {
    id: 'deserter_engineer',
    title: { en: 'Deserter Engineer', zh: '逃兵工程师' },
    body: {
      en: 'An enemy combat engineer wants out. Hire her and she will rebuild your weapons at the next safe stop.',
      zh: '一名敌军战斗工程师想要脱身。雇下她，她会在下一个安全地点为你改装武器。',
    },
    accentColor: '#60a5fa',
    weight: 16,
    available: unstarted(CHAIN_FLAGS.engineer),
    choices: [
      {
        id: 'hire',
        label: { en: 'Hire her (100G)', zh: '雇佣她 (100G)' },
        hint: {
          en: 'Pay 100G; before this Act or the next ends, upgrade your lower-level weapon twice. Fallback: once.',
          zh: '支付 100G；在本战区或下一战区结束前，等级较低的武器连升两次。未兑现则保底升一次。',
        },
        requires: needGold(100),
        resolve: (c) => {
          if (!c.pay(100)) return c.noGold(100);
          openChain(c, CHAIN_FLAGS.engineer, 1);
          return {
            en: 'Engineer hired (-100G). She will catch up before this Act or the next ends.',
            zh: '雇佣了工程师（-100G）。她会在本战区或下一战区结束前赶来。',
          };
        },
      },
      {
        id: 'turn_in',
        label: { en: 'Turn her in for the reward', zh: '把她交出去领赏' },
        hint: { en: 'Gain +50 Gold.', zh: '获得 +50 金币。' },
        resolve: (c) => {
          c.gainGold(50);
          return { en: 'Collected +50G.', zh: '领取了 +50G。' };
        },
      },
    ],
  },
  {
    id: 'engineer_workshop',
    title: { en: "Engineer's Workshop", zh: '工程师的作坊' },
    body: {
      en: 'The engineer you hired has set up shop in a ruined garage, tools laid out and ready.',
      zh: '你雇佣的工程师在一座废弃车库里开起了作坊，工具一字排开，随时待命。',
    },
    accentColor: '#3b82f6',
    noLeave: true,
    available: pending(CHAIN_FLAGS.engineer),
    choices: [
      {
        id: 'rebuild',
        label: { en: 'Rebuild your weapons', zh: '改装武器' },
        hint: { en: 'Your lower-level weapon gains +1 level, twice.', zh: '等级较低的武器 +1 级，共两次。' },
        requires: ownsPayoff(CHAIN_FLAGS.engineer),
        resolve: (c) => {
          settleChain(c, CHAIN_FLAGS.engineer);
          const a = c.upgradeOutcome(c.lowestUpgradeSlot());
          const b = c.upgradeOutcome(c.lowestUpgradeSlot());
          return { en: `${a.en} ${b.en}`, zh: `${a.zh}${b.zh}` };
        },
      },
      {
        id: 'armor_kit',
        label: { en: 'Fit extra armor', zh: '加装额外装甲' },
        hint: { en: 'Max Hull +1 and repair 1 Hull.', zh: '车体上限 +1 并修复 1 点车体。' },
        requires: ownsPayoff(CHAIN_FLAGS.engineer),
        resolve: (c) => {
          settleChain(c, CHAIN_FLAGS.engineer);
          c.gainMaxHull(1);
          c.repair(1);
          return { en: 'Armor fitted: Max Hull +1, +1 Hull.', zh: '装甲加装完成：车体上限 +1，修复 1 车体。' };
        },
      },
      {
        id: 'sell_contact',
        label: { en: 'Sell her contacts', zh: '把她的联系方式卖给军需官' },
        hint: { en: 'Gain +70 Gold.', zh: '获得 +70 金币。' },
        requires: ownsPayoff(CHAIN_FLAGS.engineer),
        resolve: (c) => {
          settleChain(c, CHAIN_FLAGS.engineer);
          c.gainGold(chainGold(c, 70));
          return { en: 'Sold her contacts: +70G.', zh: '卖掉联系方式：+70G。' };
        },
      },
    ],
  },

  // ---------------------------------------------------------------- signal
  {
    id: 'signal_relay',
    title: { en: 'Signal Relay', zh: '中继站' },
    body: {
      en: 'A knocked-out relay tower still has one message queued. Powering it costs fuel — and the reply may take a while.',
      zh: '一座被打哑的中继塔里还压着一条未发送的坐标。给它供电需要燃料，回信也未必马上到。',
    },
    accentColor: '#38bdf8',
    weight: 16,
    acts: [1, 2],
    available: unstarted(CHAIN_FLAGS.signal),
    choices: [
      {
        id: 'power_relay',
        label: { en: 'Power the relay (50G)', zh: '给中继塔供电 (50G)' },
        hint: {
          en: 'Pay 50G; the convoy pays 100G + ammo before this Act or the next ends. Fallback: 30G + ammo.',
          zh: '支付 50G；车队会在本战区或下一战区结束前支付 100G 并补弹。未兑现则保底 30G + 补弹。',
        },
        requires: needGold(50),
        resolve: (c) => {
          if (!c.pay(50)) return c.noGold(50);
          openChain(c, CHAIN_FLAGS.signal, 2);
          return {
            en: 'Relay powered (-50G). The coordinates are decrypting; the convoy will find you before this Act or the next ends.',
            zh: '中继塔已供电（-50G）。坐标正在解密，车队会在本战区或下一战区结束前找到你。',
          };
        },
      },
      {
        id: 'hand_crank',
        label: { en: 'Crank the dynamo by hand', zh: '手摇发电机' },
        hint: {
          en: 'Lose 1 Hull; the convoy pays 80G + ammo before this Act or the next ends. Fallback: 20G.',
          zh: '损失 1 点车体；车队会在本战区或下一战区结束前支付 80G 并补弹。未兑现则保底 20G。',
        },
        requires: needHull(2),
        resolve: (c) => {
          c.loseHull(1);
          openChain(c, CHAIN_FLAGS.signal, 1);
          return {
            en: 'Cranked the dynamo (-1 Hull). The coordinates are decrypting; the convoy will find you before this Act or the next ends.',
            zh: '手摇了发电机（-1 车体）。坐标正在解密，车队会在本战区或下一战区结束前找到你。',
          };
        },
      },
      {
        id: 'strip_wiring',
        label: { en: 'Strip the copper wiring', zh: '拆走铜线' },
        hint: { en: 'Gain +35 Gold.', zh: '获得 +35 金币。' },
        resolve: (c) => {
          c.gainGold(35);
          return { en: 'Stripped the wiring: +35G.', zh: '拆走铜线：+35G。' };
        },
      },
    ],
  },
  {
    id: 'relay_convoy',
    title: { en: 'Relay Convoy', zh: '车队坐标' },
    body: {
      en: 'The coordinates lead to a convoy frozen in a ravine. The relay tower’s reply has finally arrived.',
      zh: '坐标指向峡谷里一支被冻住的车队。中继塔的回信终于到了。',
    },
    accentColor: '#0ea5e9',
    noLeave: true,
    available: pending(CHAIN_FLAGS.signal),
    choices: [
      {
        id: 'take_supplies',
        label: { en: 'Take the supply trucks', zh: '接收补给车队' },
        hint: { en: 'Gain +100G and refill ammo (+20G more if you paid for the relay).', zh: '获得 +100G 并补满弹药（供电档再 +20G）。' },
        requires: ownsPayoff(CHAIN_FLAGS.signal),
        resolve: (c) => {
          const paid = chainValue(c, CHAIN_FLAGS.signal) >= 2;
          settleChain(c, CHAIN_FLAGS.signal);
          c.gainGold(chainGold(c, paid ? 120 : 100));
          c.refillAmmo();
          return {
            en: `Convoy supplies: +${paid ? 120 : 100}G, ammo refilled.`,
            zh: `接收车队补给：+${paid ? 120 : 100}G，弹药补满。`,
          };
        },
      },
      {
        id: 'take_prototype',
        label: { en: 'Take the prototype crate', zh: '拿走原型货箱' },
        hint: { en: 'Gain a random Rare relic (+1 Hull repair if you paid for the relay).', zh: '获得 1 件随机稀有遗物（供电档再修复 1 车体）。' },
        requires: ownsPayoff(CHAIN_FLAGS.signal),
        resolve: (c) => {
          const paid = chainValue(c, CHAIN_FLAGS.signal) >= 2;
          settleChain(c, CHAIN_FLAGS.signal);
          if (paid) c.repair(1);
          return c.randomRelic(['rare'], paid ? ' (+1 Hull)' : '', paid ? '（修复 1 车体）' : '');
        },
      },
      {
        id: 'radio_command',
        label: { en: 'Radio their command post', zh: '呼叫他们的指挥部' },
        hint: { en: 'Gain +70 Gold and repair 1 Base HP.', zh: '获得 +70 金币并修复 1 点基地耐久。' },
        requires: ownsPayoff(CHAIN_FLAGS.signal),
        resolve: (c) => {
          settleChain(c, CHAIN_FLAGS.signal);
          c.gainGold(chainGold(c, 70));
          c.run.flagHp = Math.min(c.run.flagMaxHp, c.run.flagHp + 1);
          return { en: 'Command post paid up: +70G, +1 Base HP.', zh: '指挥部付了钱：+70G，修复 1 基地耐久。' };
        },
      },
    ],
  },

  // ---------------------------------------------------------------- pow
  {
    id: 'pow_camp',
    title: { en: 'POW Camp', zh: '战俘营' },
    body: {
      en: 'A work camp holds captured crews and enemy deserters behind wire. The guards are few, but the minefield is not.',
      zh: '铁丝网后关着被俘车组和逃兵。守卫不多，雷区不少。',
    },
    accentColor: '#a78bfa',
    weight: 16,
    acts: [2, 3],
    available: unstarted(CHAIN_FLAGS.pow),
    choices: [
      {
        id: 'breach_camp',
        label: { en: 'Breach the camp', zh: '强攻战俘营' },
        hint: {
          en: 'Lose 2 Hull; the freed crew gives Max Hull +1 and repairs 2 before this Act or the next ends. Fallback: 50G.',
          zh: '损失 2 点车体；获释车组会在本战区或下一战区结束前给予车体上限 +1 并修复 2 车体。未兑现则保底 50G。',
        },
        requires: needHull(3),
        resolve: (c) => {
          c.loseHull(2);
          openChain(c, CHAIN_FLAGS.pow, 2);
          return {
            en: 'Camp breached (-2 Hull). The freed crews will reach your lines before this Act or the next ends.',
            zh: '战俘营已被突破（-2 车体）。获释车组会在本战区或下一战区结束前抵达你的防线。',
          };
        },
      },
      {
        id: 'bribe_guards',
        label: { en: 'Bribe the guards (60G)', zh: '贿赂守卫 (60G)' },
        hint: {
          en: 'Pay 60G; the freed crew pays back 85G + 1 Base HP before this Act or the next ends. Fallback: 40G.',
          zh: '支付 60G；获释车组会在本战区或下一战区结束前回报 85G 并修复 1 基地。未兑现则保底 40G。',
        },
        requires: needGold(60),
        resolve: (c) => {
          if (!c.pay(60)) return c.noGold(60);
          openChain(c, CHAIN_FLAGS.pow, 1);
          return {
            en: 'Guards bribed (-60G). The freed crews will reach your lines before this Act or the next ends.',
            zh: '守卫已被收买（-60G）。获释车组会在本战区或下一战区结束前抵达你的防线。',
          };
        },
      },
      {
        id: 'sell_info',
        label: { en: 'Sell the camp layout', zh: '把营地布防图卖掉' },
        hint: { en: 'Gain +50 Gold.', zh: '获得 +50 金币。' },
        resolve: (c) => {
          c.gainGold(50);
          return { en: 'Sold the layout: +50G.', zh: '卖掉布防图：+50G。' };
        },
      },
    ],
  },
  {
    id: 'freed_crew',
    title: { en: 'Freed Crew', zh: '获释车组' },
    body: {
      en: 'The prisoners you freed reach your lines, driving their own battered vehicles and hauling a toolbox.',
      zh: '你放出来的人摸回了你的防线，开着自己的破车，还拖着一箱工具。',
    },
    accentColor: '#8b5cf6',
    noLeave: true,
    available: pending(CHAIN_FLAGS.pow),
    choices: [
      {
        id: 'welcome_crew',
        label: { en: 'Welcome them into the column', zh: '把他们编入车队' },
        hint: { en: 'Max Hull +1 and repair 2 Hull.', zh: '车体上限 +1 并修复 2 点车体。' },
        requires: ownsPayoff(CHAIN_FLAGS.pow),
        resolve: (c) => {
          settleChain(c, CHAIN_FLAGS.pow);
          c.gainMaxHull(1);
          c.repair(2);
          return { en: 'Crew joined: Max Hull +1, +2 Hull.', zh: '车组加入：车体上限 +1，修复 2 车体。' };
        },
      },
      {
        id: 'take_their_kit',
        label: { en: 'Take their kit', zh: '收下他们的工具箱' },
        hint: { en: 'Gain a random Rare relic (+1 Hull repair if you breached the camp).', zh: '获得 1 件随机稀有遗物（强攻档再修复 1 车体）。' },
        requires: ownsPayoff(CHAIN_FLAGS.pow),
        resolve: (c) => {
          const breached = chainValue(c, CHAIN_FLAGS.pow) >= 2;
          settleChain(c, CHAIN_FLAGS.pow);
          if (breached) c.repair(1);
          return c.randomRelic(['rare'], breached ? ' (+1 Hull)' : '', breached ? '（修复 1 车体）' : '');
        },
      },
      {
        id: 'send_them_home',
        label: { en: 'Send them home with supplies', zh: '给他们补给后送回家' },
        hint: { en: 'Gain +85 Gold and repair 1 Base HP.', zh: '获得 +85 金币并修复 1 点基地耐久。' },
        requires: ownsPayoff(CHAIN_FLAGS.pow),
        resolve: (c) => {
          settleChain(c, CHAIN_FLAGS.pow);
          c.gainGold(chainGold(c, 85));
          c.run.flagHp = Math.min(c.run.flagMaxHp, c.run.flagHp + 1);
          return { en: 'Sent them home: +85G, +1 Base HP.', zh: '送他们回家：+85G，修复 1 基地耐久。' };
        },
      },
    ],
  },

  // ---------------------------------------------------------------- ledger
  {
    id: 'coded_ledger',
    title: { en: 'Coded Ledger', zh: '密码账本' },
    body: {
      en: "A dead courier's ledger lists every bribe in the sector. Some names are worth money; one is worth a curse.",
      zh: '一名死去的信使留下账本，记着整个战区的贿赂名单。有些名字值钱，有一个名字值一条诅咒。',
    },
    accentColor: '#eab308',
    weight: 14,
    available: unstarted(CHAIN_FLAGS.ledger),
    choices: [
      {
        id: 'buy_ledger',
        label: { en: 'Buy the ledger (60G)', zh: '买下账本 (60G)' },
        hint: {
          en: 'Pay 60G; the names pay 120G before this Act or the next ends. Fallback: 35G.',
          zh: '支付 60G；名单会在本战区或下一战区结束前带来 120G。未兑现则保底 35G。',
        },
        requires: needGold(60),
        resolve: (c) => {
          if (!c.pay(60)) return c.noGold(60);
          openChain(c, CHAIN_FLAGS.ledger, 2);
          return {
            en: 'Ledger bought (-60G). The names will pay before this Act or the next ends.',
            zh: '账本已买下（-60G）。名单会在本战区或下一战区结束前付钱。',
          };
        },
      },
      {
        id: 'copy_ledger',
        label: { en: 'Copy the names by hand', zh: '手抄名单' },
        hint: {
          en: 'Lose 1 Hull; the names pay 100G before this Act or the next ends. Fallback: 35G.',
          zh: '损失 1 点车体；名单会在本战区或下一战区结束前带来 100G。未兑现则保底 35G。',
        },
        requires: needHull(2),
        resolve: (c) => {
          c.loseHull(1);
          openChain(c, CHAIN_FLAGS.ledger, 1);
          return {
            en: 'Names copied (-1 Hull). They will pay before this Act or the next ends.',
            zh: '名单已手抄（-1 车体）。他们会在本战区或下一战区结束前付钱。',
          };
        },
      },
      {
        id: 'take_cursed_ledger',
        label: { en: 'Read the cursed names', zh: '读那个被诅咒的名字' },
        hint: { en: 'Gain the Cursed Ledger relic and +50 Gold.', zh: '获得【贪财账本】诅咒遗物与 +50 金币。' },
        resolve: (c) => {
          c.gainGold(50);
          return c.relicOutcome('cursed_magpie_ledger', ' (+50G)', '（+50G）');
        },
      },
    ],
  },
  {
    id: 'ledger_debt',
    title: { en: 'Ledger Debt', zh: '账本上的名字' },
    body: {
      en: 'A quartermaster named in the ledger finds you, eager to make his name disappear.',
      zh: '账本上的军需官找上门来，急着让自己的名字消失。',
    },
    accentColor: '#facc15',
    noLeave: true,
    available: pending(CHAIN_FLAGS.ledger),
    choices: [
      {
        id: 'collect_debt',
        label: { en: 'Collect the debt', zh: '收债' },
        hint: { en: 'Gain +120G (+135G if you bought the ledger).', zh: '获得 +120G（买下账本则 +135G）。' },
        requires: ownsPayoff(CHAIN_FLAGS.ledger),
        resolve: (c) => {
          const paid = chainValue(c, CHAIN_FLAGS.ledger) >= 2;
          settleChain(c, CHAIN_FLAGS.ledger);
          const gold = chainGold(c, paid ? 135 : 120);
          c.gainGold(gold);
          return { en: `Debt collected: +${gold}G.`, zh: `收债成功：+${gold}G。` };
        },
      },
      {
        id: 'demand_supplies',
        label: { en: 'Demand his quartermaster seal', zh: '索要他的军需官印章' },
        hint: { en: 'Gain Quartermaster Seal and +20 Gold.', zh: '获得「军需官印章」与 +20 金币。' },
        requires: ownsPayoff(CHAIN_FLAGS.ledger),
        resolve: (c) => {
          settleChain(c, CHAIN_FLAGS.ledger);
          c.gainGold(chainGold(c, 20));
          return c.relicOutcome('quartermaster_seal', ' (+20G)', '（+20G）');
        },
      },
      {
        id: 'blackmail',
        label: { en: 'Blackmail him quietly', zh: '悄悄敲诈他' },
        hint: { en: 'Gain +75 Gold and repair 1 Base HP.', zh: '获得 +75 金币并修复 1 点基地耐久。' },
        requires: ownsPayoff(CHAIN_FLAGS.ledger),
        resolve: (c) => {
          settleChain(c, CHAIN_FLAGS.ledger);
          c.gainGold(chainGold(c, 75));
          c.run.flagHp = Math.min(c.run.flagMaxHp, c.run.flagHp + 1);
          return { en: 'Blackmail paid: +75G, +1 Base HP.', zh: '敲诈得手：+75G，修复 1 基地耐久。' };
        },
      },
    ],
  },

  // ---------------------------------------------------------------- command
  {
    id: 'wrecked_command',
    title: { en: 'Wrecked Command Tank', zh: '指挥车残骸' },
    body: {
      en: 'An enemy command tank burns at the crossroads, its fire-control core intact. The core is still transmitting.',
      zh: '敌军指挥车在十字路口燃烧，火控核心还完整，而且仍在发报。',
    },
    accentColor: '#f87171',
    weight: 14,
    acts: [2, 3],
    available: unstarted(CHAIN_FLAGS.command),
    choices: [
      {
        id: 'cut_core',
        label: { en: 'Cut out the fire-control core', zh: '切下火控核心' },
        hint: {
          en: 'Lose 3 Hull; the core decrypts a strike order before this Act or the next ends. Fallback: 50G.',
          zh: '损失 3 点车体；核心会在本战区或下一战区结束前解出打击令。未兑现则保底 50G。',
        },
        requires: needHull(4),
        resolve: (c) => {
          c.loseHull(3);
          openChain(c, CHAIN_FLAGS.command, 2);
          return {
            en: 'Core cut out (-3 Hull). The strike order will decrypt before this Act or the next ends.',
            zh: '火控核心已切下（-3 车体）。打击令会在本战区或下一战区结束前解出。',
          };
        },
      },
      {
        id: 'buy_map',
        label: { en: 'Buy the fire-control map (70G)', zh: '买下火控地图 (70G)' },
        hint: {
          en: 'Pay 70G; the strike order pays 150G before this Act or the next ends. Fallback: 50G.',
          zh: '支付 70G；打击令会在本战区或下一战区结束前带来 150G。未兑现则保底 50G。',
        },
        requires: needGold(70),
        resolve: (c) => {
          if (!c.pay(70)) return c.noGold(70);
          openChain(c, CHAIN_FLAGS.command, 1);
          return {
            en: 'Map bought (-70G). The strike order will decrypt before this Act or the next ends.',
            zh: '地图已买下（-70G）。打击令会在本战区或下一战区结束前解出。',
          };
        },
      },
      {
        id: 'strip_shell',
        label: { en: 'Strip the command hull', zh: '拆走指挥车装甲' },
        hint: { en: 'Gain +45 Gold.', zh: '获得 +45 金币。' },
        resolve: (c) => {
          c.gainGold(45);
          return { en: 'Stripped the hull: +45G.', zh: '拆走装甲：+45G。' };
        },
      },
    ],
  },
  {
    id: 'strike_order',
    title: { en: 'Strike Order', zh: '打击令' },
    body: {
      en: 'The core decrypts an air-strike order. You can sell it to the highest bidder — or use it yourself.',
      zh: '核心解出了一份空袭坐标。你可以把它卖给出价最高的人，也可以自己用。',
    },
    accentColor: '#ef4444',
    noLeave: true,
    available: pending(CHAIN_FLAGS.command),
    choices: [
      {
        id: 'sell_intel',
        label: { en: 'Sell the strike order', zh: '卖掉打击令' },
        hint: { en: 'Gain +150 Gold.', zh: '获得 +150 金币。' },
        requires: ownsPayoff(CHAIN_FLAGS.command),
        resolve: (c) => {
          settleChain(c, CHAIN_FLAGS.command);
          const gold = chainGold(c, 150);
          c.gainGold(gold);
          return { en: `Strike order sold: +${gold}G.`, zh: `卖掉打击令：+${gold}G。` };
        },
      },
      {
        id: 'keep_core',
        label: { en: 'Keep the command core', zh: '留下指挥核心' },
        hint: { en: 'Gain Command Core (Boss relic; +1 Hull repair if you cut it out yourself).', zh: '获得「指挥核心」首领遗物（亲自动手则修复 1 车体）。' },
        requires: ownsPayoff(CHAIN_FLAGS.command),
        resolve: (c) => {
          const cut = chainValue(c, CHAIN_FLAGS.command) >= 2;
          settleChain(c, CHAIN_FLAGS.command);
          if (cut) c.repair(1);
          return c.relicOutcome('command_core', cut ? ' (+1 Hull)' : '', cut ? '（修复 1 车体）' : '');
        },
      },
      {
        id: 'redirect_strike',
        label: { en: 'Redirect the strike to your relay', zh: '把空袭转接到中继站' },
        hint: { en: 'Lose 1 Hull; gain Relay Beacon and +40 Gold.', zh: '损失 1 车体；获得「中继信标」与 +40 金币。' },
        requires: ownsPayoff(CHAIN_FLAGS.command),
        resolve: (c) => {
          settleChain(c, CHAIN_FLAGS.command);
          c.loseHull(1);
          c.gainGold(chainGold(c, 40));
          return c.relicOutcome('relay_beacon', ' (+40G)', '（+40G）');
        },
      },
    ],
  },
];

/** Chain metadata used by the draw ramp and the act-window fallback */
export const CHAIN_DEFS: readonly ChainDef[] = [
  {
    id: 'scout',
    flag: CHAIN_FLAGS.scout,
    name: { en: 'Recon Scout', zh: '侦察兵' },
    openerId: 'stranded_scout',
    followUpId: 'scouts_return',
    baseWeight: 450,
    capWeight: 1800,
    fallback: (c, value) => {
      const gold = chainGold(c, value >= 2 ? 50 : 45);
      c.gainGold(gold);
      return value >= 2
        ? { en: `The scout's backup plan: +${gold}G.`, zh: `侦察兵的备用计划：+${gold}G。` }
        : { en: `The scout sends a care package: +${gold}G.`, zh: `侦察兵寄来一个补给包：+${gold}G。` };
    },
  },
  {
    id: 'bounty',
    flag: CHAIN_FLAGS.bounty,
    name: { en: 'Bounty', zh: '悬赏' },
    openerId: 'bounty_board',
    followUpId: 'bounty_collected',
    baseWeight: 450,
    capWeight: 1800,
    fallback: (c, value) => {
      const gold = chainGold(c, Math.max(10, Math.round((value * 0.35) / 5) * 5));
      c.gainGold(gold);
      return { en: `The bounty settles quietly: +${gold}G.`, zh: `悬赏悄悄结算：+${gold}G。` };
    },
  },
  {
    id: 'cache',
    flag: CHAIN_FLAGS.cache,
    name: { en: 'Buried Cache', zh: '埋藏物资' },
    openerId: 'buried_cache',
    followUpId: 'cache_recovered',
    baseWeight: 450,
    capWeight: 1800,
    fallback: (c) => {
      const gold = chainGold(c, 30);
      c.gainGold(gold);
      return { en: `A digger finds part of the cache: +${gold}G.`, zh: `有人挖到部分物资：+${gold}G。` };
    },
  },
  {
    id: 'engineer',
    flag: CHAIN_FLAGS.engineer,
    name: { en: 'Engineer', zh: '工程师' },
    openerId: 'deserter_engineer',
    followUpId: 'engineer_workshop',
    baseWeight: 450,
    capWeight: 1800,
    fallback: (c) => {
      const out = c.upgradeOutcome(c.lowestUpgradeSlot());
      return { en: `The engineer leaves a going-away gift. ${out.en}`, zh: `工程师留下临别礼物。${out.zh}` };
    },
  },
  {
    id: 'signal',
    flag: CHAIN_FLAGS.signal,
    name: { en: 'Signal Relay', zh: '中继站' },
    openerId: 'signal_relay',
    followUpId: 'relay_convoy',
    baseWeight: 450,
    capWeight: 1800,
    fallback: (c, value) => {
      const gold = chainGold(c, value >= 2 ? 30 : 20);
      c.gainGold(gold);
      if (value >= 2) c.refillAmmo();
      return value >= 2
        ? { en: `The convoy sends fuel and ammo: +${gold}G, ammo refilled.`, zh: `车队送来燃料和弹药：+${gold}G，弹药补满。` }
        : { en: `The convoy sends a care package: +${gold}G.`, zh: `车队送来一个补给包：+${gold}G。` };
    },
  },
  {
    id: 'pow',
    flag: CHAIN_FLAGS.pow,
    name: { en: 'POW Camp', zh: '战俘营' },
    openerId: 'pow_camp',
    followUpId: 'freed_crew',
    baseWeight: 450,
    capWeight: 1800,
    fallback: (c, value) => {
      const gold = chainGold(c, value >= 2 ? 50 : 40);
      c.gainGold(gold);
      return { en: `The freed crews send supplies: +${gold}G.`, zh: `获释车组送来补给：+${gold}G。` };
    },
  },
  {
    id: 'ledger',
    flag: CHAIN_FLAGS.ledger,
    name: { en: 'Coded Ledger', zh: '密码账本' },
    openerId: 'coded_ledger',
    followUpId: 'ledger_debt',
    baseWeight: 450,
    capWeight: 1800,
    fallback: (c) => {
      const gold = chainGold(c, 35);
      c.gainGold(gold);
      return { en: `A name on the ledger pays hush money: +${gold}G.`, zh: `账本上的一个名字付了封口费：+${gold}G。` };
    },
  },
  {
    id: 'command',
    flag: CHAIN_FLAGS.command,
    name: { en: 'Command Wreck', zh: '指挥车残骸' },
    openerId: 'wrecked_command',
    followUpId: 'strike_order',
    baseWeight: 450,
    capWeight: 1800,
    fallback: (c) => {
      const gold = chainGold(c, 50);
      c.gainGold(gold);
      return { en: `The core sells for parts: +${gold}G.`, zh: `核心被拆件卖掉：+${gold}G。` };
    },
  },
];
