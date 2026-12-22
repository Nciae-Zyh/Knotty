<div align="center">

# Knotty · 结绳记事

### 面向 AI 编程 Agent 的桌面触感结绳与双向 MCP 编排控制台

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![macOS 14+ Native](https://img.shields.io/badge/macOS_14%2B-Native_SwiftUI_%2B_SwiftTerm-000000?logo=apple&logoColor=white)](#平台支持矩阵)
[![Electron Cross-Platform](https://img.shields.io/badge/Linux_%2F_Windows-Electron_Desktop-47848F?logo=electron&logoColor=white)](#平台支持矩阵)
[![MCP Protocol](https://img.shields.io/badge/MCP-stdio_%26_Streamable_HTTP-4F6BF0)](#5-双向-mcp-server)
[![Node.js >= 22](https://img.shields.io/badge/Node.js-%3E%3D22-339933?logo=node.js&logoColor=white)](#手动快速开始)

[English](./README.md) | **简体中文**

</div>

> 灵感源自古老的「结绳计数」，**Knotty** 在屏幕边缘悬垂一条半透明编织亚麻绳，每个任务都是一枚触感清晰的绳结——深度连接本地命令行 AI Agent（`Claude Code`、`OpenAI Codex`、`Antigravity`、`Gemini CLI`）与外部 MCP 客户端，提供真实内部活动状态探测、每任务独立内嵌终端、自动会话 ID 记忆与防重复续接，以及实时双向反向控制。

![Knotty 每任务独立多窗口](./docs/screenshots/hero-multi-window.png)

---

## 一键复制给 AI Agent 自动安装

直接将下方提示词复制粘贴给 **Claude Code**、**OpenAI Codex**、**Antigravity** 或 **Cursor**，即可全自动检查依赖、克隆构建、在 macOS 上本地签名安装（零 Gatekeeper 拦截弹窗）、注册 MCP Server 并校验健康状态：

```text
请帮我在本机安装并配置 Knotty（https://github.com/Nciae-Zyh/Knotty.git）：

1. 检查环境依赖：`node`（>= 22）、`pnpm` 和 `tmux`（macOS 上同时检查 Xcode Command Line Tools / `swift`）。如有缺失请告知并协助安装。
2. 将 `https://github.com/Nciae-Zyh/Knotty.git` 克隆到 `~/Knotty`（若目录已存在则拉取更新）。
3. 在 `~/Knotty` 中运行 `pnpm install && pnpm build`。
4. 启动桌面客户端：
   - macOS：运行 `bash packages/macos/scripts/install-macos.sh`，在本地构建并 ad-hoc 签名 `/Applications/Knotty.app`（无系统未知开发者拦截弹窗），同时安装 `~/.local/bin/knotty-mcp` 与 `~/.local/bin/knotty-daemon`，并用 `open -a /Applications/Knotty.app` 启动。
   - Linux / Windows：运行 `pnpm start:desktop` 启动跨平台 Electron 桌面端。
5. 将 `knotty` MCP Server 注册到我当前使用的 AI 客户端配置中（推荐使用 Streamable HTTP `http://127.0.0.1:47891/mcp`，或使用 stdio `~/.local/bin/knotty-mcp` / `node ~/Knotty/packages/mcp-server/dist/cli.js` 并设置 `KNOTTY_DAEMON_URL=http://127.0.0.1:47891`）。
6. 请求 `curl -sS http://127.0.0.1:47891/api/health` 验证返回 `"ok": true`，最后向我汇总安装结果并提示如何按 `⌘⇧K`（或 `Ctrl+Shift+K`）打下第一个绳结。
```

---

## 核心特性与界面导览

### 1. 悬浮半透明编织亚麻绳与悬停微气泡

一条手工质感的编织亚麻绳从拉丝金属图钉垂直悬垂，底部自然垂落散丝流苏。空白透明区域自动实现鼠标穿透（Click-Through），常驻屏幕边缘却绝不打断 IDE 编码焦点。

![Knotty 悬浮编织绳与悬停微气泡](./docs/screenshots/cord-hover-bubble.png)

- **精细透明度控制（`10%–100%`）**：独立调节绳结透明度（`10%–100%`）与毛玻璃面板透明度（`30%–100%`）；支持透明度浮层滑块、悬停绳索按住 **`Option / Alt + 滚轮`** 以 `±5%` 步进实时调光并显示 HUD、菜单栏/托盘预设档位，以及 MCP `update_appearance` 工具。开启「悬停自动提亮」后，低透明度挂绳在鼠标移入时自动柔和显形。
- **磁吸贴边停靠与动态伸长**：拖动顶部金属图钉可自由移动，松手自动磁吸至屏幕左/右侧边缘；绳索随绳结增多自然拉长。
- **红绳高优编织**：标记为高优先级的任务会将珊瑚红丝线直接编入绳结——无论处于待办、执行中、已暂停、失败还是已完成状态都清晰可见，并在全部窗口中同步展示 `红绳` 微徽章。
- **信息丰富的悬停微气泡**：鼠标悬停任意绳结即可预览真实内部状态徽章、最新提问或结论摘要、已记忆的 `🔗 <8位会话ID>`、`已开窗` 标记，以及一键 **打开窗口**、**打结**、**派发** 或防重复 **续接**。

| 绳结形态 | 任务状态 | 视觉特征与交互含义 |
| --- | --- | --- |
| **实心死结** (`tight`) | `completed` | 深炭蓝紧实绳结；默认采用「打结沉底」（`settled-bottom`）沉降聚合在底部，支持底部剪刀按钮一键清理 |
| **松散活结** (`loop`) | `pending` | 开放式亚麻绳环，等待处理或派发给 Agent |
| **红绳重点** (`accent-tie`) | `priority: "high"` | 珊瑚红丝线缠绕编织，高优任务在任意状态下都一目了然 |
| **动态编织** (`weaving`) | `in_progress` | 按 Agent 真实内部活动细分为四种视觉形态：**`执行中`**（靛蓝脉动编织）、**`待你回答`**（暖琥珀脉冲光晕 + `?` 徽章）、**`已跑完`**（静止翡翠绿 `✓` 就绪徽章）、**`待命`**（静默非脉动编织） |
| **暂停活结** (`paused`) | `paused` | 琥珀色挂起状态（本地 CLI 发送 `SIGSTOP` 或向 MCP Agent 下发 `pause`），可随时恢复 |
| **松散断结** (`frayed`) | `failed` | 绯红磨损断结，点击打开独立窗口查看完整日志并重新派发 |

---

### 2. 四界面每任务独立多窗口架构

Knotty 将所有交互彻底解耦为四个彼此独立的 OS 窗口界面，多任务并行互不挤压，原生支持 Dock / 任务栏显示与 **`⌘~`** 窗口切换：

![Knotty 紧凑任务中心](./docs/screenshots/compact-task-hub.png)

1. **极简悬浮挂绳（`?view=cord`）**：贴边常驻的透明编织绳结，顶部图钉旁配备快捷 `+` 按钮。点击任意绳结直接弹出**该任务自己的独立窗口**；点击绳身或图钉开关紧凑任务中心。
2. **无限每任务独立窗口（`?view=task&taskId=<id>`）**：每个任务拥有独立可拖放/缩放的 OS 窗口（默认 `680×580`，多窗并行自动 `+28px, +28px` 级联错开），内置单窗 `📌` 置顶开关、`Esc` 快捷关闭、实时内部状态胶囊、紧凑「会话与进度记忆条」、智能防重复控制栏，以及**全高自适应内嵌终端（macOS 原生 `SwiftTerm` VT100/XTerm，Electron 实时 ANSI 抓屏）**与底部 Steer 引导栏。
3. **紧凑任务中心（`?view=workspace`，`460×600`）**：轻量清爽的多任务总览列表，每条任务保持单卡紧凑（无手风琴折叠噪音），实时显示 `已开窗` 徽章、一键关闭全部任务窗、历史对话导入抽屉、MCP 反向控制抽屉与设置页。
4. **独立新建任务窗（`?view=create`，`580×620`）**：无论任务中心是否打开，随时通过挂绳 `+`、`⌘N` 或全局热键 **`⌘⇧K`（`Ctrl+Shift+K`）**独立唤出。提交 **仅打结**（`Enter`）或 **打结并派发**（`⌘↵`）后自动关闭新建窗，并立即打开新建任务的独立窗口。

---

### 3. 真实内部活动探测、会话记忆与防重复续接

![Knotty 独立新建任务窗](./docs/screenshots/new-task-window.png)

- **真实内部 Agent 实时状态（`执行中` / `待你回答` / `已跑完` / `待命`）**：不止检测 CLI 进程是否存活，而是综合终端审批/提问控件、CLI 运行态信号、会话文件尾部增量与 MCP `report_agent_progress` 上报，精准呈现 Agent 真实工作状态：
  - **`执行中` (`Working`)** — 正在执行代码修改、工具调用或子 Agent 任务
  - **`待你回答` (`Needs Input`)** — 正在等待权限审批、人工确认或回合末尾追问（在悬停气泡、任务中心行与独立窗口提示条中直接展示 1 行提问摘要）
  - **`已跑完` (`Done`)** — 本轮执行已结束，静静等待你验收后再手动打结
  - **`待命` (`Idle`)** — 待命就绪
- **自动会话 ID 记忆与智能防重复续接**：
  - 自动捕获并持久化底层会话 ID（`Claude Code --session-id`、`OpenAI Codex` rollout JSONL、`Antigravity` 对话记录与 MCP 会话），在每任务窗展示可一键复制的 `🔗 <Agent> · <8位ID>` 与 **`解绑`** 按钮。
  - **杜绝重复开窗与重复刷 Prompt**：若对应 `tmux` 窗口仍存活则直接 **`切入终端`**；若无存活终端但已记忆会话 ID，默认提供 **`续接原对话`**（静默恢复上下文、不重发旧标题/描述），并显式提供 **`新开对话`** 按钮。
- **持久化进度轨迹记忆**：自动去重保存每个任务最近 8 条带时间戳与来源标签（**`终端`** / **`会话`** / **`MCP`**）的关键进展节点，在独立任务窗 **`进度轨迹 (N)`** 中随时展开回顾。
- **100% 生命周期解耦 `tmux` + 原生内嵌 `SwiftTerm`**：CLI 任务在常驻登录 Shell 的 `tmux` 中通过两阶段启动（交互式 CLI 启动 → `tmux paste-buffer` 安全注入完整多行 Prompt），退出 CLI 绝不关闭或标败任务，打结/删除任务也绝不杀掉你的 `tmux` 窗口。macOS 端通过独立分组视图会话（`knotty-view-*`）在每任务窗内嵌原生 `SwiftTerm` 终端。
- **按任务 Agent 启动参数条与一键历史对话导入**：选择 `Antigravity (agy)`、`OpenAI Codex`、`Claude Code`、`Gemini CLI` 或 `Antigravity 桌面端 (MCP)` 后，基于 `GET /api/agent-capabilities` 动态发现本机真实模型与能力（如 `GPT-5.4`、`Claude Sonnet 4.6`、`Gemini 2.5 Pro` 及本机自定义模型），无任何死控件——支持配置**模型**、模型感知**思考等级**、真实**权限模式**、内置**斜杠工作流**（`/swarm`、`/goal`、`/plan`、`/review`、`/security-review`）与**快捷开关**（`--search`、`--worktree`、`--sandbox`）；同时支持一键扫描并导入本机历史对话直接续接。

---

### 4. 中英双语界面（默认 English，设置与菜单栏实时切换 简体中文）

Knotty 开源默认采用 **English** 界面，并在 macOS 原生客户端与跨平台 Electron 客户端中均支持毫秒级实时切换 **简体中文**：
- 打开 **设置（Settings）** → 顶部 **Language / 语言** 分段开关（`English` | `中文`），或通过 macOS 菜单栏随时切换。
- 语言偏好自动持久化至 `~/.knotty/state.json`，经 WebSocket 实时同步到所有已打开窗口，并支持通过 MCP `update_appearance({ language: "en" | "zh-CN" })` 远程调整。

---

### 5. 双向 MCP Server

`@knotty/mcp-server` 基于官方 `@modelcontextprotocol/sdk` 构建，同时支持两种传输方式：
- **Streamable HTTP（推荐，随守护进程自动挂载）**：`http://127.0.0.1:47891/mcp`（也可通过 `pnpm start:mcp:http` 在 `47892` 独立启动）
- **Stdio**：安装 macOS 版后直接运行 `~/.local/bin/knotty-mcp`（或 `node <repo>/packages/mcp-server/dist/cli.js`）

#### 内置 21 个 MCP Tools

| 分类 | Tools |
| --- | --- |
| **任务与绳结管理 (7)** | `list_tasks`, `create_task`, `update_task`, `tie_knot`, `untie_knot`, `delete_task`, `clear_completed` |
| **历史会话导入 (2)** | `list_external_sessions`, `import_external_session` |
| **工作区与外观 (3)** | `list_workspaces`, `upsert_workspace`, `update_appearance`（透明度、停靠边缘、排布、主题、`language`、`executionMode`、`panelWidthMode`） |
| **Agent 派发与聚焦 (4)** | `list_agents`, `dispatch_task_to_agent`, `focus_task`, `control_agent` (`pause` / `resume` / `cancel` / `steer` / `change_workdir`) |
| **外部 Agent 反向控制 (5)** | `register_agent_session`, `heartbeat_agent_session`, `wait_for_command`, `ack_command`, `report_agent_progress` |

#### 内置 4 个 MCP Resources 与 2 个 MCP Prompts
- **Resources**：`knotty://tasks`、`knotty://agents`、`knotty://workspaces`、`knotty://settings`
- **Prompts**：
  - `knotty_work_next` *（可选参数 `workingDir`）* — 认领最高优先级待办绳结、在目标目录执行、流式回报进度并在完成后调用 `tie_knot`。
  - `knotty_listen_loop` *（可选参数 `agentName`、`workingDir`）* — 注册外部 MCP Agent 会话并进入 `wait_for_command` 长轮询循环，毫秒级响应桌面端发来的 `dispatch_task`、`pause`、`resume`、`steer`、`cancel` 与 `change_workdir` 指令。

---

## 手动快速开始

### 环境要求
- **Node.js** `>= 22.0.0`
- **pnpm** `>= 10`（项目锁定 `pnpm@12.18.0`）
- **tmux**（推荐安装，用于交互式两阶段 CLI 终端；未安装时自动优雅回退后台管道模式）
- **macOS 原生版额外要求**：macOS 14+ 与 Apple Swift 6 Command Line Tools（`xcode-select --install`）

### 方式一：macOS 原生 SwiftUI + SwiftTerm 一键安装（macOS 推荐）

```bash
git clone https://github.com/Nciae-Zyh/Knotty.git ~/Knotty
cd ~/Knotty
pnpm install
bash packages/macos/scripts/install-macos.sh
open -a /Applications/Knotty.app
```

安装脚本会自动完成：编译 Node 全工作区包与 Swift Release 二进制、生成 Retina `AppIcon.icns`、在本地 **ad-hoc 签名并安装至 `/Applications/Knotty.app`**（若 `/Applications` 不可写自动回退 `~/Applications/Knotty.app`）、写入 `~/.knotty/install.json` 实现 Finder/Spotlight 自动发现本地 daemon、安装 `~/.local/bin/knotty-mcp` 与 `~/.local/bin/knotty-daemon`，并在检测到 `~/.gemini/config` 时自动更新 `/knotty` 技能。

### 方式二：跨平台 Electron 桌面端（Linux / Windows / macOS）

```bash
git clone https://github.com/Nciae-Zyh/Knotty.git ~/Knotty
cd ~/Knotty
pnpm install
pnpm build
pnpm start:desktop
```

校验本地守护进程与 MCP 端点已就绪：

```bash
curl -sS http://127.0.0.1:47891/api/health
```

---

## 平台支持矩阵

| 平台 | 客户端 | 支持等级 | 特性与说明 |
| --- | --- | --- | --- |
| **macOS 14+（Apple Silicon & Intel）** | 原生 SwiftUI + AppKit (`packages/macos`) | **一等公民支持（推荐）** | 轻量本地签名 `.app`、真实 `NSVisualEffectView` 毛玻璃、`.nonactivatingPanel` 不抢焦点挂绳、每任务窗内嵌原生 `SwiftTerm` PTY 终端、全局 `⌘⇧K` 热键、Dock + `⌘~` 多窗切换、一键切入 iTerm2 / Terminal |
| **macOS / Linux / Windows** | Electron + React 19 (`packages/desktop`) | **跨平台支持** | 完整四界面每任务独立多窗口、透明点击穿透 SVG 编织绳、实时 ANSI `tmux` 抓屏（Unix/WSL）与 Windows 后台管道回退、中英双语界面、共享 `@knotty/daemon` 与 `@knotty/mcp-server` |
| **无界面 / 服务端** | Daemon + MCP (`packages/daemon`, `packages/mcp-server`) | **支持** | 本地 `127.0.0.1:47891` REST + WebSocket + Streamable HTTP `/mcp` 与 `stdio` MCP Server |

---

## MCP 客户端配置

也可以直接在 Knotty 桌面端 **Agents & MCP → MCP 接入配置** 中一键复制已自动填充本机绝对路径的 JSON。

<details>
<summary><strong>Claude Code</strong>（CLI / <code>.mcp.json</code> / <code>~/.claude.json</code>）</summary>

```bash
# Streamable HTTP（推荐，连接运行中的 Knotty daemon）
claude mcp add --transport http knotty http://127.0.0.1:47891/mcp

# 或 Stdio
claude mcp add knotty -e KNOTTY_DAEMON_URL=http://127.0.0.1:47891 -- node /absolute/path/to/Knotty/packages/mcp-server/dist/cli.js
```

```json
{
  "mcpServers": {
    "knotty": {
      "type": "http",
      "url": "http://127.0.0.1:47891/mcp"
    }
  }
}
```
</details>

<details>
<summary><strong>OpenAI Codex</strong>（CLI / <code>~/.codex/config.toml</code>）</summary>

```bash
# Streamable HTTP
codex mcp add knotty --url http://127.0.0.1:47891/mcp

# 或 Stdio（运行 install-macos.sh 且 ~/.local/bin 在 PATH 中后）
codex mcp add knotty --env KNOTTY_DAEMON_URL=http://127.0.0.1:47891 -- knotty-mcp
```

```toml
[mcp_servers.knotty]
url = "http://127.0.0.1:47891/mcp"
```
</details>

<details>
<summary><strong>Antigravity</strong>（Desktop 与 <code>agy</code> CLI — <code>~/.gemini/config/mcp_config.json</code>）</summary>

```bash
# Streamable HTTP
agy mcp add --type http knotty http://127.0.0.1:47891/mcp

# 或 Stdio
agy mcp add --env KNOTTY_DAEMON_URL=http://127.0.0.1:47891 knotty -- node /absolute/path/to/Knotty/packages/mcp-server/dist/cli.js
```

```json
{
  "mcpServers": {
    "knotty": {
      "serverUrl": "http://127.0.0.1:47891/mcp"
    }
  }
}
```

> 提示：将 [`skills/knotty/SKILL.md`](./skills/knotty/SKILL.md) 复制到 `~/.gemini/config/skills/knotty/SKILL.md`（`install-macos.sh` 会自动完成）后，即可在 Antigravity Desktop 中发送 `/knotty` 上线接单，Knotty 派发的任务会直接作为可见对话出现在侧边栏中。
</details>

<details>
<summary><strong>Cursor</strong>（<code>~/.cursor/mcp.json</code> 或 <code>.cursor/mcp.json</code>）</summary>

```json
{
  "mcpServers": {
    "knotty": {
      "url": "http://127.0.0.1:47891/mcp"
    }
  }
}
```
</details>

<details>
<summary><strong>Claude Desktop</strong>（<code>~/Library/Application Support/Claude/claude_desktop_config.json</code>）</summary>

```json
{
  "mcpServers": {
    "knotty": {
      "command": "node",
      "args": ["/absolute/path/to/Knotty/packages/mcp-server/dist/cli.js"],
      "env": {
        "KNOTTY_DAEMON_URL": "http://127.0.0.1:47891"
      }
    }
  }
}
```
</details>

---

## 架构总览

```mermaid
flowchart LR
  MacUI["packages/macos\n原生 SwiftUI + AppKit\nNSPanel + SwiftTerm PTY"]
  UI["@knotty/desktop\n跨平台 Electron\nReact 19 + WebSocket"]
  Daemon["@knotty/daemon\n127.0.0.1:47891\nREST + WS + Atomic Store"]
  TmuxRunner["TmuxRunner\n解耦 tmux PTY\n真实活动探测 & 会话记忆"]
  Runner["AgentRunner\n后台 CLI 管道\nSIGSTOP/SIGCONT/stdin"]
  Hub["ReverseControlHub\n外部 MCP Agent 注册表\n长轮询指令队列"]
  CLI["本地 CLI Agents\nclaude / codex / agy / gemini / aider"]
  MCP["@knotty/mcp-server\nStreamable HTTP /mcp + stdio"]
  Ext["外部 MCP 客户端\nClaude / Codex / Antigravity / Cursor"]

  MacUI <-->|"REST + WebSocket /ws"| Daemon
  UI <-->|"REST + WebSocket /ws"| Daemon
  Daemon --> TmuxRunner
  Daemon --> Runner
  Daemon --> Hub
  TmuxRunner <-->|"PTY + paste-buffer + focus"| CLI
  Runner <-->|"cwd + stdout/stderr"| CLI
  Hub <-->|"register / wait_for_command / ack / progress"| MCP
  MCP <-->|"MCP Protocol"| Ext
```

### 本机安全与持久化
- 默认仅监听 `127.0.0.1:47891`，对 REST、WebSocket 升级与 Streamable HTTP `/mcp` 统一实施严格的本地 `Origin` 校验，阻断跨站 CSRF 与跨站 WebSocket 劫持。
- 状态通过临时文件 + 原子重命名安全持久化至 `~/.knotty/state.json`。

### Monorepo 目录结构

```text
Knotty/
├── LICENSE                      # MIT 开源协议
├── package.json                 # pnpm workspace 脚本配置
├── skills/knotty/SKILL.md       # Antigravity /knotty 反向控制技能
└── packages/
    ├── shared/                  # @knotty/shared — Zod 契约、协议常量、默认配置与 MCP 配置生成器
    ├── daemon/                  # @knotty/daemon — 本地 HTTP/WS 守护进程、TmuxRunner、AgentRunner、ReverseControlHub、活动探测与历史会话发现
    ├── mcp-server/              # @knotty/mcp-server — stdio & Streamable HTTP MCP Server（21 Tools / 4 Resources / 2 Prompts）
    ├── macos/                   # 原生 macOS SwiftUI + AppKit + SwiftTerm 客户端与本地签名安装脚本
    └── desktop/                 # @knotty/desktop — 跨平台 Electron + React 19 悬浮桌面客户端
```

### 环境变量

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `KNOTTY_HOST` | `127.0.0.1` | Daemon 监听地址 |
| `KNOTTY_PORT` | `47891` | Daemon HTTP/WS/MCP 端口 |
| `KNOTTY_STATE_PATH` | `~/.knotty/state.json` | 持久化状态文件路径 |
| `KNOTTY_WORKDIR` | 当前目录 / 用户目录 | 新建任务的默认工作目录 |
| `KNOTTY_TMUX_SESSION` | `knotty` | `TmuxRunner` 托管的 tmux 会话名 |
| `KNOTTY_DAEMON_URL` | `http://127.0.0.1:47891` | `@knotty/mcp-server` 连接的 Daemon 地址 |
| `KNOTTY_MCP_HOST` / `KNOTTY_MCP_PORT` | `127.0.0.1` / `47892` | `knotty-mcp --http` 独立模式监听地址与端口 |

---

## 开发与测试

```bash
pnpm build            # 编译所有 TypeScript 包（shared、daemon、mcp-server、desktop）
pnpm typecheck        # 全仓严格 TypeScript 类型检查
pnpm test             # 运行全部 Node/TS 单元测试与集成测试（Vitest）
pnpm test:macos       # 运行 Swift KnottyCore 单元测试与实时 daemon 集成测试（macOS）

pnpm install:macos    # 本地编译、ad-hoc 签名并安装 /Applications/Knotty.app 与 CLI 工具
pnpm start:macos      # 打开已安装的 Knotty.app
pnpm start:desktop    # 启动跨平台 Electron 桌面客户端
pnpm start:daemon     # 单独启动本地守护进程（127.0.0.1:47891）
pnpm start:mcp        # 单独启动 stdio 模式 MCP Server
pnpm start:mcp:http   # 单独启动 Streamable HTTP MCP Server（端口 47892）
pnpm dev              # 并行启动 daemon watch 与 desktop Vite 渲染层预览
pnpm clean            # 清理所有工作区包构建产物
```

---

## 开源协议

基于 [MIT License](./LICENSE) 开源发布。
