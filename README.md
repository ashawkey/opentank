<p align="center">
  <img src="public/assets/map/Title.JPG" alt="决战坦克 v1.2.2 标题画面" width="520" />
</p>

<h1 align="center">决战坦克 v1.2.2 · Web Remake</h1>

---

## 项目简介

这是一个用 **TypeScript + HTML5 Canvas** 从零重写的《决战坦克 v1.2.2》，目标是在浏览器中尽可能 1:1 还原原版 `Tank.exe` 的手感、数值与行为：

- 640×480 画布、16px 瓦片、40×30 可玩区域
- 50Hz 固定步长仿真，坦克控制与 AI 以 25Hz 运行
- 基于反编译常量还原的武器、敌人、宝物、难度与 AI 节奏
- 使用确定性 RNG（Delphi 兼容 LCG），支持帧同步联机与一致性校验

在还原原版之外，还提供了在线联机、Mod 系统以及内置肉鸽玩法《铁血轮回 / Iron Protocol》。

## 功能特性

### 原版还原

- **51 关官方战役**：直接解析原作 `Stage.dat`，保留关卡、敌军配置、隐藏宝物与 StageScore 结算
- **6 种难度**：Very Easy / Easy / Normal / Hard / Evil / Hell
- **6 种武器**：普通、连发、火焰、穿甲、爆破、地雷
- **24 种敌方坦克**：装甲、速度、火力、辅助道具与掉落均按原版查表
- **25 种宝物**：含两处隐藏宝物，以及原作的红/橙/黄火焰、月盾、海忆等机制
- **原版细节**：AI 索敌基地概率、敌人登场延迟、续关奖励、加命分数阈值、Leonardo 彩蛋等

### 现代增强

- **本地双人合作**：同一键盘双人，或使用手柄
- **在线双人 P2P**：WebRTC 直连 + 帧同步 + 同步哈希校验，无需服务器
- **存档系统**：6 个手动存档位 + 自动存档 + 联机自动存档，支持存档导出/导入
- **无尽随机模式**：34 张程序化地图模板、连通性修复与反挂机设计
- **关卡选择 / 导入**：可导入原版 `.dat` 关卡包
- **中英文界面**：设置中随时切换
- **高分榜、演示模式、全屏、FPS 显示**
- **桌面版**：Tauri 打包，支持从可执行文件旁加载外部 Mod

### 内置大型 Mod：《铁血轮回 / Iron Protocol》

- 三幕 × 12 层分支路线图
- 9 款坦克底盘、可换装主/副武器
- 100+ 件遗物、精英词缀、45 个奇遇事件
- 6 种宝库变体、8 名多阶段战区首领
- 支持单人、本地双人与在线双人

## 快速开始

需要 **Node.js 20+**（推荐 LTS）与 npm。

```bash
npm install
npm run dev
```

打开终端提示的地址（默认 <http://localhost:5173>）即可游玩。`npm run build` 产出的 `dist/` 为纯静态资源，可部署到任意静态托管服务。

| 命令 | 说明 |
| :--- | :--- |
| `npm run dev` | 启动 Vite 开发服务器 |
| `npm test` | 运行 Vitest 测试（引擎还原度、确定性、地图生成、Mod、联机协议等） |
| `npm run build` | TypeScript 类型检查并构建生产包到 `dist/` |
| `npm run preview` | 预览生产构建 |

## 操作说明

### 玩家 1（P1）

| 操作 | 按键 |
| :--- | :--- |
| 移动 | `W` `A` `S` `D` |
| 普通射击 | `U`（别名 `J` / `Space`） |
| 加强射击 | `I`（别名 `K`） |
| 加入游戏 | `1` |

### 玩家 2（P2）

| 操作 | 按键 |
| :--- | :--- |
| 移动 | `↑` `↓` `←` `→` |
| 普通射击 | `小键盘 4`（别名 `小键盘 1` / `Enter`） |
| 加强射击 | `小键盘 5`（别名 `小键盘 2` / `右 Shift`） |
| 加入游戏 | `2` / `小键盘 0` |

### 系统快捷键

| 按键 | 功能 |
| :--- | :--- |
| `Esc` | 暂停菜单 |
| `F1` | 游戏帮助 |
| `F4` | 切换全屏 |
| `F5` | 显示/隐藏帧率 |
| `F9` | 设置 |

> 也支持手柄。在线联机时，双方均使用标准 P1 按键（WASD + U / I / J / Space）。

## 游戏模式

- **官方战役**：原作 51 关经典流程，可选 1P / 2P 与六档难度
- **无尽随机**：程序化生成无限战场，模板覆盖壁垒、迷宫、网格、要塞、河流、漏斗、印章、杂项等风格
- **铁血轮回**：内置 Roguelike 战役，按路线图逐层推进
- **关卡选择**：自由挑战已解锁关卡，或导入原版 `.dat` 关卡包
- **演示 / 高分榜**：标题菜单中的 Demo Play 与 High Scores

## 在线联机

联机采用 **无服务器 WebRTC P2P**，通过聊天软件手动交换联机码即可：

1. 双方打开游戏，进入 **在线联机**
2. P1 点击 **创建房间**，复制 `T1:` 开头的邀请码发给 P2
3. P2 粘贴邀请码，生成 `T2:` 开头的回复码并发回 P1
4. P1 粘贴回复码并建立连接
5. 在大厅设置输入延迟、选择战役后，由房主开始游戏

注意事项：

- 双方需要使用相同版本的游戏、相同关卡包与相同 Mod 加载顺序
- 严格 NAT / 防火墙环境可能无法直连
- 联机模式使用锁步仿真（Lockstep），网络波动时会尝试自动恢复连接

## 存档与数据

- 存档保存在浏览器 `localStorage` 中，包括 6 个手动槽位、自动存档与联机自动存档
- 暂停菜单 → **Save / Load** 可保存、读取、导出、导入存档
- 清除浏览器站点数据会同时清除存档，重要进度建议导出备份
- 高分榜、设置与 Mod 状态同样保存在本地

## Mod 系统

项目内置完整的同步 Hook 系统：

- **19 个 Hook 点**，覆盖关卡生成、Tick、战斗、掉落、存档、渲染等生命周期
- Mod 状态隔离在 `engine.modData`，自动随存档、重开关卡快照和联机同步哈希联动
- Mod 可通过 `api.registerBattle` 注册自定义战役
- 未注册监听器时走零分配快路径，不影响原版性能与确定性

完整 Hook 参考、外部 Mod 目录格式与示例见 **[docs/mod-system.md](docs/mod-system.md)**。

Web 版仅包含内置 Mod；桌面版会扫描可执行文件旁的 `mods/<folder>/manifest.json` 并加载 `index.js` 入口。

## 技术架构

| 模块 | 说明 |
| :--- | :--- |
| `src/engine/` | 50Hz 确定性仿真、实体、瓦片地图、Delphi 兼容 RNG、同步哈希 |
| `src/data/` | `Stage.dat` 解析、程序化地图生成、战役/关卡提供者 |
| `src/render/` | 640×480 Canvas 渲染、精灵图集、位图字体、HUD |
| `src/input/` | 键盘与手柄输入轮询 |
| `src/net/` | WebRTC 传输、二进制输入包、锁步会话与断线恢复 |
| `src/mods/` | Hook 注册表、ModHost、内置《铁血轮回》与外部 Mod 加载 |
| `src/main.ts` | 界面、菜单、弹窗、存档、联机大厅与主循环 |

核心约束：

- 引擎内禁止使用 `Math.random()` / `Date.now()`，统一使用 `engine.rng` 与 `tickCount`
- `computeSyncHash()` 使用 32 位 FNV-1a 校验，联机双方逐帧比对
- 与原版相关的数值改动必须通过 `fidelity.test.ts` 与 `determinism.test.ts` 验证

## 项目结构

```text
web-remake/
├── index.html                 # Canvas 与全部 HTML 菜单/弹窗
├── public/assets/             # 原作素材、Stage.dat、音频与精灵图
├── docs/mod-system.md         # Mod / Hook 开发文档
├── src/
│   ├── main.ts                # 应用入口、菜单、存档、联机大厅
│   ├── engine/                # 确定性游戏引擎
│   ├── data/                  # 关卡解析与随机地图
│   ├── render/                # Canvas 渲染器
│   ├── input/                 # 键盘 / 手柄输入
│   ├── net/                   # 联机协议与 WebRTC
│   ├── mods/                  # Hook 系统与内置 Mod
│   └── i18n.ts                # 中英文文案
├── src-tauri/                 # Tauri 桌面版
└── scripts/                   # Roguelike 图标生成脚本
```

## 测试与构建

```bash
npm test
npm run build
```

测试覆盖：

- `fidelity.test.ts`：对照原版反编译偏移的 1:1 还原度
- `determinism.test.ts`：固定步长与锁步同步哈希
- `randomMapGenerator.test.ts`：地图合法性与多样性
- `hooks.test.ts` / `modHost.test.ts` / `roguelike*.test.ts`：Mod 与肉鸽内容
- `net.test.ts`：联机协议与输入包

GitHub Actions 在发布 Release 或手动触发时运行测试并构建，随后部署到 GitHub Pages（见 `.github/workflows/deploy.yml`）。

## 桌面版（Tauri）

需要 Rust 工具链与对应平台依赖（Windows 需 WebView2）。

```bash
npm run tauri:dev     # 开发模式
npm run tauri:build   # 构建桌面版
```

桌面版额外支持从程序旁的 `mods/` 目录加载外部 Mod；Web 版出于安全限制不加载本地文件。


## 致谢

**《决战坦克 v1.2.2》由 Leonardo Liang 设计并开发。**
本仓库是非官方粉丝复刻项目，游戏玩法、美术、音效、关卡数据与标题画面均来自原作。
《决战坦克》及其美术、音效、关卡数据等原作素材版权归 **Leonardo Liang** 所有。
除另有说明外，本项目源代码采用 [MIT License](LICENSE) 发布。

