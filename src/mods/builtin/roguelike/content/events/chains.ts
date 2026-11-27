import { runPlayerNums } from '../../state';
import type { EventCtx, EventOutcome, FieldEventDef, PlayerBuildState, RunState } from '../../types';
import { needGold, needHull } from './helpers';

/** Run flags (run.eventFlags) linking chain events to their pay-offs */
export const CHAIN_FLAGS = {
  scout: 'chain_scout_rescued',
  bounty: 'chain_bounty_posted',
  cache: 'chain_cache_buried',
  engineer: 'chain_engineer_hired',
} as const;

/** Chain flags are per player (`<flag>_p<n>`): in co-op only the player who invested collects */
export function chainKey(key: string, playerNum: 1 | 2): string {
  return `${key}_p${playerNum}`;
}

const playerFlag = (run: RunState, key: string, pn: 1 | 2) => run.eventFlags?.[chainKey(key, pn)] ?? 0;
/** Opener: nobody has started this chain yet */
const unstarted = (key: string) => (run: RunState) => runPlayerNums(run).every((pn) => playerFlag(run, key, pn) === 0);
/** Follow-up: the target player (or somebody in the run when omitted) has a pending pay-off */
const pending = (key: string) => (run: RunState, playerNum?: 1 | 2) =>
  playerNum ? playerFlag(run, key, playerNum) > 0 : runPlayerNums(run).some((pn) => playerFlag(run, key, pn) > 0);
/** Only the player(s) holding the pending pay-off may take it */
const ownsPayoff = (key: string) => (b: PlayerBuildState, run: RunState): EventOutcome | null =>
  playerFlag(run, key, b.playerNum) > 0 ? null : { en: 'Your partner set this up, not you.', zh: '这是队友的安排，与你无关。' };
const get = (c: EventCtx, key: string) => c.getFlag(chainKey(key, c.playerNum));
const set = (c: EventCtx, key: string, v: number) => c.setFlag(chainKey(key, c.playerNum), v);

/** Two-part events: the opener sets a flag, a follow-up (only drawn once the flag is set) pays it off */
export const CHAIN_EVENTS: readonly FieldEventDef[] = [
  {
    id: 'stranded_scout',
    title: { en: 'Stranded Recon Scout', zh: '受困的侦察兵' },
    body: {
      en: 'A recon scout waves from a burning half-track. Taking her aboard will cost you — but scouts remember their friends.',
      zh: '一名侦察兵在燃烧的半履带车旁挥手求救。带上她要付出代价——但侦察兵从不忘记朋友。',
    },
    accentColor: '#86efac',
    available: unstarted(CHAIN_FLAGS.scout),
    choices: [
      {
        id: 'rescue_hull',
        label: { en: 'Drive through the fire', zh: '冲进火场救人' },
        hint: { en: 'Lose 2 Hull. She will return the favor later.', zh: '损失 2 点车体。她日后会报答你。' },
        requires: needHull(3),
        resolve: (c) => {
          c.loseHull(2);
          set(c, CHAIN_FLAGS.scout, 2);
          return { en: 'Scout rescued (-2 Hull). She promises to find you again.', zh: '救出了侦察兵（-2 车体）。她承诺会再来找你。' };
        },
      },
      {
        id: 'rescue_gold',
        label: { en: 'Pay a medevac (40G)', zh: '呼叫医疗撤离 (40G)' },
        hint: { en: 'Pay 40G. She will return the favor later.', zh: '支付 40G。她日后会报答你。' },
        requires: needGold(40),
        resolve: (c) => {
          if (!c.pay(40)) return c.noGold(40);
          set(c, CHAIN_FLAGS.scout, 1);
          return { en: 'Medevac called (-40G). She promises to find you again.', zh: '呼叫了医疗撤离（-40G）。她承诺会再来找你。' };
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
    available: pending(CHAIN_FLAGS.scout),
    choices: [
      {
        id: 'scout_relic',
        label: { en: 'Take her prize', zh: '收下她的战利品' },
        hint: { en: 'Gain a random Rare relic (also repair 2 Hull if you braved the fire).', zh: '获得 1 件随机稀有遗物（若当初冲进火场，再修复 2 点车体）。' },
        requires: ownsPayoff(CHAIN_FLAGS.scout),
        resolve: (c) => {
          const brave = get(c, CHAIN_FLAGS.scout) >= 2;
          set(c, CHAIN_FLAGS.scout, -1);
          if (brave) c.repair(2);
          return c.randomRelic(['rare'], brave ? ' (+2 Hull)' : '', brave ? '（修复 2 车体）' : '');
        },
      },
      {
        id: 'scout_intel',
        label: { en: 'Raid the depot she found', zh: '突袭她发现的仓库' },
        hint: { en: 'Gain +90 Gold and refill ammo.', zh: '获得 +90 金币并补满弹药。' },
        requires: ownsPayoff(CHAIN_FLAGS.scout),
        resolve: (c) => {
          set(c, CHAIN_FLAGS.scout, -1);
          c.gainGold(90);
          c.refillAmmo();
          return { en: 'Depot raided: +90G, ammo refilled.', zh: '突袭仓库：+90G，弹药补满。' };
        },
      },
    ],
  },
  {
    id: 'bounty_board',
    title: { en: 'Mercenary Bounty Board', zh: '雇佣兵悬赏板' },
    body: {
      en: 'A battered noticeboard lists warlords with prices on their heads. Post a bounty now and collect when the job is done.',
      zh: '一块破旧的告示板上列着被悬赏的军阀。现在下注悬赏，任务完成后再来领钱。',
    },
    accentColor: '#fbbf24',
    available: unstarted(CHAIN_FLAGS.bounty),
    choices: [
      {
        id: 'post_big',
        label: { en: 'Post a big bounty (80G)', zh: '发布高额悬赏 (80G)' },
        hint: { en: 'Pay 80G now; collect 200G at a later event.', zh: '现在支付 80G，之后的奇遇中可领取 200G。' },
        requires: needGold(80),
        resolve: (c) => {
          if (!c.pay(80)) return c.noGold(80);
          set(c, CHAIN_FLAGS.bounty, 200);
          return { en: 'Bounty posted (-80G). Collect it later.', zh: '已发布悬赏（-80G），稍后领取。' };
        },
      },
      {
        id: 'post_small',
        label: { en: 'Post a small bounty (30G)', zh: '发布小额悬赏 (30G)' },
        hint: { en: 'Pay 30G now; collect 80G at a later event.', zh: '现在支付 30G，之后的奇遇中可领取 80G。' },
        requires: needGold(30),
        resolve: (c) => {
          if (!c.pay(30)) return c.noGold(30);
          set(c, CHAIN_FLAGS.bounty, 80);
          return { en: 'Bounty posted (-30G). Collect it later.', zh: '已发布悬赏（-30G），稍后领取。' };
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
    available: pending(CHAIN_FLAGS.bounty),
    choices: [
      {
        id: 'collect',
        label: { en: 'Collect the bounty', zh: '领取赏金' },
        hint: { en: 'Gain the posted payout (Gold).', zh: '领取悬赏回报（金币）。' },
        requires: ownsPayoff(CHAIN_FLAGS.bounty),
        resolve: (c) => {
          const pay = get(c, CHAIN_FLAGS.bounty);
          set(c, CHAIN_FLAGS.bounty, -1);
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
          set(c, CHAIN_FLAGS.bounty, -1);
          return c.randomRelic(['rare']);
        },
      },
    ],
  },
  {
    id: 'buried_cache',
    title: { en: 'Burial Ground Cache', zh: '战场埋藏点' },
    body: {
      en: 'Soft earth near a crater would hide a supply cache well. Bury something now, dig it up deeper in the war.',
      zh: '弹坑旁的松软泥土很适合藏匿物资。现在埋下一些东西，等战争更深入时再挖出来。',
    },
    accentColor: '#a3a3a3',
    available: unstarted(CHAIN_FLAGS.cache),
    choices: [
      {
        id: 'bury_gold',
        label: { en: 'Bury 50 Gold', zh: '埋下 50 金币' },
        hint: { en: 'Pay 50G now; dig up 110G plus 1 Hull repair later.', zh: '现在支付 50G，之后可挖出 110G 并修复 1 点车体。' },
        requires: needGold(50),
        resolve: (c) => {
          if (!c.pay(50)) return c.noGold(50);
          set(c, CHAIN_FLAGS.cache, 1);
          return { en: 'Cache buried (-50G).', zh: '物资已埋下（-50G）。' };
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
    acts: [2, 3],
    available: pending(CHAIN_FLAGS.cache),
    choices: [
      {
        id: 'dig_up',
        label: { en: 'Dig up the cache', zh: '挖出物资' },
        hint: { en: 'Gain +110 Gold and repair 1 Hull.', zh: '获得 +110 金币并修复 1 点车体。' },
        requires: ownsPayoff(CHAIN_FLAGS.cache),
        resolve: (c) => {
          set(c, CHAIN_FLAGS.cache, -1);
          c.gainGold(110);
          c.repair(1);
          return { en: 'Cache recovered: +110G, +1 Hull.', zh: '取回物资：+110G，修复 1 车体。' };
        },
      },
    ],
  },
  {
    id: 'deserter_engineer',
    title: { en: 'Deserter Engineer', zh: '逃兵工程师' },
    body: {
      en: 'An enemy combat engineer wants out. Hire her and she will rebuild your weapons at the next safe stop.',
      zh: '一名敌军战斗工程师想要脱身。雇下她，她会在下一个安全地点为你改装武器。',
    },
    accentColor: '#60a5fa',
    available: unstarted(CHAIN_FLAGS.engineer),
    choices: [
      {
        id: 'hire',
        label: { en: 'Hire her (60G)', zh: '雇佣她 (60G)' },
        hint: { en: 'Pay 60G; a later event upgrades your lower-level weapon twice.', zh: '支付 60G；之后的奇遇中，等级较低的武器会连升两次。' },
        requires: needGold(60),
        resolve: (c) => {
          if (!c.pay(60)) return c.noGold(60);
          set(c, CHAIN_FLAGS.engineer, 1);
          return { en: 'Engineer hired (-60G). She will catch up.', zh: '雇佣了工程师（-60G），她会赶上你。' };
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
    available: pending(CHAIN_FLAGS.engineer),
    choices: [
      {
        id: 'rebuild',
        label: { en: 'Rebuild your weapons', zh: '改装武器' },
        hint: { en: 'Your lower-level weapon gains +1 level, twice.', zh: '等级较低的武器 +1 级，共两次。' },
        requires: ownsPayoff(CHAIN_FLAGS.engineer),
        resolve: (c) => {
          set(c, CHAIN_FLAGS.engineer, -1);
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
          set(c, CHAIN_FLAGS.engineer, -1);
          c.gainMaxHull(1);
          c.repair(1);
          return { en: 'Armor fitted: Max Hull +1, +1 Hull.', zh: '装甲加装完成：车体上限 +1，修复 1 车体。' };
        },
      },
    ],
  },
];
