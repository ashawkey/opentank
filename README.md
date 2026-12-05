<p align="center">
  <img src="public/assets/map/Title.JPG" alt="决战坦克 标题画面" width="520" />
</p>

<h1 align="center">决战坦克 · Web Remake</h1>

<p align="center">
  <a href="https://me.kiui.moe/opentank/">在线游玩（Web）</a> ·
  <a href="https://github.com/ashawkey/opentank/releases">桌面版下载（Releases）</a>
</p>

---

## 项目简介

用 **TypeScript + HTML5 Canvas** 从零重写的《决战坦克 v1.2.2》，目标是在浏览器与桌面端尽可能 1:1 还原原版 `Tank.exe` 的手感、数值与行为，并在此基础上提供在线双人 P2P 联机、Mod 系统与内置肉鸽玩法《铁血轮回 / Iron Protocol》。

## 功能特性

### 原版还原

- 直接解析原作 `Stage.dat` 官方战役，保留关卡、敌军配置、隐藏宝物与结算流程
- 按原版查表还原全部难度、武器、敌方坦克、宝物与 AI 行为节奏
- 640×480 经典画布、固定步长确定性仿真（Delphi 兼容 LCG）

### 现代增强

- **在线双人 P2P**：无服务器 WebRTC 直连 + 帧同步与一致性哈希校验
- **内置肉鸽《铁血轮回 / Iron Protocol》**：多幕分支路线图、可解锁底盘与主/副武器换装、遗物构筑、奇遇事件、宝库变体与多阶段首领，支持单人、本地双人、在线双人与自定义种子
- **Mod 系统**：同步 Hook 覆盖关卡生成、Tick、战斗、掉落、存档与渲染等生命周期，支持自定义战役与隔离存档状态（详见 [docs/mod-system.md](docs/mod-system.md)）
- **桌面版（Tauri）**：支持从可执行文件旁的 `mods/` 目录加载外部 Mod

## 快速开始

需要 **Node.js 20+** 与 npm（桌面版构建另需 Rust 工具链，Windows 需 WebView2）。

```bash
npm install
npm run dev
```

| 命令 | 说明 |
| :--- | :--- |
| `npm run dev` | 启动 Vite 开发服务器（默认 <http://localhost:5173>） |
| `npm test` | 运行 Vitest 测试套件 |
| `npm run build` | 类型检查并构建静态产物到 `dist/` |
| `npm run preview` | 预览生产构建 |
| `npm run tauri:dev` | 启动 Tauri 桌面版开发模式 |
| `npm run tauri:build` | 构建 Tauri 桌面版 |

## 在线联机

采用无服务器 WebRTC P2P，通过聊天软件交换联机码即可连接：

1. 双方进入 **在线联机**，P1 点击 **创建房间** 并发送 `T1:` 邀请码给 P2
2. P2 粘贴邀请码，将生成的 `T2:` 回复码发回 P1
3. P1 粘贴回复码建立连接后，由房主在大厅配置并开始游戏

> 双方需使用相同版本、相同关卡包与相同 Mod 加载顺序；严格 NAT / 防火墙环境可能无法直连。

## 存档与数据

存档、高分榜、设置与 Mod 状态保存在浏览器 `localStorage`（桌面版保存在本地 WebView2 数据目录），可在暂停菜单 → **Save / Load** 中手动存取或导入/导出备份。

## 致谢

**《决战坦克 v1.2.2》由 [Leonardo Liang](mailto:Leonardo263090@21cn.com) 设计并开发。**
本仓库为非官方粉丝复刻项目，游戏玩法、美术、音效、关卡数据与标题画面均来自原作，版权归 **Leonardo Liang** 所有。
除另有说明外，本项目源代码采用 [MIT License](LICENSE) 发布。
