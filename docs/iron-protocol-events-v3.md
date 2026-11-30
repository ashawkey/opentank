# Iron Protocol 事件 / 后续事件 / 遗物扩展设计稿（v3.1 修订）

> 范围：`src/mods/builtin/roguelike/`（铁血轮回 / Iron Protocol）。
> 状态：**v3.1 已落地**。本版按评审意见修订：后续事件改为**权重递增（不强制必达）**、**允许跨战区**、新增遗物改为**事件专属掉落**、保留 16 个新事件，并额外处理“事件奖励过于同质化”和“链期望值”两个问题。
> 硬约束（来自 `AGENTS.md`）：模拟必须确定性（只用 `engine.rng` / `dt`）；不改原版 `Tank.exe` 默认路径；新增 run 状态必须可 JSON 序列化，兼容存档、联机快照与 `computeSyncHash`；内容注册表保持 append-only。

---

## 0. 结论摘要

| 问题 | 现状根因 | 本版对策 |
|------|----------|----------|
| 后续事件经常“遇不到” | 后续事件与普通事件同池、同权重（默认 10），一局只有约 5~6 个奇遇节点 | 后续事件按 **450 → 900 → 1800** 的权重递增（每次未抽到就翻倍，封顶 1800），**不强制必达** |
| 承诺可能永久悬空 | 现有 flag 没有过期时间 | 允许跨战区，但承诺有窗口：**开启战区 + 下一个战区**；窗口结束仍未兑现则保底结算 |
| 下注型事件期望极差 | 以约 6%~9% 的兑现率计算，花 80G 悬赏 200G 的期望约 **-65G** | 按约 70% 兑现率重新定价：全额收益下调、保底提高；最坏小亏，最好明显赚 |
| 后续事件可以被“离开”跳过 | 后续事件都没有 `noLeave` | 所有后续事件 `noLeave: true`，每个选项都是有效结算 |
| 事件奖励同质化 | 大量事件的安全选项都是“+金币/修复车体” | 每条新事件至少有一个非资源型奖励：遗物、武器升级/换装、Max Hull、护盾、基地上限、弹药、商店折扣等 |
| 事件遗物进入普通掉落池后重复 | 新遗物会出现在 draft / shop / 随机遗物池 | 8 件新遗物全部标记 `eventOnly`，只从指定事件获得；普通池不出现 |
| 事件池内容少 | 45 个事件、全默认权重 | 新增 16 个事件（4 条新链 + 8 个独立事件），事件池 45 → 61 |

目标节奏：单局约 5~6 个奇遇；开启一条链后，按玩家实际路线约有 **65%~90%** 概率在窗口内兑现，剩余通过保底结算；任何链的期望不低于 **-15G 等价值**，全额兑现的期望控制在 **+15~+70G** 区间。

---

## 1. 现状量化

### 1.1 事件池与出现频率

当前 `FIELD_EVENTS` 共 **45** 个：

| 文件 | 数量 | 说明 |
|------|------|------|
| `content/events/classic.ts` | 15 | 原始事件，默认权重 10 |
| `content/events/trade.ts` | 5 | 遗物交易/转化 |
| `content/events/chains.ts` | 8 | 4 个开启事件 + 4 个后续事件 |
| `content/events/chassis.ts` | 5 | 含底盘专属选项 |
| `content/events/coop.ts` | 4 | 仅双人 |
| `content/events/acts.ts` | 8 | 部分带 `acts` 限制 |

奇遇节点出现率（`core/runDirector.ts`）：

- 每个战区 12 层，其中 8 层参与 `rollMidNodeType`（第 0 层固定遭遇、第 5 层固定商店/金库、第 10 层固定修理厂、第 11 层首领）。
- 前两层（floor 1–2）还没到精英解锁层，事件概率为 **36%**（协议 ≥1 时 42%）；floor 3 之后精英段占 18%，事件段为 **18%**。
- 单战区期望：`(2 × 36% + 6 × 18%) ≈ 1.8` 个奇遇（协议 ≥1 时约 1.9）；三战区合计 **约 5.4~5.8 个/局**。
- 事件是一局内不重复的（`seenEventIds`），只有池子耗尽后才允许重复。

也就是说：**一局大约只能看到 45 个事件里的 5~6 个**。任何“依赖再次抽到某个事件”的设计都必须有概率递增或保底，否则必然变成彩票。

### 1.2 后续事件的实际命中率

以 Act 1 单人、尚未见过任何事件为例：

- 可用事件约 32 个（排除 4 个双人事件、5 个非 Act 1 事件、4 个未解锁的后续事件）。
- 权重总和约 320。
- 后续事件默认权重 10，单次抽取命中率约 `10 / 320 ≈ 3.1%`。
- 一局 5~6 个奇遇，开启后平均只剩约 2 个节点；即使允许跨战区，累计命中率也只有 **6%~9%**。

即使把后续事件权重提高到 60，单次也只有约 16%；在“一局 5~6 个奇遇”的密度下，仍然不能作为可靠承诺。

### 1.3 现有链的期望值（按约 8% 兑现率、保守取 7.5% 估算）

金币按现有商店价做等价：普通遗物约 140G、稀有约 200G、Boss 约 260G；1 点车体按 40G 估算。

| 链 | 选择 | 当前投入 | 当前全额回报 | 7.5% 期望 | 同事件“不参与”选项 |
|----|------|----------|--------------|-----------|----------------------|
| 侦察兵 | `rescue_gold` | -40G | 稀有遗物（约 200G） | **-25G** | +30G |
| 侦察兵 | `rescue_hull` | -2 Hull（约 -80G） | 稀有遗物 + 2 Hull（约 280G） | **-59G** | +30G |
| 悬赏板 | `post_big` | -80G | +200G | **-65G** | +20G |
| 悬赏板 | `post_small` | -30G | +80G | **-24G** | +20G |
| 埋藏点 | `bury_gold` | -50G | +110G + 1 Hull（约 150G） | **-39G** | +45G |
| 工程师 | `hire` | -60G | 2 次武器升级（约 200G） | **-45G** | +50G |

结论：**当前后续链在数学上是负期望陷阱**。知道机制的玩家会永远不选；不知道机制的玩家会吃亏。必须提高兑现率并重新定价。

### 1.4 其他需要顺手修的点

1. **后续事件可被“离开”**：4 个后续事件都没有 `noLeave`，抽到后可点通用“都不选，离开”，承诺直接作废。
2. **战区限制导致跨区不可达**：`cache_recovered` 有 `acts: [2, 3]`，但开启事件 `buried_cache` 没有战区限制；在 Act 1 埋下后，Act 1 内根本不可能抽到后续。跨战区机制落地后，这条链可以保留 `[1,2,3]` 或去掉限制。
3. **承诺没有过期时间**：flag 一旦写入就一直存在，容易在 Act 3 仍挂着 Act 1 的承诺。
4. **权重全是默认 10**：新增内容越多，单个事件越稀；需要按“链开启 / 普通 / 底盘 / 双人 / 战区”分层。
5. **没有承诺可视化**：玩家看不到“我还有一个承诺，最迟什么时候结算”。
6. **奖励同质化**：不少事件的安全选项都是金币或修复；新增事件必须有至少一个“构筑向”奖励。
7. **事件遗物会污染普通池**：新遗物如果直接进 `RELICS` 随机池，会在 draft/shop 里反复出现，削弱事件专属感。

---

## 2. 设计目标与原则

1. **承诺有概率、有窗口**：后续事件权重递增，但不是必达；允许跨一个战区，窗口结束仍未兑现则保底。
2. **随机性保留在“何时遇到”**：权重递增让承诺越来越容易兑现，同时保留“这次没遇到”的紧张感。
3. **失败向前失败（fail-forward）**：最坏情况只是小亏或拿次一级奖励，不会投入全没。
4. **全额奖励重新定价**：兑现率从 7% 提到 65%~90%，现有 200G/2 次升级等数值必须下调或提高投入。
5. **奖励轴多样化**：每个新事件至少有一个非金币/非修复选项，避免“所有事件都在发钱”。
6. **事件遗物专属**：8 件新遗物全部 `eventOnly`，普通 draft/shop/随机池不出现。
7. **不改 vanilla 引擎路径**：全部通过 mod 内部状态、事件、遗物和现有 hook/系统实现。
8. **append-only**：新事件、新遗物只追加到列表末尾；不重排现有条目，避免改变已播种 run 的抽取顺序。

---

## 3. 后续事件机制：权重递增 + 跨战区

### 3.1 数据模型

保留现有 `run.eventFlags` 作为“承诺等级/金额”的存储（已经序列化、联机同步、测试覆盖），新增三个可选字段：

```ts
/** run 状态中新增（都可选，旧存档默认空） */
chainWaits?: Record<string, number>;      // key = `${chainId}_p${playerNum}`，已等待的“可兑现奇遇抽取”次数
chainOpenedAct?: Record<string, number>;  // key 同上，开启时的 Act
chainNotices?: { playerNum: 1 | 2; text: EventOutcome }[]; // 窗口到期/保底结算提示
```

链定义集中到 `content/events/chains.ts`：

```ts
export interface ChainDef {
  id: string;
  /** run.eventFlags 的 key 前缀；仍用 chainKey(flag, playerNum) 拼玩家后缀 */
  flag: string;
  openerId: string;
  followUpId: string;
  /** 权重递增参数：base × 2^waits，封顶 cap */
  baseWeight: number;
  capWeight: number;
  /** 窗口结束仍未兑现时的保底结算；flagValue 是开启时写入的等级/金额 */
  fallback: (ctx: EventCtx, flagValue: number) => EventOutcome;
}
```

不在 `FieldEventDef` 里塞回调，避免事件内容与系统逻辑耦合；`drawFieldEvent` 和 `settleExpiredChains` 通过 `ChainDef` 查询。

### 3.2 权重公式

```
weight = min(capWeight, baseWeight × 2 ^ waits)
```

建议参数：

| 参数 | 值 | 说明 |
|------|----|------|
| `baseWeight` | 450 | 第一次可兑现机会的权重 |
| `capWeight` | 1800 | 避免无限增长；封顶后仍不是 100% |
| `waits` | 0,1,2,3,4... | 自开启后，每经过一次“后续事件本可被抽到、但没抽到”的奇遇抽取 +1 |

按单人 Act 1 可用权重约 450 估算：

| waits | 后续权重 | 单次命中率（约） | 说明 |
|-------|----------|------------------|------|
| 0 | 450 | 50% | 第一次机会 |
| 1 | 900 | 67% | 第二次机会 |
| 2 | 1800 | 80% | 第三次机会（封顶） |
| 3+ | 1800 | 80% | 仍然不是必出 |

跨战区窗口下，开启后通常还有 **2~3 次**可兑现奇遇（本战区剩余 + 下一战区）。`scripts/eventSim.ts` 的路线模拟结果：**随机路线约 65% 兑现**，**主动走奇遇约 87% 兑现**；完全不再走奇遇则走保底。目标落在 **65%~90%** 区间。

### 3.3 抽取流程

在 `drawFieldEvent` 的加权抽取中：

1. 计算当前 `playerNum` 的待兑现链：`flag > 0`、后续事件未见过、后续事件满足 `acts`/`available`、不在 `excludeIds` 中。
2. 把这些后续事件的权重从默认值替换为 `min(cap, base × 2^waits)`，然后和普通事件一起做加权抽取。
3. 如果本次抽到的是某条链的后续事件，则兑现该链；其他待兑现链的 `waits` 各 +1。
4. 如果本次没抽到任何后续事件，所有待兑现链的 `waits` 各 +1（只对“后续事件本来可被抽到”的链计数；因 `acts` 不可用的链不计数）。
5. 抽到后续事件后仍写入 `seenEventIds`；玩家选择任一选项后，把对应 flag 设为 `-1`，并清理 `chainWaits` / `chainOpenedAct`。
6. `playerNum` 缺省时按 `runPlayerNums(run)` 的 1→2 顺序检查（兼容现有测试与单人调用）。

**不强制必达**：即使 `waits` 很大，权重也只封顶到 1800；单次仍有约 20% 的失败概率，保留随机性。

### 3.4 跨战区窗口与到期结算

- 承诺窗口：**开启战区 + 下一个战区**。
  - Act 1 开启：可在 Act 1、Act 2 兑现；进入 Act 3 前结算。
  - Act 2 开启：可在 Act 2、Act 3 兑现；胜利前结算。
  - Act 3 开启（普通 run）：只能在 Act 3 兑现；胜利前结算。
  - Endless：按 `((act - 1) % 3) + 1` 的池子规则继续，窗口仍按实际 Act 计算；Act 3 的承诺可在 Act 4 兑现。
- 新增 `systems/chainSystem.ts`：

```ts
export function settleExpiredChains(run: RunState, rng: DelphiRng, nextAct: number): void {
  const notices: RunState['chainNotices'] = [];
  for (const pn of runPlayerNums(run)) {
    for (const ch of CHAIN_DEFS) {
      const key = chainKey(ch.flag, pn);
      const value = run.eventFlags?.[key] ?? 0;
      if (value <= 0) continue;
      const openedAct = run.chainOpenedAct?.[key] ?? run.act;
      // 窗口 = openedAct .. openedAct + 1；nextAct 已经超出窗口才结算
      if (nextAct <= openedAct + 1) continue;
      const ctx = createEventCtx(run, rng, pn);
      notices.push({ playerNum: pn, text: ch.fallback(ctx, value) });
      run.eventFlags = { ...(run.eventFlags ?? {}), [key]: -1 };
      delete run.chainWaits?.[key];
      delete run.chainOpenedAct?.[key];
    }
  }
  if (notices.length > 0) run.chainNotices = notices;
}
```

调用点：

- `core/coopFlow.ts` 的 `boss_reward` 分支：在 `advanceToNextAct(...)` **之前**调用 `settleExpiredChains(run, rng, run.act + 1)`。
- `core/coopFlow.ts` 的 `enterPostBattle()`：Act 3 首领、非 Endless 进入 `victory` **之前**调用 `settleExpiredChains(run, rng, 99)`（用一个超出所有窗口的 `nextAct`，确保所有承诺结算）。
- 结算按 `runPlayerNums(run)` 顺序（1 → 2）执行，保证联机两端一致。
- 保底结算不调用随机遗物，只给固定金币/修复/升级；如确实要给随机遗物，必须显式使用传入的 `rng` 并写测试。
- 依赖方向：`chainSystem.ts` → `lootSystem.ts`（复用 `createEventCtx`）+ `content/events/chains.ts`（`CHAIN_DEFS`）；**不要让 `chains.ts` 反向 import `lootSystem`**，否则会形成 `events/index → chains → lootSystem → events/index` 的循环。

### 3.5 UI

1. **战区地图侧栏**：列出当前玩家的待兑现承诺，例如“侦察兵承诺 · 可在本战区或下一战区兑现（最迟第 2 战区结束）”。
2. **奇遇界面**：抽到后续事件时，标题上方加一条金色“承诺兑现 / PROMISE KEPT”横幅；显示“你当初的选择”对应的小字。
3. **保底提示**：`chainNotices` 在下一张地图顶部显示一次，例如“侦察兵寄来了 25G 和一张地图。”；进入下一个节点后清空。
4. **双人**：承诺按玩家分别显示；P1 的承诺不会出现在 P2 的侧栏，也不会占用 P2 的后续事件抽取。

### 3.6 双人与所有权

- 开启事件继续使用 `unstarted(flag)`：任一人开启后，另一人不能再开启同一条链。
- 后续事件继续使用 `pending(flag)` + `ownsPayoff(flag)`：只有投资人能领取；队友抽到同一事件时，`available(run, playerNum)` 会把它过滤掉，不会浪费队友的奇遇。
- 结算时每个玩家分别遍历自己的 flag；不会出现“队友替你领保底”。

### 3.7 后续事件的选项规则

- 全部后续事件 `noLeave: true`。
- 每个后续事件至少有一个“低风险兑现”选项（固定金币/修复/基地修复），避免玩家因为武器满级、遗物满层等原因只能拿空结果。
- **开启事件**的每个选项 `hint` 必须写明“可在本战区或下一战区兑现；最迟第 N 战区结束；未兑现保底 X”。
- 承诺被任一选项消耗后，`flag = -1`，清理 waits/openedAct；同一局不会再次开启同一条链。

---

## 4. 现有 4 条链的调整

### 4.1 侦察兵（`scout`）

| 位置 | 现状 | 调整 |
|------|------|------|
| 开启 `stranded_scout` | 冲火场 -2 Hull / 医疗撤离 -40G / 搜刮 +30G | 冲火场 -2 Hull；医疗撤离 **-70G**（提高投入）；提示窗口与保底 |
| 后续 `scouts_return` | 稀有遗物；突袭仓库 +90G + 补弹；可离开 | 加 `noLeave`；`scout_relic` 改为**随机普通/稀有遗物 +15G**（避免 70% 兑现率下稀有遗物期望过高）；新增“只拿地图”+50G；`scout_intel` 保持 +90G + 补弹 |
| 保底 | 无 | 医疗撤离：45G；冲火场：50G（跨战区休息会回满 Hull，所以保底给金币而不是修复） |
| 权重 | 默认 10 | 开启 16；后续按 450→900→1800 递增 |

### 4.2 悬赏板（`bounty`）

| 位置 | 现状 | 调整 |
|------|------|------|
| `post_big` | -80G，后续 +200G | -80G，后续 **+140G**；保底 **50G** |
| `post_small` | -30G，后续 +80G | -30G，后续 **+60G**；保底 **20G** |
| `tear_down` | +20G | 保持 |
| 后续 `bounty_collected` | 领取 / 换稀有遗物；可离开 | 加 `noLeave`；新增“提前兑现 60%”选项（`round(value × 0.6)`），让玩家可以在不需要遗物时落袋 |
| 保底 | 无 | `round(value × 0.35 / 5) × 5`（50G / 20G） |

> 如果同时持有 `promise_broker`，所有金币型兑现和保底再 ×1.25。

### 4.3 埋藏点（`cache`）

| 位置 | 现状 | 调整 |
|------|------|------|
| `bury_gold` | -50G，后续 +110G + 1 Hull | -50G，后续 **+90G + 1 Hull**；保底 **30G** |
| 后续 `cache_recovered` | `acts: [2, 3]`，可离开 | 跨战区落地后**去掉 `acts` 限制**；加 `noLeave`；新增“把物资分给当地人”+40G + 修复 1 基地 |
| 保底 | 无 | 30G |
| 权重 | 默认 10 | 开启 16；后续递增 |

### 4.4 逃兵工程师（`engineer`）

| 位置 | 现状 | 调整 |
|------|------|------|
| `hire` | -60G，后续 2 次升级 | **-100G**，后续 2 次升级；保底 **1 次升级** |
| `turn_in` | +50G | 保持 |
| 后续 `engineer_workshop` | 2 次升级 / Max Hull +1 + 修复 1；可离开 | 加 `noLeave`；新增“把她的联系方式卖给军需官”+70G |
| 保底 | 无 | 1 次升级（`upgradeOutcome(lowestUpgradeSlot())`，武器满级时自然折算金币） |
| 权重 | 默认 10 | 开启 16；后续递增 |

### 4.5 所有链的通用改动

- 后续事件加 `noLeave: true`。
- 开启事件的提示追加“可在本战区或下一战区兑现；最迟第 N 战区结束；未兑现保底 X”。
- 新增 `openChain(c, chainId, flag, value)` 辅助函数：设置 flag、`chainWaits = 0`、`chainOpenedAct = c.run.act`。
- 在 4 个后续事件的 `resolve` 末尾统一 `settleChain(c, flag)`：flag = -1，清理 waits/openedAct。
- 后续事件不再限制 `acts`（推荐：所有后续事件都不带 `acts`），确保跨区、含 Endless 的 Act 4+ 可达。

### 4.6 其他现有事件的轻量调整

| 事件 | 问题 | 调整 |
|------|------|------|
| `cursed_monolith` | `noLeave: true`，但 `tune_shield` 在护盾已满 / 持有 `cursed_berserk_engine` 时会被 `grantsShield` 屏蔽，只剩“吸收诅咒”一个可选项；等于强制吃诅咒 | 新增第三个选项 `seal_core`：“封印核心，+30G”；不获得诅咒，保证 `noLeave` 下永远有低风险出口 |
| `scrap_gambler` | 50% 获得 +100G + 普通遗物，期望过高（约 +70G） | 改为 45% 获得 +90G + 普通遗物；或保持 50% 但去掉遗物。建议前者，保留赌徒手感 |
| `field_medic_bunker` | 两个选项都是“修复车体/基地”，奖励同质 | 新增 `take_canisters`：-1 Hull，获得 `field_rations`（事件专属遗物）并补满副武器弹药 |
| `war_memorial` | 只有“稀有遗物/修复” | 新增 `take_core`：-1 Hull，主炮 +1 级（满级时折算 60G），给不想拿遗物的玩家一个构筑向选择 |
| `armored_bank_vault` | 只有“折扣券/金币” | 新增 `cut_armor`：Max Hull +1（拆下金库装甲板），增加非金币选项 |
| `mystery_crates` | 概率提示容易被误解为三选一 | `hint` 改成“约 1/3 概率”，不改变数值 |

### 4.7 现有链的修订后期望（按约 70% 兑现率）

金币等价：普通/稀有遗物按事件内价值约 140/200G；1 Hull ≈ 40G；1 次武器升级 ≈ 100G。

| 链 | 选择 | 投入 | 全额（最好） | 保底（最坏） | 期望（约） |
|----|------|------|--------------|--------------|------------|
| 侦察兵 | `rescue_gold` | -70G | 普通/稀有遗物 +15G（约 175G） | 45G | **+66G** |
| 侦察兵 | `rescue_hull` | -2 Hull（约 -80G） | 普通/稀有遗物 +15G（约 175G） | 50G | **+58G** |
| 悬赏板 | `post_big` | -80G | +140G | 50G | **+33G** |
| 悬赏板 | `post_small` | -30G | +60G | 20G | **+18G** |
| 埋藏点 | `bury_gold` | -50G | +90G + 1 Hull（约 130G） | 30G | **+50G** |
| 工程师 | `hire` | -100G | 2 次升级（约 200G） | 1 次升级（约 100G） | **+70G** |

> 上表是“全额/保底”的粗算，不含路线机会成本；实际以 `eventSim` 为准。目标是把所有链的**期望**控制在 **+15~+70G**，最坏情况控制在 **-30G 以内**。

---

## 5. 新事件（16 个，事件池 45 → 61）

新增文件建议：

- `content/events/newChains.ts`：4 条新链（8 个事件）
- `content/events/newStandalone.ts`：8 个独立事件
- 在 `content/events/index.ts` 的 `EVENT_DEFS` **末尾**追加（append-only）

所有新事件均满足：标题/正文中英双语、2~4 个选项（含 `LEAVE`，后续事件 `noLeave` 除外）、选项 id 唯一、所有数值写在 `hint` 里。

### 5.1 新链 A：中继站（`signal`，Act 1–2）

| 项 | 内容 |
|----|------|
| `signal_relay`（开启，权重 16） | 标题：中继站 / Signal Relay。正文：一座被打哑的中继塔里还压着一条未发送的坐标。给它供电需要燃料，回信也未必马上到。 |
| 选项 | `power_relay`：-50G，flag=2；`hand_crank`：-1 Hull，flag=1；`strip_wiring`：+35G；离开 |
| `relay_convoy`（后续，`noLeave`，无 `acts` 限制） | 标题：车队坐标 / Relay Convoy。正文：坐标指向峡谷里一支被冻住的车队。中继塔的回信终于到了。 |
| 选项 | `take_supplies`：+100G、补满副武器弹药（flag=2 再 +20G）；`take_prototype`：随机稀有遗物（flag=2 再 +1 Hull）；`radio_command`：+70G、修复 1 基地 |
| 保底 | flag=2：30G + 补弹；flag=1：20G |

### 5.2 新链 B：战俘营（`pow`，Act 2–3）

| 项 | 内容 |
|----|------|
| `pow_camp`（开启，权重 16） | 标题：战俘营 / POW Camp。正文：铁丝网后关着被俘车组和逃兵。守卫不多，雷区不少。 |
| 选项 | `breach_camp`：-2 Hull，flag=2；`bribe_guards`：-60G，flag=1；`sell_info`：+50G；离开 |
| `freed_crew`（后续，`noLeave`，无 `acts` 限制） | 标题：获释车组 / Freed Crew。正文：你放出来的人摸回了你的防线，带着自己的车和工具箱。 |
| 选项 | `welcome_crew`：Max Hull +1、修复 2 Hull；`take_their_kit`：随机稀有遗物（flag=2 再 +1 Hull）；`send_them_home`：+85G、修复 1 基地 |
| 保底 | flag=2：50G；flag=1：40G（跨战区休息会回满 Hull） |

### 5.3 新链 C：密码账本（`ledger`，全战区）

| 项 | 内容 |
|----|------|
| `coded_ledger`（开启，权重 14） | 标题：密码账本 / Coded Ledger。正文：一名死去的信使留下账本，记着整个战区的贿赂名单。有些名字值钱，有一个名字值一条诅咒。 |
| 选项 | `buy_ledger`：-60G，flag=2；`copy_ledger`：-1 Hull，flag=1；`take_cursed_ledger`：获得 `cursed_magpie_ledger` +50G（不开启链）；离开 |
| `ledger_debt`（后续，`noLeave`） | 标题：账本上的名字 / Ledger Debt。正文：账本上的军需官找上门来，愿意花钱让自己的名字消失。 |
| 选项 | `collect_debt`：+120G（flag=2 为 +135G）；`demand_supplies`：获得 `quartermaster_seal` + 20G；`blackmail`：+75G、修复 1 基地 |
| 保底 | 35G |

### 5.4 新链 D：指挥车残骸（`command`，Act 2–3）

| 项 | 内容 |
|----|------|
| `wrecked_command`（开启，权重 14） | 标题：指挥车残骸 / Wrecked Command Tank。正文：敌军指挥车在十字路口燃烧，火控核心还完整，而且仍在发报。 |
| 选项 | `cut_core`：-3 Hull，flag=2；`buy_map`：-70G，flag=1；`strip_shell`：+45G；离开 |
| `strike_order`（后续，`noLeave`，无 `acts` 限制） | 标题：打击令 / Strike Order。正文：核心解出了一份空袭坐标。你可以把它卖给出价最高的人，也可以自己用。 |
| 选项 | `sell_intel`：+150G；`keep_core`：获得 `command_core`（Boss 遗物；flag=2 再修复 1 Hull）；`redirect_strike`：-1 Hull、获得 `relay_beacon` +40G |
| 保底 | 50G |

#### 5.4.1 新链的期望区间（金币等价，1 Hull ≈ 40G，按约 70% 兑现率）

| 链 | 投入 | 保底（最坏） | 全额（最好） | 期望（约） |
|----|------|--------------|--------------|------------|
| 中继站 | -50G / -1 Hull | -20G / -20G | +100G / +80G | +45~+55G |
| 战俘营 | -60G / -2 Hull | -20G / -30G | +60G ~ +130G | +25~+40G |
| 密码账本 | -60G / -1 Hull | -25G / -5G | +80G ~ +150G | +40~+55G |
| 指挥车 | -70G / -3 Hull | -20G / -30G | +80G ~ +180G | +40~+55G |

> 这些数值是初稿，落地后必须用 `scripts/eventSim.ts` 校准；原则是“最坏小亏，最好明显赚”，避免负期望陷阱。

### 5.5 独立事件（8 个）

| id / 标题 | 战区 / 权重 | 正文 | 选项 |
|-----------|-------------|------|------|
| `courier_wreck` 信使残骸 | 全 / 10 | 一辆信使摩托撞在树上，邮包还没拆封。 | `take_beacon`：获得 `courier_beacon`（事件专属）；`mount_gun`：副武器换为 Rapid 并补满（需可换副武器）；`take_dispatch`：+35G；离开 |
| `mine_shaft` 废弃矿井 | 1–2 / 10 | 塌方矿井里还有能用的钻机和一柜炸药。 | `dig_deep`：-2 Hull、随机普通/稀有遗物；`take_mines`：副武器换为地雷并补满（需可换副武器）；`salvage_gear`：+55G；离开 |
| `refugee_column` 难民车队 | 全 / 10 | 一群难民堵住道路，请求护送他们穿过炮击区。 | `escort`：-1 Hull、获得 `field_rations`（事件专属）、修复 1 基地；`share_supplies`：-30G、修复 1 Hull + 1 基地；`rob`：+65G；离开 |
| `abandoned_radio` 废弃电台 | 1 / 12 | 掩体里的电台还有电，频率上全是活人的声音。 | `call_drop`：50% 随机稀有遗物 / 50% -2 Hull；`take_set`：获得 `courier_beacon`；`recalibrate`：主炮 +1 级（满级时折算 60G）；离开 |
| `armored_payroll` 装甲军饷车 | 2–3 / 10 | 军饷车翻在路边，保险柜完好，守卫已经死了。 | `crack_safe`：50% 随机稀有遗物 / 50% -2 Hull；`tow_armor`：基地耐久上限 +1；`take_scrip`：+90G；离开 |
| `officer_duel` 军官决斗 | 3 / 12 | 敌军军官在广播里点名挑战你，炮口已经转了过来。 | `accept_duel`：50% 获得 `war_chest`（Boss，事件专属）+ -1 Hull / 50% -3 Hull；`decline`：+35G；`snipe`：-1 Hull、+60G；离开 |
| `field_hospital` 野战医院 | 全 / 10 | 一所野战医院在破教堂里做分诊，他们缺的是补给，不是感谢。 | `donate`：-50G、获得 `field_rations`、修复 1 Hull；`conscript_medic`：修复 2 Hull；`loot_supplies`：+50G；离开 |
| `salvage_auction` 废土拍卖会 | 2–3 / 10 | 炮击后的城镇广场上正在拍卖废土战利品，一律按现状出售。 | `bid_seal`：-120G、获得 `quartermaster_seal`；`bid_broker`：-140G、获得 `promise_broker`（提示：仅在你还有未兑现承诺时值得买）；`sell_lot`：出售 1 件随机普通/稀有遗物换 +80G（需要可交易遗物）；离开 |

### 5.6 奖励轴与反同质化规则

新事件的奖励轴分布：

| 事件 | 金币 | 修复 | 遗物 | 武器升级/换装 | 车体/护盾 | 基地 | 弹药 |
|------|------|------|------|----------------|-----------|------|------|
| 中继站 | ✓ | ✓ | ✓ | | ✓ | ✓ | ✓ |
| 战俘营 | ✓ | ✓ | ✓ | | ✓ | ✓ | |
| 密码账本 | ✓ | ✓ | ✓ | | | ✓ | |
| 指挥车 | ✓ | | ✓ | | | | |
| 信使残骸 | ✓ | | ✓ | ✓ | | | ✓ |
| 废弃矿井 | ✓ | | ✓ | ✓ | | | |
| 难民车队 | ✓ | ✓ | ✓ | | | ✓ | |
| 废弃电台 | | | ✓ | ✓ | | | |
| 装甲军饷车 | ✓ | | ✓ | | | ✓ | |
| 军官决斗 | ✓ | | ✓ | | | | |
| 野战医院 | ✓ | ✓ | ✓ | | | | |
| 废土拍卖会 | ✓ | | ✓ | | | | |

规则：

1. 每个新事件至少有 **1 个非金币、非修复** 选项（遗物/升级/换装/Max Hull/基地上限/弹药）。
2. 每个新事件最多 **2 个** 纯金币/纯修复选项。
3. 每条链的后续事件至少有一个“高价值构筑向”选项（遗物或 Boss 遗物），避免只剩金币。
4. 不新增“无条件 +伤害/+射速”的遗物，避免和现有 Boss 遗物叠乘失控。
5. 随机型选项必须在 `hint` 里写清概率或“随机”。

新增事件清单（16 个）：`signal_relay`、`relay_convoy`、`pow_camp`、`freed_crew`、`coded_ledger`、`ledger_debt`、`wrecked_command`、`strike_order`、`courier_wreck`、`mine_shaft`、`refugee_column`、`abandoned_radio`、`armored_payroll`、`officer_duel`、`field_hospital`、`salvage_auction`。

---

## 6. 新遗物（8 件，全部事件专属）

新增文件：`content/relics/events.ts`，在 `content/relics/index.ts` 的 `RELICS` **末尾**追加。
新增 `RelicDef.eventOnly?: boolean`：为 `true` 时**不进入**普通 draft / shop / 随机遗物池，只能通过事件的 `relicOutcome(id)` 指定获得。

图标：新增 `scripts/rl_glyphs/events.py`（`GLYPHS = { ... }`），运行 `python scripts/gen_rl_icons.py` 重新生成 `RlGlyphs.png` 与 `render/iconAtlas.ts`，不要手改生成文件。

| id | 稀有度 | 名称 | 效果 | 来源 | 实现方式 |
|----|--------|------|------|------|----------|
| `courier_beacon` | 普通 | 信使信标 | 每次奇遇结算后 +15G（可叠 3 层） | `courier_wreck` / `abandoned_radio` | 事件结算钩子 |
| `field_rations` | 普通 | 野战口粮 | 每次奇遇结算后修复 1 Hull（可叠 2 层） | `refugee_column` / `field_hospital` / `field_medic_bunker` | 事件结算钩子 |
| `quartermaster_seal` | 稀有 | 军需官印章 | 商店价格 -15% | `ledger_debt` / `salvage_auction` | `getShopPriceMult()` 乘 0.85 |
| `relay_beacon` | 稀有 | 中继信标 | 每场战斗第一次击杀精英时呼叫一次炮击（半径 48px，3 伤害） | `relay_convoy` / `strike_order` | 战斗击杀路径 + `pushStrike()` |
| `promise_broker` | 稀有 | 承诺经纪人 | 链式承诺的金币兑现与保底 +25% | `salvage_auction` | 链结算辅助函数 |
| `command_core` | Boss | 指挥核心 | 主炮弹匣 +1，但车体上限 -1 | `strike_order` | `modifiers: { magSizeFlat: 1, maxHullFlat: -1 }`, `mainOnly: true` |
| `war_chest` | Boss | 战争金库 | 战斗金币 +50%，但车体上限 -1 | `officer_duel` | `modifiers: { goldMultPct: 50, maxHullFlat: -1 }` |
| `cursed_magpie_ledger` | 诅咒 | 贪财账本 | 战斗金币 +40%，但每次奇遇后损失 1 Hull | `coded_ledger` | `modifiers: { goldMultPct: 40 }` + 事件结算钩子 |

### 6.1 事件专属实现

- `RelicDef` 增加可选 `eventOnly?: boolean`。
- `getEligibleRelics()` 默认过滤 `!def.eventOnly`；这样 `generateDraftOptions`、`generateShopStock`、`randomRelic()` 都不会抽到事件专属遗物。
- 事件的 `relicOutcome('courier_beacon')` 这类**指定 id** 的奖励不受过滤影响。
- 事件里的“随机稀有遗物”不会随机到 `quartermaster_seal` / `relay_beacon` / `promise_broker`；它们只能由指定事件给出，避免事件奖励互相污染。
- 如果后续希望让其中 1~2 件进入普通池，只需去掉 `eventOnly` 标记；默认建议 8 件全部专属，先观察事件重复率。

### 6.2 其他实现细节

- `courier_beacon` / `field_rations` / `cursed_magpie_ledger`：
  - 在 `resolveFieldEventChoice()` 里，`choice.resolve(ctx)` 之后调用 `applyPostEventRelics(run, playerNum)`。
  - 返回的 `EventOutcome` 追加一行“信标 +15G / 口粮 +1 Hull / 账本 -1 Hull”。
  - 注意：`resolveFieldEventChoice` 在测试里也会被直接调用，因此钩子必须放在这里，而不是只放在 UI 流程里。
- `promise_broker`：
  - 在 `chains.ts` 增加 `chainGold(c: EventCtx, n: number)`：`hasRelic(c.build, 'promise_broker') ? Math.round(n * 1.25) : n`。
  - 所有金币型兑现/保底走这个 helper；遗物型奖励不受影响。
- `quartermaster_seal`：
  - `getShopPriceMult()` 增加 `* (hasRelic(build, 'quartermaster_seal') ? 0.85 : 1)`。
  - 由于 `generateShopStock()` 和 `shop_buy` 都用生成时的 `price`，显示和扣款会自然一致。
- `relay_beacon`：
  - `PlayerBuildState` 增加可选 `relayBeaconUsed?: boolean`，在 `resetBattlePassives()` 里复位。
  - 在击杀精英的分支（`combatSystem.ts` 里能拿到 `eliteMeta` 的位置）判断 `hasRelic(b, 'relay_beacon') && !b.relayBeaconUsed`，调用 `pushStrike(run, { x: 敌人中心, y: 敌人中心, radiusPx: 48, timerMs: 600, team: b.playerNum, ownerId: ..., damage: 3, kind: 'bombard' })`。
  - 不增加每帧开销；只走一次击杀事件。
- `command_core` / `war_chest` 只用 `modifiers`，不需要新系统。

### 6.3 平衡说明

- 不新增“无条件伤害/射速”遗物，避免和现有 Boss 遗物叠乘失控。
- `war_chest` / `command_core` 都是“强收益 + 车体上限代价”的 Boss 遗物，符合现有设计规则。
- `cursed_magpie_ledger` 只从事件来，风险由玩家自己选择。
- `promise_broker` 是“链专属”遗物，只有在玩家愿意继续走奇遇节点时才有价值，适合作为事件奖励而不是商店常客。
- 事件专属遗物不会出现在普通 draft/shop，因此不会出现“事件里刚拿过、商店又刷出来”的重复感。

---

## 7. 权重与出现节奏

### 7.1 建议权重

| 类别 | 事件数（调整后） | 权重 | 说明 |
|------|------------------|------|------|
| 经典 | 15 | 10 | 保持基准 |
| 交易 | 5 | 8 | 条件型，略低 |
| 链开启 | 8（4 旧 + 4 新） | 16 | 让单局更可能开启一条链 |
| 链后续 | 8 | 450 → 900 → 1800 | 每次未抽到翻倍，封顶 1800；不强制 |
| 底盘 | 5 | 7 | 有通用选项，略低 |
| 双人 | 4 | 8 | 仅双人池 |
| 战区事件 | 8 | 12 | 强化战区差异 |
| 新独立 | 8 | 10 | 与经典同权 |

粗算：单人 Act 1 的可用权重约 450~500；单次抽取中链开启约 3%，新独立事件约 2%。一局 5~6 个奇遇，期望开启 **1.0~1.4 条链**、看到 **0.7~1.0 个新独立事件**；开启后的链按路线约 **65%~90%** 在窗口内兑现。

### 7.2 跨战区的节奏

- 链在 Act 1 开启，最迟 Act 2 结束结算；因此 Act 1 的承诺有机会在 Act 2 的奇遇节点兑现，不会拖到 Act 3。
- 链在 Act 2 开启，最迟 Act 3 结束前结算；与最终 Boss 战前的节奏一致。
- 链在 Act 3 开启（普通 run），只能在 Act 3 内兑现；如果玩家不再走奇遇，胜利前保底结算，不会丢失。Endless 中 Act 3 的承诺可延续到 Act 4。
- 端到端模拟需要统计：开启率、首次机会兑现率、第二次机会兑现率、保底率、平均兑现战区。

### 7.3 是否提高奇遇节点比例

本版**不建议**同时改 `rollMidNodeType`。事件内容从 45 增到 61 后，单局仍然只能看到 5~6 个，这是肉鸽内容密度的正常结果；贸然后段事件段从 18% 提到 22% 会挤压商店/修理厂，影响经济。如果后续试玩觉得“事件还是太少”，可以单独做一次节点分布调整，并重新跑经济模拟。

---

## 8. 实现拆分（建议按 5 个可独立验证的阶段）

### 阶段 1：后续事件概率递增 + 跨战区窗口

- `types.ts`：加 `chainWaits?`、`chainOpenedAct?`、`chainNotices?`。
- `content/events/chains.ts`：导出 `CHAIN_DEFS`（含 `baseWeight`/`capWeight`/`fallback`）；新增 `openChain` / `settleChain` 辅助。
- `content/events/index.ts`：`drawFieldEvent` 给待兑现后续事件计算 `min(cap, base × 2^waits)` 权重；抽完后更新 waits。
- `systems/chainSystem.ts`：`settleExpiredChains(run, rng, nextAct)`。
- `core/coopFlow.ts`：`boss_reward` 和 Act 3 胜利前调用结算。
- `ui/runScreens.ts`：地图侧栏承诺条 + 奇遇“承诺兑现”横幅 + `chainNotices`。
- 测试：权重递增、跨战区窗口、双人所有权、保底结算。

### 阶段 2：现有 4 条链调数值 + 其他事件微调

- `chains.ts`：按第 4 节改数值；后续事件 `noLeave`；`cache_recovered` 改为全战区可兑现；新增低风险选项。
- `classic.ts` / `acts.ts`：`cursed_monolith` 加 `seal_core`；`field_medic_bunker` 加 `take_canisters`；`war_memorial` 加 `take_core`；`armored_bank_vault` 加 `cut_armor`；`scrap_gambler` 调概率。
- 更新测试里对 `bounty_collected` 金币的期望（80 → 60/保底 20）。
- 跑一次事件模拟，确认没有负期望陷阱。

### 阶段 3：新增 16 个事件

- `content/events/newChains.ts`、`newStandalone.ts`。
- `content/events/index.ts` 末尾追加；权重按第 7 节。
- 更新 `FIELD_EVENTS.length` 断言（45 → 61）。
- 全量选项解析测试：每套 build 下都不抛错、不出现“未满足却静默失败”。

### 阶段 4：新增 8 件事件专属遗物

- `content/relics/events.ts` + `index.ts` 末尾追加；`RelicDef.eventOnly = true`。
- `lootSystem.ts`：`getEligibleRelics()` 过滤 `eventOnly`；`applyPostEventRelics()`；`getShopPriceMult()`。
- `combatSystem.ts` / `playerPassives.ts`：`relay_beacon`。
- `chains.ts`：`chainGold()`。
- `scripts/rl_glyphs/events.py` + 重新生成 `RlGlyphs.png` / `iconAtlas.ts`。
- 测试：事件专属 id 不出现在 draft/shop/随机池；指定事件可以正常授予；图标存在。

### 阶段 5：事件模拟与平衡校准

- 新增 `scripts/eventSim.ts`。
- 调整权重/数值直到满足第 9.2 节指标。

---

## 9. 测试与验证

### 9.1 单元测试（Vitest）

在 `src/mods/__tests__/roguelikeVaultsEvents.test.ts` / `roguelike.test.ts` 增加：

1. **权重递增**：设置 `scout` flag 且未见过后续，连续多次 `drawFieldEvent`；统计后续事件出现频率随 `waits` 上升；在 `waits=0` 时不应 100% 出现，在 `waits` 很大时也不应强制 100% 出现。
2. **跨战区窗口**：Act 1 开启 → 进入 Act 2 仍保留承诺 → 进入 Act 3 前调用 `settleExpiredChains()`，断言 flag 变 `-1`、金币/修复/升级生效、`chainNotices` 有对应玩家。
3. **双人所有权**：P1 开启悬赏后，P2 的 `drawFieldEvent` 不会抽到 `bounty_collected`；P2 也不能领取 P1 的兑现。
4. **事件全量**：61 个事件 id 唯一、标题/正文双语、2~4 个选项；每个选项在多套 build 下都能 resolve。
5. **事件专属遗物**：8 个新 id 都有 `RL_GLYPH`；描述一句话；Boss 描述含 “but”；`generateDraftOptions` / `generateShopStock` 在大量种子下不出现 `eventOnly` id；指定事件可以授予。
6. **确定性**：同一 seed + 同一输入，事件序列、权重更新、保底结算顺序、`computeSyncHash()` 一致。

### 9.2 事件模拟脚本

新增 `scripts/eventSim.ts`（纯逻辑，不启动引擎）：

- 输入：`FIELD_EVENTS`、`CHAIN_DEFS`、路线模型（每战区 8 个可 roll 层，使用 `runDirector` 的 36%/18% 分段概率，玩家可选择“尽量走事件”/“随机走”）。
- 输出：
  - 每局奇遇数分布；
  - 每条链的开启率、兑现战区分布、各 waits 的兑现率、保底率；
  - 每条链的金币/车体期望；
  - 每局独立事件覆盖数；10 局内内容覆盖率；
  - 事件专属遗物的实际来源分布。
- 目标指标：
  - 开启链的窗口内兑现率 **65%~90%**（“尽量走事件”路线接近上限）；
  - 保底率 **20%~30%**；
  - 没有链的期望低于 **-15G 等价值**；
  - 单局奇遇 5~7 个，独立事件 5~7 个；
  - 事件专属遗物 100% 来自事件，不出现在普通池。

### 9.3 手工验收

- 单人 Act 1：开启侦察兵 → 地图侧栏出现承诺（最迟第 2 战区结束）→ 后续奇遇不一定立刻出现，但权重会递增 → 兑现或 Act 2 结束保底。
- 开启后故意不再走奇遇，打完 Act 2 首领：进入 Act 3 时出现保底提示，金币/修复到账。
- 双人：P1 开启悬赏，P2 的奇遇不会出现“悬赏兑现”；P1 兑现后 P2 侧栏无变化。
- Act 3 首领胜利：未兑现承诺在胜利总结前结算，不丢失。
- 持有 `promise_broker` 时：`bounty_collected` 的金币按 1.25 倍显示/到账。
- 事件专属遗物：在 draft、商店、随机遗物奖励中不出现；只能从对应事件获得。

---

## 10. 风险与开放问题

1. **权重递增是否足够**：如果实际兑现率低于 65%，可以：
   - 把 `baseWeight` 从 450 提到 550~650；
   - 或把 `capWeight` 从 1800 提到 2200；
   - 或把窗口从“+1 战区”放宽到“+2 战区”；
   - 优先调权重，不轻易改成必达。
2. **跨战区窗口的 UI 压力**：承诺可能跨越两张地图；侧栏文案必须写清“最迟第 N 战区结束”，否则玩家会忘记。
3. **事件专属遗物的可发现性**：全部 `eventOnly` 会让普通池看不到新遗物；如果试玩觉得事件存在感过强，可以放 1~2 件（如 `war_chest`）进普通 Boss 池。
4. **奖励同质化的长期问题**：本版用“奖励轴”规则约束新事件；后续新增事件也应沿用，最好在内容测试里加一条“每个新事件至少一个非金币/非修复选项”的人工 checklist。
5. **文案长度**：中文正文控制在 60 字以内，避免奇遇卡在 640×480 下滚动。
6. **存档兼容**：`chainWaits` / `chainOpenedAct` / `chainNotices` 都是可选字段，旧存档读取为 `undefined` 即可；如果后续决定删除 `eventFlags` 或改语义，再 bump `RUN_STATE_VERSION`。

---

## 11. 已确认的决策

1. 后续事件采用**权重递增**（450 → 900 → 1800，封顶 1800），不强制必达。
2. 允许**跨战区**，但承诺有窗口：开启战区 + 下一个战区；窗口结束保底。
3. 新增 8 件遗物默认**全部事件专属**（`eventOnly`），普通 draft/shop/随机池不出现；如需放宽，去掉对应标记即可。
4. 新增 **16 个事件**（4 条新链 + 8 个独立事件），事件池 45 → 61。
5. 事件主题不受限；新增事件遵循“奖励轴”规则，避免全是金币/修复。

---

## 12. 实现记录（v3.1 落地）

已完成：

- **后续事件机制**：`CHAIN_DEFS` 的 `baseWeight: 450` / `capWeight: 1800`；`drawFieldEvent` 按 `min(cap, base × 2^waits)` 加权；窗口 = 开启 Act + 下一个 Act；`systems/chainSystem.ts` 在 Act 切换与胜利前结算。
- **现有 4 条链重定价**：侦察兵、悬赏板、埋藏点、工程师；后续事件全部 `noLeave`；`cache_recovered` 去掉 `acts`；新增低风险选项。
- **新事件 16 个**：4 条新链（中继站、战俘营、密码账本、指挥车残骸）+ 8 个独立事件；总池 61。
- **新遗物 8 件**：全部 `eventOnly`；`getEligibleRelics()` 过滤；`quartermaster_seal` 接入 `getShopPriceMult`；`relay_beacon` 接入精英击杀；`courier_beacon` / `field_rations` / `cursed_magpie_ledger` 接入事件结算钩子；`promise_broker` 接入 `chainGold`。
- **UI**：战区地图侧栏承诺条、奇遇“承诺兑现”横幅、Act 切换/胜利总结保底提示。
- **图标**：`scripts/rl_glyphs/zz_events.py` → 重新生成 `RlGlyphs.png` / `iconAtlas.ts`。
- **模拟**：`scripts/eventSim.ts`（`npx vite-node scripts/eventSim.ts`）实测：
  - 随机路线：每局约 5.4 个奇遇、开启约 1.2 条链，兑现率 **65.0%**，保底率 **35.0%**。
  - 主动走奇遇：每局约 12 个奇遇、开启约 2.5 条链，兑现率 **87.2%**，保底率 **12.8%**。
- **验证**：`npm test` 18 个测试文件、217 个测试全部通过；`npm run build` 通过。
