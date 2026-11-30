# Mod（插件）系统开发文档

本文档说明 `tank-122-web` 当前已实现的 **Hook（钩子）系统** 与 **Mod 状态持久化机制**，面向希望扩展游戏玩法、数值、地图、掉落与自定义渲染的开发者。

---

## 1. 设计原则

1. **零开销快路径（Zero-Overhead Fast Path）**
   引擎在触发任何 Hook 前都会先检查 `engine.hooks.has(name)`。未注册监听器时不会分配上下文对象，确保原版玩法的 1:1 还原度与性能不受影响。
2. **确定性执行（Deterministic Execution）**
   所有 Hook 严格按照 `(priority ASC, insertionOrder ASC)` 同步执行，保证在 50Hz 固定步长与帧同步联机（`LockstepSession`）下所有客户端行为完全一致。
3. **状态隔离与可回滚（Namespaced State）**
   每个 Mod 通过独立的 `modId` 读写 `engine.modData`，自动随存档（`SaveSlotData`）、重开关卡快照（`stageStartSnapshot`）和联机一致性校验（`computeSyncHash()`）联动。

---

## 2. 核心文件结构

| 文件 | 职责 |
| :--- | :--- |
| `src/mods/hooks.ts` | `HookRegistry` 实现与 35 个 Hook 上下文类型定义（`EngineHookMap`） |
| `src/mods/index.ts` | Mod 模块统一导出入口 |
| `src/mods/modHost.ts` | `ModHost`：Mod 注册、启用/禁用、依赖、加载顺序、UI Overlay 与战役注册（`api.registerBattle`） |
| `src/mods/externalMods.ts` | 桌面版外部 Mod 加载：扫描 `mods/`、校验 `manifest.json`、导入入口模块 |
| `src-tauri/src/lib.rs` | 桌面版 `list_mods` 命令与 `tankmod://` 文件协议 |
| `src/engine/gameEngine.ts` | 挂载 `engine.hooks`、`engine.modData`，在仿真各生命周期触发 Hook |
| `src/render/renderer.ts` | 在 Canvas 渲染管线触发 `afterRenderPlayfield` 与 `afterRenderHud` |
| `src/mods/__tests__/hooks.test.ts` | Hook 系统与 Roguelike 场景的单元测试 |

---

## 3. `HookRegistry` API

每个 `GameEngine` 实例都暴露了 `engine.hooks: HookRegistry`。

```ts
// 订阅 Hook（返回取消订阅函数）
const unsubscribe = engine.hooks.on(
  'beforeTankDamage',
  (ctx) => {
    if (ctx.attackerTeam === 1) {
      ctx.damage *= 2;
    }
  },
  {
    priority: 0,       // 可选，默认 0；数值越小越先执行，同优先级按注册顺序执行
    owner: 'my-mod',   // 可选，用于卸载 Mod 时一键清理该 Mod 注册的所有 Hook
  }
);

// 取消单个订阅
unsubscribe();

// 按 handler 取消
engine.hooks.off('beforeTankDamage', handler);

// 卸载整个 Mod 的所有 Hook
engine.hooks.unregisterByOwner('my-mod');

// 查询状态
engine.hooks.has('beforeTankDamage');   // boolean
engine.hooks.count('beforeTankDamage'); // number

// 清空全部 Hook
engine.hooks.clear();
```

> **提示**：在 `emit` 执行期间调用 `unsubscribe()` 或 `on()` 是安全的，内部会对当前监听器列表做快照遍历。

---

## 4. 完整 Hook 参考手册

### 4.1 关卡与状态机

| Hook 名称 | 触发时机 | 关键上下文字段 | 可修改 / 拦截 |
| :--- | :--- | :--- | :--- |
| `beforeStageGenerate` | `beginStage()` 准备加载或生成关卡前 | `engine`, `stageIndex`, `stageNumber`, `difficulty`, `isRandomStage`, `stage` | 将 `ctx.stage` 赋值为自定义 `StageData` 即可跳过原版关卡加载/生成 |
| `afterStageLoad` | `startLoadedStage()` 加载完地图、敌军池和玩家坦克后，切入 `stage_intro` 前 | `engine`, `stage`, `isRandomStage` | 可直接修改 `engine.map`、`engine.enemyPool`、`engine.enemyAppearMax`、`engine.enemySpawnTimerMs` |
| `beforeStageAdvance` | `stage_score` 胜利结算结束、即将进入下一关时（每次结算仅触发一次） | `engine`, `won`, `nextStageIndex`, `nextStageNumber`, `cancel` | 设 `ctx.cancel = true` 可挂起自动进下一关（例如弹出商店 UI），完成后调用 `engine.advanceToNextStage()` 恢复 |
| `onStateChange` | `engine.state` 切换后 | `engine`, `prevState`, `nextState` | 只读通知（如监听进入 `playing`、`game_over`、`title`） |

### 4.2 仿真主循环

| Hook 名称 | 触发时机 | 关键上下文字段 | 可修改 / 拦截 |
| :--- | :--- | :--- | :--- |
| `beforeTick` | `stepFixedTick()` 处于 `playing` / `stage_out` 状态时的帧首 | `engine`, `dt` (20ms), `p1Input`, `p2Input` | 可运行每帧逻辑（计时器、毒圈、光环） |
| `afterTick` | `stepFixedTick()` 更新并清理所有死亡实体后、胜负判定前 | `engine`, `dt`, `p1Input`, `p2Input` | 可做帧尾状态同步、自定义胜负辅助逻辑 |

### 4.3 坦克出生与数值管线

| Hook 名称 | 触发时机 | 关键上下文字段 | 可修改 / 拦截 |
| :--- | :--- | :--- | :--- |
| `onTankSpawn` | 玩家坦克或敌军坦克生成并加入 `engine.tanks` 后 | `engine`, `tank`, `isPlayer`, `playerProfile?` | 可直接修改 `tank.armor`、`tank.maxArmor`、`tank.specialWeapon`、`tank.specialAmmo`、`tank.auxItem`、`tank.isRed` 等 |
| `computeTankMovementStats` | 25Hz 控制帧计算加速/减速/转向速度时 | `engine`, `tank`, `maxSpeed`, `accel` | 可乘算/加算修改 `ctx.maxSpeed` 和 `ctx.accel`（最终自动取整并下限保护） |
| `computeEnemyAiParams` | 原版敌军 AI 每个 25Hz 控制帧读取难度参数前 | `engine`, `tank`, `aiDecisionPeriod`, `fireDelayBonus` | 可按战区 / 光环调整单辆敌车的决策与开火节奏（`aiDecisionPeriod` 下限 4） |
| `computeFireStats` | `tryFireWeapon()` 发射子弹前（非地雷武器） | `engine`, `tank`, `weapon`, `maxSlots`, `slotCost`, `cooldownDelta`, `bulletLife`, `bulletSpeed`, `bulletAccel`, `bulletMaxSpeed`, `bulletLifetimeMs`, `consumeAmmo`, `cancel` | 可修改射速冷却、子弹耐久/速度/射程、弹槽上限、免耗弹，或设 `ctx.cancel = true` 禁止开火 |

### 4.4 战斗、伤害与击杀

| Hook 名称 | 触发时机 | 关键上下文字段 | 可修改 / 拦截 |
| :--- | :--- | :--- | :--- |
| `beforeTankDamage` | `damageTank()` 扣血前 | `engine`, `tank`, `damage`, `attackerTeam`, `attackerId`, `skipGroundSideEffects`, `cancel` | 可修改 `ctx.damage`（暴击/减伤）、`ctx.skipGroundSideEffects`，或设 `ctx.cancel = true` 免疫伤害 |
| `afterTankDamage` | `damageTank()` 结算扣血/击杀后 | `engine`, `tank`, `damage`, `attackerTeam`, `attackerId`, `killed` | 适合实现吸血、反伤、受击触发特效 |
| `onTankKilled` | 任意坦克死亡时（包括普通击杀和炸弹/无敌基地秒杀） | `engine`, `tank`, `attackerTeam`, `attackerId`, `directKill` | 适合实现击杀掉金币、亡语爆炸、任务计数 |
| `onBulletBlocked` | 月之护盾（`getShieldRect`）挡住一发炮弹时（引擎随后仍会销毁该炮弹） | `engine`, `bullet`, `tank` | 适合实现“格挡但仍生效”的命中效果（如 Iron Protocol 冰霜弹的寒冷无视月之护盾） |

### 4.5 掉落与道具（Cookie）

| Hook 名称 | 触发时机 | 关键上下文字段 | 可修改 / 拦截 |
| :--- | :--- | :--- | :--- |
| `beforeEnemyDrop` | 红坦克死亡掷出原版掉落道具后、实际生成前 | `engine`, `enemy`, `cookieType`, `lifeMs`, `cancel` | 可改写 `ctx.cookieType`、`ctx.lifeMs`，或设 `ctx.cancel = true` / `ctx.cookieType = null` 取消原版掉落 |
| `beforeCookieSpawn` | `spawnCookieAt()` 生成任意道具前（敌军掉落、受击剥落的强化/核心、隐藏宝物、Mod 生成） | `engine`, `x`, `y`, `cookieType`, `lifeMs`, `cancel` | 可改写 `ctx.cookieType`、`ctx.lifeMs`，或设 `ctx.cancel = true` 不生成；适合把 Mod 玩法中无意义的道具统一过滤 |
| `beforeCookiePickup` | `applyCookieEffect()` 执行原版道具效果前 | `engine`, `tank`, `cookie`, `cancel` | 设 `ctx.cancel = true` 可完全拦截并替换为自定义效果 |
| `afterCookiePickup` | `applyCookieEffect()` 执行完原版道具效果后 | `engine`, `tank`, `cookie` | 适合实现“拾取道具触发额外增益”的遗物联动 |

### 4.6 存档与渲染

| Hook 名称 | 触发时机 | 关键上下文字段 | 可修改 / 拦截 |
| :--- | :--- | :--- | :--- |
| `onExportSave` | `exportSaveSlot()` 构造完 `SaveSlotData` 后 | `engine`, `slot` | 可向 `slot.modData` 补充或转换存档字段 |
| `onLoadSave` | `loadSaveSlot()` 恢复完 `players` 与 `modData` 后、`beginStage()` 前 | `engine`, `slot` | 可执行 Mod 存档版本迁移或重建运行时缓存 |
| `afterRenderPlayfield` | `Renderer` 绘制完战场地图与所有实体后 | `engine`, `ctx` (`CanvasRenderingContext2D`), `renderer` | 可绘制 Boss 血条、范围提示、自定义粒子 |
| `resolveTankSprite` | `Renderer` 绘制每辆坦克本体前（仅渲染） | `engine`, `tank`, `row`, `sheet`, `index`, `alpha` | 可替换贴图表与格子（如 `RlTank.png` 新敌车外形）或调整透明度（隐形）；不得修改仿真状态 |
| `resolveBulletSprite` | `Renderer` 绘制每发炮弹前（仅渲染） | `engine`, `bullet`, `sheet`, `index` | 可替换炮弹贴图表与帧（如 `RlBullet.png` 冰霜弹）；不得修改仿真状态 |
| `afterRenderHud` | `Renderer` 绘制完原版 HUD 后（`playing` / `stage_out` 状态） | `engine`, `ctx`, `renderer` | 可绘制金币、遗物图标、层数等自定义 HUD |

---

## 5. Mod 状态存储与引擎辅助 API

### 5.1 持久化状态：`engine.modData`

不要把局内玩法状态只保存在闭包变量里，请优先存入 `engine.modData`：

```ts
interface RoguelikeState {
  gold: number;
  speedBonusPct: number;
  relics: string[];
}

// 读取或懒初始化状态
const state = engine.getModData<RoguelikeState>('roguelike-mod', () => ({
  gold: 0,
  speedBonusPct: 0,
  relics: [],
}));

state.gold += 30;
```

使用 `engine.modData` 会自动获得以下能力：
* **存档/读档**：`exportSaveSlot()` 自动深拷贝保存到 `SaveSlotData.modData`，`loadSaveSlot()` 自动恢复。
* **重开关卡（Restart Stage）**：`beginStage()` 会对 `modData` 拍快照，点击重开关卡时自动回滚到本关开始前的状态。
* **联机一致性检测**：`computeSyncHash()` 会在 `modData` 非空时按键名排序序列化并混入校验哈希；当 `modData` 为空时完全不改变原版哈希。

### 5.2 面向 Mod 开放的引擎方法

* `engine.advanceToNextStage()`：当使用 `beforeStageAdvance` 挂起过关跳转后，调用此方法进入下一关。
* `engine.spawnFloatingText(text, x, y, font, payload?)`：在战场上生成飘字（如 `+30G`、`CRIT!`）。
* `engine.playSfx(name)`：播放已加载的音效（如 `'GetCookie'`、`'Reware'`、`'UpRest'`）。
* `engine.spawnCookieAt(x, y, cookieType, lifeMs?)`：在指定位置生成道具。
* `engine.scoringEnabled`：原版积分系统开关（击杀/道具/连击积分、结算奖励分、积分奖命）。每次载入关卡重置为 `true`，自带经济系统的 Mod 可在 `afterStageLoad` 中设为 `false`。
* `engine.removeFlag()`：移除本关的基地旗帜（无基地竞技场）。被移除的旗帜不绘制、不阻挡、不可被击中/加固，也不再作为失败条件；下一关载入时自动恢复。
* `engine.rng`：确定性随机数生成器（`DelphiRng`），请使用 `engine.rng.random(n)`。

---

## 6. 实战示例：基于当前 Hook 编写一个 Roguelike 模块

```ts
import { GameEngine } from '../engine/gameEngine';

const MOD_ID = 'roguelike-demo';

interface RogueState {
  gold: number;
  hasteLevel: number;
}

export function attachRoguelikeMod(
  engine: GameEngine,
  openShopUi: (state: RogueState, onClose: () => void) => void
): () => void {
  const opts = { owner: MOD_ID };

  // 1. 击杀敌人获得金币并弹出飘字
  engine.hooks.on('onTankKilled', (ctx) => {
    if (ctx.tank.isPlayer) return;
    const state = engine.getModData<RogueState>(MOD_ID, () => ({
      gold: 0,
      hasteLevel: 0,
    }));
    const reward = ctx.tank.isRed ? 30 : 10;
    state.gold += reward;
    engine.spawnFloatingText(`+${reward}G`, ctx.tank.x, ctx.tank.y - 8, 'Text2');
  }, opts);

  // 2. 根据已购强化提升玩家移速与射速
  engine.hooks.on('computeTankMovementStats', (ctx) => {
    if (!ctx.tank.isPlayer) return;
    const state = engine.getModData<RogueState>(MOD_ID, () => ({
      gold: 0,
      hasteLevel: 0,
    }));
    ctx.maxSpeed = Math.trunc(ctx.maxSpeed * (1 + state.hasteLevel * 0.15));
  }, opts);

  engine.hooks.on('computeFireStats', (ctx) => {
    if (!ctx.tank.isPlayer) return;
    const state = engine.getModData<RogueState>(MOD_ID, () => ({
      gold: 0,
      hasteLevel: 0,
    }));
    ctx.cooldownDelta = Math.max(
      60,
      Math.trunc(ctx.cooldownDelta * Math.pow(0.85, state.hasteLevel))
    );
  }, opts);

  // 3. 过关结算后挂起跳转，打开商店 UI；关闭商店后继续进下一关
  engine.hooks.on('beforeStageAdvance', (ctx) => {
    ctx.cancel = true;
    const state = engine.getModData<RogueState>(MOD_ID, () => ({
      gold: 0,
      hasteLevel: 0,
    }));
    openShopUi(state, () => {
      engine.advanceToNextStage();
    });
  }, opts);

  // 4. 在 HUD 上绘制当前金币数
  engine.hooks.on('afterRenderHud', ({ ctx, renderer }) => {
    const state = engine.modData[MOD_ID] as RogueState | undefined;
    if (!state) return;
    renderer.drawBitmapText(`GOLD:${state.gold}`, 12, 456, 'Text2');
    ctx.save();
    ctx.restore();
  }, opts);

  // 返回卸载函数
  return () => {
    engine.hooks.unregisterByOwner(MOD_ID);
  };
}
```

---

## 7. Mod 分发与加载

| 版本 | 可用 Mod |
| :--- | :--- |
| Web 版 | 仅内置 Mod（`src/mods/builtin/`，随构建打包，在 `main.ts` 中 `modHost.register()`） |
| 桌面版（Tauri） | 内置 Mod + 可执行文件同目录下 `mods/` 文件夹中的外部 Mod（启动时自动扫描） |

### 7.1 外部 Mod 目录格式（桌面版）

```text
Tank.exe
mods/
└── my-mod/                 # 任意文件夹名；按文件夹名排序作为初始加载顺序
    ├── manifest.json       # 必需
    ├── index.js            # 入口 ES Module（可通过 manifest.main 修改）
    └── lib/util.js         # 可选：入口通过相对路径 import './lib/util.js'
```

`manifest.json`：

```json
{
  "id": "my-mod",
  "name": { "en": "My Mod", "zh": "我的模组" },
  "version": "1.0.0",
  "author": "you",
  "description": "Optional, string or { \"en\", \"zh\" }",
  "dependencies": [],
  "main": "index.js"
}
```

* `id`（必需）：字母、数字、`.`、`_`、`-`，不可与其他 Mod 重复。
* `name`、`version`（必需）；`author`、`description`、`dependencies`（可选）。
* `main`（可选，默认 `index.js`）：Mod 文件夹内的 `.js` / `.mjs` 相对路径，不允许 `..`。

入口模块默认导出 `setup`（也可直接导出函数），manifest 以 `manifest.json` 为准：

```js
export default {
  setup(api) {
    api.on('onTankKilled', (ctx) => { /* ... */ });
    return () => { /* 可选：禁用时清理 */ };
  },
};
```

外部 Mod 是浏览器原生 ES Module（不经过 Vite/TypeScript 编译），只能通过 `api` / `api.engine` 访问游戏，不能 `import` 游戏源码；多文件之间用相对路径互相 `import`，图片等资源可用 `new URL('./icon.png', import.meta.url)` 引用。
文件通过 `tankmod://` 协议（Windows 为 `http://tankmod.localhost/`）只读提供，范围限定在 `mods/` 内。
`manifest.json` 无效、入口加载失败或 `id` 重复的 Mod 会被跳过，错误显示在 Mod 管理界面顶部。新增/修改 Mod 后需重启游戏。

### 7.2 地图包 Mod（替代旧版「导入 .dat」）

游戏不再直接导入 `.dat` 文件。原版 `Stage.dat` / MapEditor 地图包请做成 Mod：

```text
mods/my-maps/
├── manifest.json     # { "id": "my-maps", "name": "My Maps", "version": "1.0.0" }
├── index.js
└── MyPack.dat
```

```js
// 顶层 await：模块加载完成时数据已就绪，setup 保持同步（setup 不支持 async）
const buffer = await (await fetch(new URL('./MyPack.dat', import.meta.url))).arrayBuffer();

export default {
  setup(api) {
    api.registerBattle({
      id: 'pack',                                  // 实际战役 id 为 "my-maps:pack"
      name: { en: 'My Pack', zh: '我的地图包' },
      description: 'Optional',
      stages: api.parseStageDat(buffer),           // 首条记录标题以 "Splash" 开头时作为演示关
    });
  },
};
```

* `api.parseStageDat(buffer)`：解析原版格式关卡文件，返回 `StageData[]`（也可自行构造 `StageData` 实现程序化地图包）。
* `api.registerBattle(def)`：注册一个 `campaign` 战役，出现在「新游戏」「战役」「联机」的战役列表中；返回 `"<modId>:<id>"`，存档按此 id 关联。禁用 Mod 时自动移除。
* 联机时，该战役要求双方安装同版本的此 Mod（与内置 Roguelike 相同的校验）。

---

## 8. 确定性与联机开发规范

如果你的 Mod 需要兼容双人联机（`LockstepSession`），请务必遵守：

1. **禁止使用非确定性随机源**：所有随机逻辑必须使用 `engine.rng.random(n)`，禁止使用 `Math.random()`。
2. **禁止依赖墙钟时间**：所有冷却/计时必须累加仿真 `dt`（20ms）或 `engine.tickCount`，禁止使用 `Date.now()` / `performance.now()` 影响玩法逻辑。
3. **保持 `modData` 可 JSON 序列化**：不要在 `engine.modData` 中存放函数、`Map`、`Set` 或循环引用对象。

---

## 9. 当前状态与后续演进路线

* **已完成（Phase 1 - Hook 基础层）**
  * `HookRegistry` 确定性事件与管线钩子
  * 35 个覆盖关卡、仿真、数值、战斗、掉落、存档与渲染的 Hook 点
  * `engine.modData` 持久化、重开关卡回滚与帧同步哈希集成
  * `ModHost` 启用/禁用/依赖/加载顺序管理，桌面版 `mods/` + `manifest.json` 外部 Mod 加载
* **规划中（后续阶段）**
  * **数据注册表（Registries）**：将武器、敌人原型、战役模式、资源与多语言文案数据化可注册
  * **UI Overlay 扩展槽**：为商店/天赋树等 DOM 界面提供统一的 Shadow DOM 挂载与暂停焦点管理
  * **联机 Mod Actions & 社区分发**：自定义动作进入帧同步包、社区工坊列表
