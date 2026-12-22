<div align="center">

# Knotty

### Tactile Desktop Knots & Bidirectional MCP Orchestrator for AI Coding Agents

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![macOS 14+ Native](https://img.shields.io/badge/macOS_14%2B-Native_SwiftUI_%2B_SwiftTerm-000000?logo=apple&logoColor=white)](#platform-support-matrix)
[![Electron Cross-Platform](https://img.shields.io/badge/Linux_%2F_Windows-Electron_Desktop-47848F?logo=electron&logoColor=white)](#platform-support-matrix)
[![MCP Protocol](https://img.shields.io/badge/MCP-stdio_%26_Streamable_HTTP-4F6BF0)](#bidirectional-mcp-server)
[![Node.js >= 22](https://img.shields.io/badge/Node.js-%3E%3D22-339933?logo=node.js&logoColor=white)](#manual-quick-start)

**English** | [简体中文](./README.zh-CN.md)

</div>

> Inspired by ancient knot-tying (*结绳记事*), **Knotty** hangs a translucent braided linen cord along your screen edge where every task is a tactile knot—connected directly to your local coding agents (`Claude Code`, `OpenAI Codex`, `Antigravity`, `Gemini CLI`) and external MCP clients with live inner-agent status, native embedded terminals, automatic session memory, and real-time bidirectional reverse control.

![Knotty Independent Per-Task Windows](./docs/screenshots/hero-multi-window.png)

---

## Install in One Prompt with Your AI Agent

Paste the prompt below directly into **Claude Code**, **OpenAI Codex**, **Antigravity**, or **Cursor** to automatically check prerequisites, clone, build, install & locally sign Knotty (with zero macOS Gatekeeper quarantine popups), register the MCP server, and verify health:

```text
Install and configure Knotty (https://github.com/Nciae-Zyh/Knotty.git) on my machine:

1. Check prerequisites: `node` (>= 22), `pnpm`, and `tmux` (plus Xcode Command Line Tools / `swift` on macOS). Report any missing tool and install or guide me through installing it.
2. Clone `https://github.com/Nciae-Zyh/Knotty.git` into `~/Knotty` (or update it if it already exists).
3. Inside `~/Knotty`, run `pnpm install && pnpm build`.
4. Launch the desktop app:
   - On macOS: run `bash packages/macos/scripts/install-macos.sh` to build, ad-hoc sign `/Applications/Knotty.app` locally (no Gatekeeper quarantine prompt), install `~/.local/bin/knotty-mcp` and `~/.local/bin/knotty-daemon`, and launch it with `open -a /Applications/Knotty.app`.
   - On Linux / Windows: start the Electron desktop app with `pnpm start:desktop`.
5. Register the `knotty` MCP server in my active AI client config using either Streamable HTTP (`http://127.0.0.1:47891/mcp`) or stdio (`~/.local/bin/knotty-mcp` / `node ~/Knotty/packages/mcp-server/dist/cli.js` with `KNOTTY_DAEMON_URL=http://127.0.0.1:47891`).
6. Verify the local daemon is healthy by checking `curl -sS http://127.0.0.1:47891/api/health` returns `"ok": true`, then summarize what was installed and how to press `⌘⇧K` (or `Ctrl+Shift+K`) to tie my first knot.
```

---

## Visual Feature Tour

### 1. Floating Translucent Braided Linen Cord & Hover Micro-Bubbles

A hand-crafted braided linen cord hangs from a brushed metallic pin along either edge of your display, ending in a frayed natural tassel. Empty canvas pixels are click-through so Knotty stays peripheral without stealing focus from your IDE.

![Knotty Floating Cord & Hover Micro-Tooltip Bubble](./docs/screenshots/cord-hover-bubble.png)

- **Fine-Grained Opacity (`10%–100%`)**: Independently tune Cord (`10%–100%`) and Frosted-Glass Panel (`30%–100%`) opacity via the live Opacity Popover, **Hold `Option / Alt + Scroll`** over the cord for `±5%` HUD steps, Menu Bar / Tray presets, or MCP `update_appearance`. Hover Auto-Boost smoothly brightens low-opacity cords on hover.
- **Magnetic Edge Snap & Dynamic Lengthening**: Drag the metallic pin anywhere along the screen; release to snap cleanly to the left or right edge. The cord lengthens organically as knots accumulate.
- **Red-Thread High-Priority Weaving**: Marking any task as high priority weaves a coral-red thread directly into its knot—whether pending, actively running, paused, failed, or completed—synced with a `Priority` micro-badge across every window.
- **Rich Hover Micro-Tooltip Bubbles**: Hover any knot to see live inner-agent activity, the latest question or summary snippet, its remembered `🔗 <8-char>` session ID, an `Open` window indicator, and one-click **Open Window**, **Tie Knot**, **Dispatch**, or anti-duplicate **Resume**.

| Knot Form | Task Status | Visual Cue & Behavior |
| --- | --- | --- |
| **Tight Reef Knot** (`tight`) | `completed` | Deep slate-navy cinched knot; settles neatly at the bottom by default (`settled-bottom`) and clears in one click with the Scissors button |
| **Open Linen Loop** (`loop`) | `pending` | Uncinched natural linen loop waiting to be worked on or dispatched |
| **Red-Thread Accent** (`accent-tie`) | `priority: "high"` | Coral-red filament woven directly into the knot strands for immediate visual priority across all states |
| **Live Active Weave** (`weaving`) | `in_progress` | Differentiated by real inner-agent activity: **`Working`** (indigo pulsing weave), **`Needs Input`** (warm amber halo + `?` badge), **`Done`** (calm non-pulsing emerald `✓` ready badge), and **`Idle`** (steady weave) |
| **Paused Loop** (`paused`) | `paused` | Amber suspended knot (`SIGSTOP` for local CLI or MCP `pause` command), ready to resume anytime |
| **Frayed Knot** (`frayed`) | `failed` | Crimson frayed ends; click to open its task window, inspect full logs, and re-dispatch |

---

### 2. Four-Surface Per-Task Independent Multi-Window Architecture

Instead of cramming terminals into a single cramped sidebar, Knotty decouples your workflow into four independent OS window surfaces that appear natively in your Dock / Taskbar and switch effortlessly with **`⌘~`**:

![Knotty Compact Task Hub](./docs/screenshots/compact-task-hub.png)

1. **Minimal Floating Braided Cord (`?view=cord`)**: Always-on-top translucent cord docked to the screen edge with a quick `+` button beside the pin. Click any knot to pop open **that task's own window**; click the cord spine or pin to toggle the Compact Task Hub.
2. **Unlimited Per-Task Independent Windows (`?view=task&taskId=<id>`)**: Every task gets its own movable, resizable OS window (`680×580` default, cascaded `+28px, +28px` when opening multiple tasks in parallel) with an individual `📌` Always-on-Top pin, `Esc`-to-close, live inner-agent activity pill, compact Session & Progress Memory Strip, smart anti-duplicate action bar, and a **full-height embedded terminal (`SwiftTerm` VT100/XTerm on macOS, live ANSI capture on Electron)** + bottom Steer bar.
3. **Compact Task Hub (`?view=workspace`, `460×600`)**: A calm, scannable multi-task overview with single-card compact rows (zero accordion clutter), live `Open` badges on tasks with open windows, one-click Close All Task Windows, Historical Session Import, MCP Reverse-Control Drawer, and Settings.
4. **Standalone New Task Window (`?view=create`, `580×620`)**: Summon from anywhere via the cord `+` button, `⌘N`, or global hotkey **`⌘⇧K` (`Ctrl+Shift+K`)**—even when the Task Hub is hidden. Submitting **Tie Only** (`Enter`) or **Tie & Dispatch** (`⌘↵`) closes the composer and immediately opens the new task's dedicated window.

---

### 3. Real Inner-Agent Live Status, Session Memory & Anti-Duplicate Resume

![Knotty Standalone New Task Window](./docs/screenshots/new-task-window.png)

- **Real Inner-Agent Live Status (`Working` / `Needs Input` / `Done` / `Idle`)**: Rather than merely checking whether a CLI process is still alive, Knotty inspects terminal approval/question widgets, CLI runtime signals, incremental session-file tails, and MCP `report_agent_progress` updates to surface what the agent is *actually* doing:
  - **`Working`** — actively executing edits, tool calls, or subagents
  - **`Needs Input`** — waiting on a permission prompt, confirmation, or end-of-turn question (with a 1-line preview right on the hover bubble, Task Hub row, and Task Window callout)
  - **`Done`** — finished its turn cleanly and waiting for your review before you manually tie the knot
  - **`Idle`** — standing by
- **Automatic Session ID Memory & Anti-Duplicate Resume**:
  - Automatically binds underlying conversation IDs (`Claude Code --session-id`, `OpenAI Codex` rollout JSONL, `Antigravity` conversations, and MCP sessions) and shows a copyable `🔗 <Agent> · <8-char>` pill with one-click **Unbind**.
  - **Zero duplicate windows or repeated prompts**: Re-triggering a task with a live `tmux` window focuses it (**Open Terminal**); if no live `tmux` window is attached but a session ID is remembered, Knotty defaults to **Resume Session** (silently restoring context without re-sending the original prompt) alongside an explicit **New Session** button.
- **Persistent Progress Milestone Trail**: Automatically deduplicates and persists up to 8 timestamped milestones per task tagged by source (**`Terminal`** / **`Session`** / **`MCP`**), expandable under **Progress Trail (N)** in every task window.
- **100% Decoupled Persistent `tmux` + Embedded `SwiftTerm`**: CLI agents launch inside a persistent login shell in `tmux` using a two-stage boot (interactive CLI launch → safe `tmux paste-buffer` prompt injection). Exiting a CLI never closes or fails your Knotty task; tying or deleting a knot never kills your `tmux` windows. On macOS, each task window embeds a real native `SwiftTerm` PTY terminal via grouped `knotty-view-*` sessions (`window-size latest` + `aggressive-resize on`).
- **Per-Task Agent Launch Options & 1-Click History Import**: Selecting `Antigravity (agy)`, `OpenAI Codex`, `Claude Code`, `Gemini CLI`, or `Antigravity Desktop (MCP)` reveals live-discovered capabilities (`GET /api/agent-capabilities`) with zero dead controls—configuring **Model** (e.g. `GPT-5.4`, `Claude Sonnet 4.6`, `Gemini 2.5 Pro`, plus any locally discovered models), model-aware **Reasoning Effort**, real **Permission Modes**, built-in **Slash Workflows** (`/swarm`, `/goal`, `/plan`, `/review`, `/security-review`), and **Toggles** (`--search`, `--worktree`, `--sandbox`). You can also scan and import existing local `Antigravity`, `Codex`, and `Claude Code` sessions in one click.

---

### 4. Bilingual UI (`English` Default, Live `简体中文` Switch)

Knotty defaults to **English** out of the box and supports live, instant switching to **简体中文 (Simplified Chinese)** across both the native macOS app and the cross-platform Electron client:
- Open **Settings** → toggle **Language / 语言** (`English` | `中文`) right at the top, or switch from the macOS Menu Bar.
- The preference persists in `~/.knotty/state.json`, syncs live across every open window via WebSocket, and can also be updated programmatically via MCP `update_appearance({ language: "en" | "zh-CN" })`.

---

### 5. Bidirectional MCP Server

`@knotty/mcp-server` implements the official `@modelcontextprotocol/sdk` over both:
- **Streamable HTTP (recommended, auto-mounted on the daemon)**: `http://127.0.0.1:47891/mcp` (or standalone on port `47892` via `pnpm start:mcp:http`)
- **Stdio**: `~/.local/bin/knotty-mcp` (installed by `install-macos.sh`) or `node <repo>/packages/mcp-server/dist/cli.js`

#### Built-in 21 MCP Tools

| Category | Tools |
| --- | --- |
| **Tasks & Knots (7)** | `list_tasks`, `create_task`, `update_task`, `tie_knot`, `untie_knot`, `delete_task`, `clear_completed` |
| **Session History Import (2)** | `list_external_sessions`, `import_external_session` |
| **Workspaces & Appearance (3)** | `list_workspaces`, `upsert_workspace`, `update_appearance` (opacity, dock edge, layout, theme, `language`, `executionMode`, `panelWidthMode`) |
| **Agent Dispatch & Focus (4)** | `list_agents`, `dispatch_task_to_agent`, `focus_task`, `control_agent` (`pause` / `resume` / `cancel` / `steer` / `change_workdir`) |
| **External Agent Reverse Control (5)** | `register_agent_session`, `heartbeat_agent_session`, `wait_for_command`, `ack_command`, `report_agent_progress` |

#### Built-in 4 MCP Resources & 2 MCP Prompts
- **Resources**: `knotty://tasks`, `knotty://agents`, `knotty://workspaces`, `knotty://settings`
- **Prompts**:
  - `knotty_work_next` *(optional `workingDir`)* — claim the highest-priority pending knot, work in its target directory, stream progress, and call `tie_knot` on completion.
  - `knotty_listen_loop` *(optional `agentName`, `workingDir`)* — register an external MCP agent session and enter a `wait_for_command` reverse-control loop responding in real time to desktop `dispatch_task`, `pause`, `resume`, `steer`, `cancel`, and `change_workdir` commands.

---

## Manual Quick Start

### Prerequisites
- **Node.js** `>= 22.0.0`
- **pnpm** `>= 10` (workspace pinned to `pnpm@12.18.0`)
- **tmux** (recommended for interactive two-stage CLI sessions; falls back gracefully to background pipes when absent)
- **macOS Native App**: macOS 14+ (Sonoma or newer) and Apple Swift 6 Command Line Tools (`xcode-select --install`)

### Option A: Native macOS SwiftUI + SwiftTerm App (Recommended on macOS)

```bash
git clone https://github.com/Nciae-Zyh/Knotty.git ~/Knotty
cd ~/Knotty
pnpm install
bash packages/macos/scripts/install-macos.sh
open -a /Applications/Knotty.app
```

Running `install-macos.sh` builds all Node packages and the Release Swift binary, generates the Retina `AppIcon.icns`, **ad-hoc signs `/Applications/Knotty.app` locally** (falling back to `~/Applications/Knotty.app` if `/Applications` is not writable), writes `~/.knotty/install.json` for zero-config Finder/Spotlight daemon auto-discovery, installs `~/.local/bin/knotty-mcp` and `~/.local/bin/knotty-daemon`, and updates `~/.gemini/config/skills/knotty/SKILL.md` if `~/.gemini/config` exists.

### Option B: Cross-Platform Electron Desktop App (Linux / Windows / macOS)

```bash
git clone https://github.com/Nciae-Zyh/Knotty.git ~/Knotty
cd ~/Knotty
pnpm install
pnpm build
pnpm start:desktop
```

Verify the local daemon and MCP endpoint are healthy:

```bash
curl -sS http://127.0.0.1:47891/api/health
```

---

## Platform Support Matrix

| Platform | Client | Support Level | Highlights & Notes |
| --- | --- | --- | --- |
| **macOS 14+ (Apple Silicon & Intel)** | Native SwiftUI + AppKit (`packages/macos`) | **First-Class (Recommended)** | Lightweight signed `.app`, real `NSVisualEffectView` frosted glass, `.nonactivatingPanel` cord, embedded native `SwiftTerm` VT100/XTerm PTY terminals, `⌘⇧K` global hotkey, Dock + `⌘~` multi-window switching, iTerm2/Terminal focus |
| **macOS / Linux / Windows** | Electron + React 19 (`packages/desktop`) | **Cross-Platform Supported** | Full 4-surface independent multi-window UI, click-through braided SVG cord, live ANSI `tmux` screen capture (on Unix/WSL with `tmux`) + background pipe fallback on Windows, bilingual UI, shared `@knotty/daemon` & `@knotty/mcp-server` |
| **Headless / Server / Remote** | Daemon + MCP (`packages/daemon`, `packages/mcp-server`) | **Supported** | Local `127.0.0.1:47891` REST + WebSocket + Streamable HTTP `/mcp` and `stdio` MCP server |

---

## MCP Client Configuration

You can also open **Agents & MCP → MCP Setup** inside Knotty to copy ready-to-paste JSON pre-filled with your exact local paths.

<details>
<summary><strong>Claude Code</strong> (CLI / <code>.mcp.json</code> / <code>~/.claude.json</code>)</summary>

```bash
# Streamable HTTP (recommended while Knotty daemon is running)
claude mcp add --transport http knotty http://127.0.0.1:47891/mcp

# Or Stdio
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
<summary><strong>OpenAI Codex</strong> (CLI / <code>~/.codex/config.toml</code>)</summary>

```bash
# Streamable HTTP
codex mcp add knotty --url http://127.0.0.1:47891/mcp

# Or Stdio (after running install-macos.sh with ~/.local/bin on PATH)
codex mcp add knotty --env KNOTTY_DAEMON_URL=http://127.0.0.1:47891 -- knotty-mcp
```

```toml
[mcp_servers.knotty]
url = "http://127.0.0.1:47891/mcp"
```
</details>

<details>
<summary><strong>Antigravity</strong> (Desktop & <code>agy</code> CLI — <code>~/.gemini/config/mcp_config.json</code>)</summary>

```bash
# Streamable HTTP
agy mcp add --type http knotty http://127.0.0.1:47891/mcp

# Or Stdio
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

> Tip: Copy [`skills/knotty/SKILL.md`](./skills/knotty/SKILL.md) to `~/.gemini/config/skills/knotty/SKILL.md` (done automatically by `install-macos.sh`) to invoke `/knotty` inside Antigravity Desktop and spawn dispatched tasks directly as visible sidebar conversations.
</details>

<details>
<summary><strong>Cursor</strong> (<code>~/.cursor/mcp.json</code> or <code>.cursor/mcp.json</code>)</summary>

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
<summary><strong>Claude Desktop</strong> (<code>~/Library/Application Support/Claude/claude_desktop_config.json</code>)</summary>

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

## Architecture Overview

```mermaid
flowchart LR
  MacUI["packages/macos\nNative SwiftUI + AppKit\nNSPanel + SwiftTerm PTY"]
  UI["@knotty/desktop\nCross-Platform Electron\nReact 19 + WebSocket"]
  Daemon["@knotty/daemon\n127.0.0.1:47891\nREST + WS + Atomic Store"]
  TmuxRunner["TmuxRunner\nDecoupled tmux PTY\nLive Activity & Session IDs"]
  Runner["AgentRunner\nBackground CLI Pipes\nSIGSTOP/SIGCONT/stdin"]
  Hub["ReverseControlHub\nMCP Agent Registry\nLong-Poll Command Queue"]
  CLI["Local CLI Agents\nclaude / codex / agy / gemini / aider"]
  MCP["@knotty/mcp-server\nStreamable HTTP /mcp + stdio"]
  Ext["External MCP Clients\nClaude / Codex / Antigravity / Cursor"]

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

### Security & Local Persistence
- Binds strictly to `127.0.0.1:47891` by default, with strict localhost `Origin` validation across REST, WebSocket upgrades, and Streamable HTTP `/mcp` to block cross-site CSRF and WebSocket hijacking.
- Atomically persists state via temp-file rename to `~/.knotty/state.json`.

### Monorepo Structure

```text
Knotty/
├── LICENSE                      # MIT License
├── package.json                 # pnpm workspace scripts
├── skills/knotty/SKILL.md       # Antigravity /knotty reverse-control skill
└── packages/
    ├── shared/                  # @knotty/shared — Zod schemas, protocol constants, defaults, MCP config builder
    ├── daemon/                  # @knotty/daemon — Local HTTP/WS daemon, TmuxRunner, AgentRunner, ReverseControlHub, activity & session discovery
    ├── mcp-server/              # @knotty/mcp-server — stdio & Streamable HTTP MCP Server (21 Tools / 4 Resources / 2 Prompts)
    ├── macos/                   # Native macOS SwiftUI + AppKit + SwiftTerm client & local codesign installer
    └── desktop/                 # @knotty/desktop — Cross-platform Electron + React 19 client
```

### Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `KNOTTY_HOST` | `127.0.0.1` | Daemon bind host |
| `KNOTTY_PORT` | `47891` | Daemon HTTP/WS/MCP port |
| `KNOTTY_STATE_PATH` | `~/.knotty/state.json` | Persistent state file path |
| `KNOTTY_WORKDIR` | Current / Home directory | Default working directory for new tasks |
| `KNOTTY_TMUX_SESSION` | `knotty` | tmux session name managed by `TmuxRunner` |
| `KNOTTY_DAEMON_URL` | `http://127.0.0.1:47891` | Target daemon URL for `@knotty/mcp-server` |
| `KNOTTY_MCP_HOST` / `KNOTTY_MCP_PORT` | `127.0.0.1` / `47892` | Bind address for standalone `knotty-mcp --http` |

---

## Development & Testing

```bash
pnpm build            # Build all TypeScript packages (shared, daemon, mcp-server, desktop)
pnpm typecheck        # Strict TypeScript type checking across all packages
pnpm test             # Run all Node/TS unit & integration tests (Vitest)
pnpm test:macos       # Run Swift KnottyCore unit & live daemon integration tests (macOS)

pnpm install:macos    # Build, ad-hoc sign, and install /Applications/Knotty.app + CLI wrappers
pnpm start:macos      # Launch installed Knotty.app
pnpm start:desktop    # Launch cross-platform Electron desktop app
pnpm start:daemon     # Run local daemon standalone (127.0.0.1:47891)
pnpm start:mcp        # Run stdio MCP server standalone
pnpm start:mcp:http   # Run Streamable HTTP MCP server standalone (port 47892)
pnpm dev              # Watch daemon + Vite desktop preview in parallel
pnpm clean            # Clean build artifacts across all packages
```

---

## License

Released under the [MIT License](./LICENSE).
