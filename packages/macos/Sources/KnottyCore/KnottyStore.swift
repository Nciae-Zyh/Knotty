import Combine
import Foundation

public enum ConnectionMode: String, Sendable, Equatable {
    case connecting
    case live
    case demo
}

public enum DispatchTaskOutcome: Sendable, Equatable {
    case dispatched
    case antigravityDesktopOffline
    case failed
}

// MARK: - Demo & Fallback Data Factory

public enum KnottyDemoData {
    public static let defaultDemoRepoRoot = "/Users/demo/workspace/acme-api"

    public static func createDemoSnapshot(
        repoRoot: String = KnottyDemoData.defaultDemoRepoRoot,
        now: Date = Date()
    ) -> AppStateSnapshot {
        func iso(_ offsetSec: TimeInterval) -> String {
            formatISO8601Date(now.addingTimeInterval(offsetSec))
        }

        let profiles = AgentProfile.builtInDefaults.map { profile in
            var copy = profile
            copy.detected = (profile.id == "antigravity" || profile.id == "claude" || profile.id == "codex" || profile.id == "shell")
            return copy
        }

        let parentDir = URL(fileURLWithPath: repoRoot).deletingLastPathComponent().path
        let webAppDir = "\(parentDir)/web-app"
        let designDir = "\(parentDir)/design-system"

        return AppStateSnapshot(
            tasks: [
                KnottyTask(
                    id: "demo-task-1",
                    title: "Review Q1 API architecture RFC",
                    description: "",
                    status: .completed,
                    priority: .normal,
                    workingDir: repoRoot,
                    agentTarget: .none,
                    progress: 100,
                    progressNote: "Tied cleanly",
                    activeRunId: nil,
                    order: 0,
                    createdAt: iso(-5400),
                    updatedAt: iso(-3600),
                    completedAt: iso(-3600)
                ),
                KnottyTask(
                    id: "demo-task-2",
                    title: "Audit design system spacing tokens",
                    description: "",
                    status: .completed,
                    priority: .normal,
                    workingDir: designDir,
                    agentTarget: .none,
                    progress: 100,
                    progressNote: nil,
                    activeRunId: nil,
                    order: 1,
                    createdAt: iso(-4200),
                    updatedAt: iso(-2100),
                    completedAt: iso(-2100)
                ),
                KnottyTask(
                    id: "demo-task-3",
                    title: "Refactor auth middleware & unit tests",
                    description: "Audit token verification middleware and cover expiry & concurrent refresh edge cases.",
                    status: .inProgress,
                    priority: .normal,
                    workingDir: repoRoot,
                    agentTarget: .cli(profileId: "claude"),
                    resumeSessionId: "8f6c2e90-1a3d-4b28-b904-12c9a68e7d31",
                    sessionProfileId: "claude",
                    sessionBoundAt: iso(-115),
                    initialPromptDispatched: true,
                    agentActivity: .working,
                    agentActivityDetail: "Running vitest suite (14/18 passing)...",
                    agentActivityUpdatedAt: iso(-12),
                    progressMilestones: [
                        TaskProgressMilestone(
                            timestamp: iso(-110),
                            summary: "Located concurrent refresh-lock race in auth.middleware.ts",
                            activity: .working,
                            source: .terminal
                        ),
                        TaskProgressMilestone(
                            timestamp: iso(-40),
                            summary: "Running vitest concurrency suite (14/18 passed)",
                            activity: .working,
                            source: .terminal
                        ),
                    ],
                    progress: 68,
                    progressNote: "Running vitest suite (14/18 passing)...",
                    activeRunId: "demo-run-1",
                    order: 2,
                    createdAt: iso(-1200),
                    updatedAt: iso(-12),
                    completedAt: nil
                ),
                KnottyTask(
                    id: "demo-task-4",
                    title: "Fix WebSocket reconnect backoff race #402",
                    description: "Diagnose WebSocket reconnect backoff race and verify idempotent snapshot merge with regression tests.",
                    status: .pending,
                    priority: .high,
                    workingDir: webAppDir,
                    agentTarget: .cli(profileId: "codex"),
                    agentOptions: AgentLaunchOptions(
                        model: "gpt-5.4",
                        effort: "xhigh",
                        permissionMode: "auto",
                        workflow: "/goal",
                        extraFlags: ["--search"]
                    ),
                    progress: nil,
                    progressNote: nil,
                    activeRunId: nil,
                    order: 3,
                    createdAt: iso(-900),
                    updatedAt: iso(-900),
                    completedAt: nil
                ),
                KnottyTask(
                    id: "demo-task-5",
                    title: "Prepare release checklist & changelog",
                    description: "Verify tmux handoff workflows, MCP reverse-control endpoints, and release artifacts.",
                    status: .pending,
                    priority: .normal,
                    workingDir: repoRoot,
                    agentTarget: .mcp(agentId: "demo-mcp-antigravity"),
                    agentOptions: AgentLaunchOptions(
                        model: "gemini-2.5-pro",
                        effort: "high",
                        workflow: "/swarm"
                    ),
                    progress: nil,
                    progressNote: nil,
                    activeRunId: nil,
                    order: 4,
                    createdAt: iso(-420),
                    updatedAt: iso(-420),
                    completedAt: nil
                ),
            ],
            workspaces: [
                WorkspacePreset(
                    id: "ws-acme-api",
                    name: "acme-api",
                    path: repoRoot,
                    defaultAgentProfileId: "claude",
                    color: "#3D5A80",
                    lastUsedAt: iso(-12)
                ),
                WorkspacePreset(
                    id: "ws-web-app",
                    name: "web-app",
                    path: webAppDir,
                    defaultAgentProfileId: "codex",
                    color: "#C8553D",
                    lastUsedAt: iso(-900)
                ),
                WorkspacePreset(
                    id: "ws-design-system",
                    name: "design-system",
                    path: designDir,
                    defaultAgentProfileId: "claude",
                    color: "#588157",
                    lastUsedAt: iso(-2100)
                ),
            ],
            settings: .defaults(defaultWorkingDir: repoRoot),
            agentProfiles: profiles,
            runs: [
                AgentRun(
                    id: "demo-run-1",
                    taskId: "demo-task-3",
                    targetKind: .cli,
                    targetId: "claude",
                    workingDir: repoRoot,
                    pid: 48291,
                    status: .running,
                    startedAt: iso(-115),
                    endedAt: nil,
                    exitCode: nil,
                    error: nil,
                    tmuxSession: "knotty",
                    tmuxWindowId: "@1",
                    tmuxWindowName: "claude-auth",
                    tmuxPaneId: "%1"
                ),
            ],
            connectedAgents: [
                ConnectedAgent(
                    id: "demo-mcp-antigravity",
                    name: "Antigravity Session",
                    clientType: "antigravity",
                    workingDir: repoRoot,
                    capabilities: ["dispatch_task", "pause", "resume", "steer", "cancel"],
                    status: .idle,
                    currentTaskId: nil,
                    registeredAt: iso(-1800),
                    lastHeartbeatAt: iso(-4)
                ),
                ConnectedAgent(
                    id: "demo-mcp-claude",
                    name: "Claude Code MCP",
                    clientType: "claude-code",
                    workingDir: webAppDir,
                    capabilities: ["dispatch_task", "steer", "cancel"],
                    status: .busy,
                    currentTaskId: "demo-task-3",
                    registeredAt: iso(-950),
                    lastHeartbeatAt: iso(-7)
                ),
            ],
            commands: [
                ControlCommand(
                    id: "demo-cmd-1",
                    agentId: "demo-mcp-claude",
                    taskId: "demo-task-3",
                    type: .steer,
                    payload: ["message": .string("Keep JWT verification synchronous and add edge-case tests")],
                    status: .acked,
                    createdAt: iso(-48),
                    deliveredAt: iso(-47),
                    ackedAt: iso(-44),
                    result: .string("Applied steer instruction to auth.test.ts")
                ),
            ]
        )
    }

    public static func createDemoLogs(
        repoRoot: String = KnottyDemoData.defaultDemoRepoRoot,
        now: Date = Date()
    ) -> [String: [AgentLogEntry]] {
        func iso(_ offsetSec: TimeInterval) -> String {
            formatISO8601Date(now.addingTimeInterval(offsetSec))
        }

        return [
            "demo-task-3": [
                AgentLogEntry(
                    id: "log-1",
                    runId: "demo-run-1",
                    taskId: "demo-task-3",
                    stream: .system,
                    text: "Spawned Claude Code in \(repoRoot) (pid 48291)",
                    timestamp: iso(-115)
                ),
                AgentLogEntry(
                    id: "log-2",
                    runId: "demo-run-1",
                    taskId: "demo-task-3",
                    stream: .stdout,
                    text: "Analyzing src/middleware/auth.ts and existing test coverage...",
                    timestamp: iso(-92)
                ),
                AgentLogEntry(
                    id: "log-3",
                    runId: "demo-run-1",
                    taskId: "demo-task-3",
                    stream: .steer,
                    text: "Prioritize token expiry and concurrent refresh tests without changing public API signatures",
                    timestamp: iso(-55)
                ),
                AgentLogEntry(
                    id: "log-4",
                    runId: "demo-run-1",
                    taskId: "demo-task-3",
                    stream: .stdout,
                    text: "Updated auth.middleware.ts · running pnpm test -- auth.test.ts (14/18 passed)",
                    timestamp: iso(-14)
                ),
            ],
        ]
    }

    public static func createFallbackMcpConfigs(
        daemonURLString: String = KnottyConstants.defaultDaemonURLString,
        repoRoot: String = KnottyDemoData.defaultDemoRepoRoot,
        serverName: String = "knotty"
    ) -> McpClientConfigs {
        let trimmedDaemon = daemonURLString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let mcpHttpUrl = KnottyConstants.buildMcpHttpURL(from: trimmedDaemon)
        let mcpCliPath = "\(normalizeDirectoryPath(repoRoot))/packages/mcp-server/dist/cli.js"

        let stdioBlock: JSONValue = .object([
            "command": .string("node"),
            "args": .array([.string(mcpCliPath)]),
            "env": .object(["KNOTTY_DAEMON_URL": .string(trimmedDaemon)]),
        ])

        let antigravityStdio: [String: JSONValue] = [
            "mcpServers": .object([serverName: stdioBlock]),
        ]
        let antigravityHttp: [String: JSONValue] = [
            "mcpServers": .object([serverName: .object(["serverUrl": .string(mcpHttpUrl)])]),
        ]
        let claudeDesktopStdio = antigravityStdio
        let claudeCodeStdio: [String: JSONValue] = [
            "mcpServers": .object([
                serverName: .object([
                    "type": .string("stdio"),
                    "command": .string("node"),
                    "args": .array([.string(mcpCliPath)]),
                    "env": .object(["KNOTTY_DAEMON_URL": .string(trimmedDaemon)]),
                ]),
            ]),
        ]
        let claudeCodeHttp: [String: JSONValue] = [
            "mcpServers": .object([
                serverName: .object([
                    "type": .string("http"),
                    "url": .string(mcpHttpUrl),
                ]),
            ]),
        ]
        let cursorStdio = antigravityStdio
        let cursorHttp: [String: JSONValue] = [
            "mcpServers": .object([
                serverName: .object(["url": .string(mcpHttpUrl)]),
            ]),
        ]

        func pretty(_ dict: [String: JSONValue]) -> String {
            JSONValue.object(dict).prettyPrintedJSON() ?? "{}"
        }

        return McpClientConfigs(
            serverName: serverName,
            daemonUrl: trimmedDaemon,
            mcpHttpUrl: mcpHttpUrl,
            mcpCliPath: mcpCliPath,
            antigravity: McpClientConfigEntry(
                client: .antigravity,
                label: "Antigravity",
                configPathHint: "~/.gemini/config/mcp_config.json",
                stdioConfig: antigravityStdio,
                stdioJson: pretty(antigravityStdio),
                httpConfig: antigravityHttp,
                httpJson: pretty(antigravityHttp),
                cliCommands: McpCliCommands(
                    stdio: "agy mcp add --env KNOTTY_DAEMON_URL=\(trimmedDaemon) \(serverName) -- node \(mcpCliPath)",
                    http: "agy mcp add --type http \(serverName) \(mcpHttpUrl)"
                ),
                notes: "Shared by Antigravity Desktop and agy CLI (~/.gemini/config/mcp_config.json). Supports both local stdio and live Streamable HTTP."
            ),
            claudeDesktop: McpClientConfigEntry(
                client: .claudeDesktop,
                label: "Claude Desktop",
                configPathHint: "~/Library/Application Support/Claude/claude_desktop_config.json",
                stdioConfig: claudeDesktopStdio,
                stdioJson: pretty(claudeDesktopStdio),
                httpConfig: nil,
                httpJson: nil,
                cliCommands: nil,
                notes: "Paste into claude_desktop_config.json and restart Claude Desktop to connect over stdio."
            ),
            claudeCode: McpClientConfigEntry(
                client: .claudeCode,
                label: "Claude Code",
                configPathHint: ".mcp.json (project) or ~/.claude.json (user)",
                stdioConfig: claudeCodeStdio,
                stdioJson: pretty(claudeCodeStdio),
                httpConfig: claudeCodeHttp,
                httpJson: pretty(claudeCodeHttp),
                cliCommands: McpCliCommands(
                    stdio: "claude mcp add \(serverName) -e KNOTTY_DAEMON_URL=\(trimmedDaemon) -- node \(mcpCliPath)",
                    http: "claude mcp add --transport http \(serverName) \(mcpHttpUrl)"
                ),
                notes: "Run either CLI command or add to .mcp.json. Streamable HTTP connects directly to the running Knotty daemon."
            ),
            cursor: McpClientConfigEntry(
                client: .cursor,
                label: "Cursor",
                configPathHint: "~/.cursor/mcp.json (global) or .cursor/mcp.json (project)",
                stdioConfig: cursorStdio,
                stdioJson: pretty(cursorStdio),
                httpConfig: cursorHttp,
                httpJson: pretty(cursorHttp),
                cliCommands: nil,
                notes: "Paste into Cursor mcp.json. Both stdio and Streamable HTTP transports are supported."
            )
        )
    }

    public static func createFallbackAgentCapabilities() -> [String: AgentCapabilitySpec] {
        let agyWorkflows: [AgentOptionChoice] = [
            AgentOptionChoice(value: "/swarm", label: "/swarm", description: "Parallel multi-agent swarm collaboration", badge: "Swarm"),
            AgentOptionChoice(value: "/goal", label: "/goal", description: "Goal-driven autonomous iteration", badge: "Goal"),
            AgentOptionChoice(value: "/plan", label: "/plan", description: "Draft a detailed implementation plan first"),
            AgentOptionChoice(value: "/boost", label: "/boost", description: "Boost deep reasoning execution"),
            AgentOptionChoice(value: "/grill-me", label: "/grill-me", description: "Deep questioning and plan stress-test"),
            AgentOptionChoice(value: "/teamwork", label: "/teamwork", description: "Multi-role collaborative workflow"),
        ]

        let fallbackAgyModels: [AgentModelOption] = [
            AgentModelOption(
                value: "gemini-2.5-pro",
                label: "Gemini 2.5 Pro",
                supportedEfforts: ["low", "medium", "high", "xhigh"]
            ),
            AgentModelOption(
                value: "gemini-2.5-flash",
                label: "Gemini 2.5 Flash",
                supportedEfforts: ["low", "medium", "high"]
            ),
            AgentModelOption(
                value: "gemini-2.5-flash-lite",
                label: "Gemini 2.5 Flash Lite",
                supportedEfforts: []
            ),
            AgentModelOption(
                value: "claude-opus-4-6",
                label: "Claude Opus 4.6",
                supportedEfforts: ["low", "medium", "high"]
            ),
            AgentModelOption(
                value: "claude-sonnet-4-6",
                label: "Claude Sonnet 4.6",
                supportedEfforts: ["low", "medium", "high"]
            ),
        ]

        let antigravitySpec = AgentCapabilitySpec(
            targetId: "antigravity",
            models: fallbackAgyModels,
            defaultModel: "gemini-2.5-pro",
            efforts: [
                AgentOptionChoice(value: "low", label: "Low", description: "Lightweight fast reasoning"),
                AgentOptionChoice(value: "medium", label: "Medium", description: "Balanced reasoning and speed"),
                AgentOptionChoice(value: "high", label: "High", description: "Deep reasoning"),
                AgentOptionChoice(value: "xhigh", label: "XHigh", description: "Extra-high reasoning depth"),
            ],
            defaultEffort: "high",
            modes: [
                AgentOptionChoice(value: "auto", label: "Auto", description: "Automatically approve workspace edits and safe commands (--mode auto)"),
                AgentOptionChoice(value: "accept-edits", label: "Accept Edits", description: "Automatically approve workspace file edits (--mode accept-edits)"),
                AgentOptionChoice(value: "plan", label: "Plan Mode", description: "Research and draft a plan without editing files (--mode plan)"),
                AgentOptionChoice(value: "default", label: "Ask Before Acting", description: "Prompt before editing files or running commands (--settings agentMode=\"\")"),
                AgentOptionChoice(value: "turbo", label: "Turbo (Full Access)", description: "Skip all permission prompts and disable sandbox restrictions (--dangerously-skip-permissions + always-proceed)", badge: "Turbo"),
            ],
            defaultMode: "auto",
            workflows: agyWorkflows,
            toggles: [
                AgentOptionChoice(value: "--sandbox", label: "Terminal Sandbox", description: "Enable restricted terminal sandbox (--sandbox)"),
            ]
        )

        let codexSpec = AgentCapabilitySpec(
            targetId: "codex",
            models: [
                AgentModelOption(
                    value: "gpt-5.4",
                    label: "GPT-5.4",
                    supportedEfforts: ["low", "medium", "high", "xhigh"]
                ),
                AgentModelOption(
                    value: "gpt-5.3-codex",
                    label: "GPT-5.3 Codex",
                    supportedEfforts: ["low", "medium", "high", "xhigh"]
                ),
                AgentModelOption(
                    value: "gpt-5.2-codex",
                    label: "GPT-5.2 Codex",
                    supportedEfforts: ["low", "medium", "high"]
                ),
                AgentModelOption(
                    value: "o3",
                    label: "o3",
                    supportedEfforts: ["low", "medium", "high"]
                ),
                AgentModelOption(
                    value: "o4-mini",
                    label: "o4-mini",
                    supportedEfforts: ["low", "medium", "high"]
                ),
            ],
            defaultModel: "gpt-5.4",
            efforts: [
                AgentOptionChoice(value: "low", label: "Low", description: "Fast lightweight reasoning"),
                AgentOptionChoice(value: "medium", label: "Medium", description: "Balanced speed and reasoning depth"),
                AgentOptionChoice(value: "high", label: "High", description: "Deep reasoning for complex tasks"),
                AgentOptionChoice(value: "xhigh", label: "XHigh", description: "Extra-high reasoning depth"),
                AgentOptionChoice(value: "max", label: "Max", description: "Maximum reasoning depth"),
                AgentOptionChoice(value: "ultra", label: "Ultra", description: "Maximum reasoning with delegation", badge: "Ultra"),
                AgentOptionChoice(value: "persistent", label: "Persistent", description: "Sustained autonomous execution for long tasks", badge: "Long"),
            ],
            defaultEffort: "medium",
            modes: [
                AgentOptionChoice(value: "auto", label: "Auto Approve", description: "Auto-review approvals inside workspace sandbox (--approve-for-me)"),
                AgentOptionChoice(value: "full-auto", label: "Workspace Full Auto", description: "Writable workspace without manual prompts (-a never -s workspace-write)"),
                AgentOptionChoice(value: "turbo", label: "Turbo (Full Access)", description: "Bypass all approvals and sandbox limits (--dangerously-bypass-approvals-and-sandbox)", badge: "Turbo"),
                AgentOptionChoice(value: "on-request", label: "On Request", description: "Ask for approval when needed (-a on-request -s workspace-write)"),
                AgentOptionChoice(value: "read-only", label: "Read-Only Review", description: "Allow read-only commands without modifying workspace (-s read-only)"),
            ],
            defaultMode: "on-request",
            workflows: [
                AgentOptionChoice(value: "/goal", label: "/goal", description: "Run with persistent goal tracking (enables --enable goals and prefixes /goal)", badge: "Goal"),
                AgentOptionChoice(value: "/plan", label: "/plan", description: "Enter planning mode to design before editing"),
                AgentOptionChoice(value: "/review", label: "/review", description: "Review current code changes"),
            ],
            toggles: [
                AgentOptionChoice(value: "--search", label: "Web Search", description: "Enable live web search tool (--search)"),
                AgentOptionChoice(value: "--worktree", label: "Isolated Git Worktree", description: "Run inside a new isolated Git worktree (--worktree)"),
            ]
        )

        let claudeSpec = AgentCapabilitySpec(
            targetId: "claude",
            models: [
                AgentModelOption(value: "opus", label: "Claude Opus", supportedEfforts: ["low", "medium", "high", "xhigh", "max"]),
                AgentModelOption(value: "sonnet", label: "Claude Sonnet", supportedEfforts: ["low", "medium", "high", "xhigh", "max"]),
                AgentModelOption(value: "haiku", label: "Claude Haiku", supportedEfforts: ["low", "medium", "high", "xhigh", "max"]),
            ],
            defaultModel: "opus",
            efforts: [
                AgentOptionChoice(value: "low", label: "Low", description: "Fast response"),
                AgentOptionChoice(value: "medium", label: "Medium", description: "Balanced reasoning"),
                AgentOptionChoice(value: "high", label: "High", description: "Deep reasoning"),
                AgentOptionChoice(value: "xhigh", label: "XHigh", description: "Extra-high reasoning"),
                AgentOptionChoice(value: "max", label: "Max", description: "Maximum reasoning depth"),
            ],
            defaultEffort: "medium",
            modes: [
                AgentOptionChoice(value: "auto", label: "Auto Mode", description: "Automatic permission approval (--permission-mode auto)"),
                AgentOptionChoice(value: "acceptEdits", label: "Accept Edits", description: "Automatically approve file edits (--permission-mode acceptEdits)"),
                AgentOptionChoice(value: "plan", label: "Plan Mode", description: "Read-only analysis and planning (--permission-mode plan)"),
                AgentOptionChoice(value: "manual", label: "Manual Approval", description: "Approve tool calls step by step (--permission-mode manual)"),
                AgentOptionChoice(value: "dontAsk", label: "Don't Ask", description: "Reject unapproved actions without prompting (--permission-mode dontAsk)"),
                AgentOptionChoice(value: "turbo", label: "Turbo (Skip Prompts)", description: "Bypass all permission checks and startup prompts (--dangerously-skip-permissions)", badge: "Turbo"),
            ],
            defaultMode: "auto",
            workflows: [
                AgentOptionChoice(value: "/plan", label: "/plan", description: "Start in plan mode to draft a detailed plan first"),
                AgentOptionChoice(value: "/review", label: "/review", description: "Review current code changes or PR defects (/code-review)"),
                AgentOptionChoice(value: "/security-review", label: "/security-review", description: "Run a security review on branch changes"),
            ],
            toggles: [
                AgentOptionChoice(value: "--worktree", label: "Isolated Git Worktree", description: "Run inside a new isolated Git worktree (--worktree)"),
            ]
        )

        let geminiSpec = AgentCapabilitySpec(
            targetId: "gemini",
            models: [
                AgentModelOption(value: "gemini-2.5-pro", label: "Gemini 2.5 Pro"),
                AgentModelOption(value: "gemini-2.5-flash", label: "Gemini 2.5 Flash"),
            ],
            defaultModel: "gemini-2.5-pro",
            efforts: [],
            defaultEffort: nil,
            modes: [
                AgentOptionChoice(value: "default", label: "Ask Before Acting", description: "Prompt before editing files or running commands (--approval-mode default)"),
                AgentOptionChoice(value: "auto_edit", label: "Accept Edits", description: "Automatically approve file edit tools (--approval-mode auto_edit)"),
                AgentOptionChoice(value: "plan", label: "Plan Mode", description: "Read-only planning and architecture analysis (--approval-mode plan)"),
                AgentOptionChoice(value: "turbo", label: "Turbo (YOLO)", description: "Skip all approvals and execute directly (--yolo)", badge: "Turbo"),
            ],
            defaultMode: "default",
            workflows: [],
            toggles: []
        )

        let mcpAgySpec = AgentCapabilitySpec(
            targetId: KnottyConstants.antigravityDesktopMcpTargetId,
            models: fallbackAgyModels + [
                AgentModelOption(value: "pro", label: "Pro (Auto)", supportedEfforts: []),
                AgentModelOption(value: "flash", label: "Flash (Fast)", supportedEfforts: []),
                AgentModelOption(value: "flash_lite", label: "Flash Lite", supportedEfforts: []),
            ],
            defaultModel: "gemini-2.5-pro",
            efforts: [
                AgentOptionChoice(value: "low", label: "Low", description: "Lightweight fast reasoning"),
                AgentOptionChoice(value: "medium", label: "Medium", description: "Balanced reasoning and speed"),
                AgentOptionChoice(value: "high", label: "High", description: "Deep reasoning"),
                AgentOptionChoice(value: "xhigh", label: "XHigh", description: "Extra-high reasoning depth"),
            ],
            defaultEffort: "high",
            modes: [],
            defaultMode: nil,
            workflows: agyWorkflows,
            toggles: []
        )

        return [
            "antigravity": antigravitySpec,
            "codex": codexSpec,
            "claude": claudeSpec,
            "gemini": geminiSpec,
            KnottyConstants.antigravityDesktopMcpTargetId: mcpAgySpec,
        ]
    }

    public static func createDemoExternalSessions(
        repoRoot: String = KnottyDemoData.defaultDemoRepoRoot,
        now: Date = Date()
    ) -> [ExternalAgentSession] {
        func iso(_ offsetSec: TimeInterval) -> String {
            formatISO8601Date(now.addingTimeInterval(offsetSec))
        }

        let parentDir = URL(fileURLWithPath: repoRoot).deletingLastPathComponent().path
        let webAppDir = "\(parentDir)/web-app"

        return [
            ExternalAgentSession(
                id: "4d374838-c4c8-4aa9-89e4-3bf946dec3a8",
                profileId: "antigravity",
                agentName: "Antigravity (agy)",
                title: "Improve native terminal scroll ergonomics & session import",
                preview: "Isolated scroll forwarding and enabled one-click historical session resume",
                workingDir: nil,
                updatedAt: iso(-180),
                status: "active",
                sizeText: "18.4 MB",
                alreadyImportedTaskId: nil
            ),
            ExternalAgentSession(
                id: "019d2f81-7b4c-78a1-9e11-7640b24a5e19",
                profileId: "codex",
                agentName: "OpenAI Codex",
                title: "Optimize WebSocket reconnect backoff & idempotent snapshot merge",
                preview: "Added jittered exponential backoff and regression tests in daemon/state.test.ts",
                workingDir: repoRoot,
                updatedAt: iso(-2700),
                status: "idle",
                sizeText: nil,
                alreadyImportedTaskId: nil
            ),
            ExternalAgentSession(
                id: "8f6c2e90-1a3d-4b28-b904-12c9a68e7d31",
                profileId: "claude",
                agentName: "Claude Code",
                title: "Refactor auth middleware JWT refresh concurrency tests",
                preview: "Verified single-flight refresh lock under concurrent 401 bursts",
                workingDir: webAppDir,
                updatedAt: iso(-9600),
                status: "idle",
                sizeText: nil,
                alreadyImportedTaskId: nil
            ),
            ExternalAgentSession(
                id: "9a1e7c44-5b20-41ef-8c32-08f5a2d190ab",
                profileId: "antigravity",
                agentName: "Antigravity (agy)",
                title: "Add multi-agent capability discovery and launch options panel",
                preview: "Wired /api/agent-capabilities models, effort levels, and slash workflows",
                workingDir: nil,
                updatedAt: iso(-54000),
                status: "idle",
                sizeText: "9.2 MB",
                alreadyImportedTaskId: "demo-task-4"
            ),
        ]
    }
}

// MARK: - MainActor Reactive Store

@MainActor
public final class KnottyStore: ObservableObject {
    @Published public private(set) var snapshot: AppStateSnapshot
    @Published public private(set) var logsByTaskId: [String: [AgentLogEntry]]
    @Published public private(set) var connectionMode: ConnectionMode = .connecting
    @Published public private(set) var mcpConfigs: McpClientConfigs
    @Published public private(set) var agentCapabilities: [String: AgentCapabilitySpec]
    @Published public private(set) var externalSessions: [ExternalAgentSession] = []
    @Published public private(set) var isLoadingExternalSessions: Bool = false
    @Published public private(set) var lastError: String?
    @Published public private(set) var isDaemonManagedByApp: Bool = false
    @Published public private(set) var tmuxAvailable: Bool = false
    @Published public private(set) var tmuxSessionName: String = "knotty"

    public let client: DaemonClient
    public let processManager: DaemonProcessManager
    public let soundPlayer: SoundPlayer
    public let repoRoot: String

    private let autoStartDaemon: Bool
    private var webSocketClient: DaemonWebSocketClient?
    private var startTask: Task<Void, Never>?
    private var wsListenerTask: Task<Void, Never>?
    private var settingsDebounceTask: Task<Void, Never>?
    private var pendingSettingsPatch = UpdateAppearanceSettingsInput()

    public init(
        daemonURL: URL = KnottyConstants.defaultDaemonURL,
        wsURL: URL? = nil,
        autoStartDaemon: Bool = true,
        soundPlayer: SoundPlayer = .shared,
        processManager: DaemonProcessManager? = nil
    ) {
        let resolvedRepoRoot = DaemonProcessManager.resolveRepoRoot()
            ?? FileManager.default.homeDirectoryForCurrentUser.path
        self.repoRoot = resolvedRepoRoot
        self.client = DaemonClient(baseURL: daemonURL, wsURL: wsURL)
        self.autoStartDaemon = autoStartDaemon
        self.soundPlayer = soundPlayer

        if let processManager {
            self.processManager = processManager
        } else {
            let host = daemonURL.host ?? KnottyConstants.defaultDaemonHost
            let port = daemonURL.port ?? KnottyConstants.defaultDaemonPort
            self.processManager = DaemonProcessManager(host: host, port: port)
        }

        self.snapshot = KnottyDemoData.createDemoSnapshot(repoRoot: resolvedRepoRoot)
        self.logsByTaskId = KnottyDemoData.createDemoLogs(repoRoot: resolvedRepoRoot)
        self.mcpConfigs = KnottyDemoData.createFallbackMcpConfigs(
            daemonURLString: daemonURL.absoluteString,
            repoRoot: resolvedRepoRoot
        )
        self.agentCapabilities = KnottyDemoData.createFallbackAgentCapabilities()
        self.externalSessions = KnottyDemoData.createDemoExternalSessions(repoRoot: resolvedRepoRoot)
    }

    // MARK: - Derived Read-Only Views

    public var tasks: [KnottyTask] { snapshot.tasks }

    public var sortedTasks: [KnottyTask] {
        sortTasksForCord(snapshot.tasks, knotLayout: snapshot.settings.knotLayout)
    }

    public var workspaces: [WorkspacePreset] { snapshot.workspaces }
    public var settings: AppearanceSettings { snapshot.settings }
    public var language: AppLanguage { snapshot.settings.language }
    public var agentProfiles: [AgentProfile] { snapshot.agentProfiles }
    public var runs: [AgentRun] { snapshot.runs }
    public var connectedAgents: [ConnectedAgent] { snapshot.connectedAgents }
    public var commands: [ControlCommand] { snapshot.commands }

    public var onlineConnectedAgents: [ConnectedAgent] {
        snapshot.connectedAgents.filter(\.isOnline)
    }

    public var hasOnlineAntigravityAgent: Bool {
        onlineConnectedAgents.contains(where: isAntigravityAgent)
    }

    public var activeTaskCount: Int {
        snapshot.tasks.filter { $0.status == .inProgress || $0.status == .paused }.count
    }

    public var completedTaskCount: Int {
        snapshot.tasks.filter { $0.status == .completed }.count
    }

    public var pendingTaskCount: Int {
        snapshot.tasks.filter { $0.status == .pending || $0.status == .failed }.count
    }

    public func logs(for taskId: String) -> [AgentLogEntry] {
        logsByTaskId[taskId] ?? []
    }

    public func latestRun(for taskId: String) -> AgentRun? {
        snapshot.runs.first(where: { $0.taskId == taskId })
    }

    public func resolveDefaultAgentTarget(for task: KnottyTask) -> AgentTarget? {
        KnottyCore.resolveDefaultAgentTarget(
            for: task,
            workspaces: snapshot.workspaces,
            profiles: snapshot.agentProfiles,
            connectedAgents: snapshot.connectedAgents
        )
    }

    public func visualMeta(for task: KnottyTask) -> TaskVisualMeta {
        getTaskVisualMeta(
            for: task,
            profiles: snapshot.agentProfiles,
            connectedAgents: snapshot.connectedAgents,
            language: snapshot.settings.language
        )
    }

    public func capabilitySpec(for target: AgentTarget) -> AgentCapabilitySpec? {
        guard let key = resolveCapabilityTargetKey(for: target, connectedAgents: snapshot.connectedAgents) else {
            return nil
        }
        return agentCapabilities[key]
    }

    // MARK: - Lifecycle

    public func start() {
        stop()
        connectionMode = .connecting
        lastError = nil

        startTask = Task { [weak self] in
            await self?.bootstrapAndConnect()
        }
    }

    public func stop() {
        startTask?.cancel()
        startTask = nil

        wsListenerTask?.cancel()
        wsListenerTask = nil

        settingsDebounceTask?.cancel()
        settingsDebounceTask = nil
        pendingSettingsPatch = UpdateAppearanceSettingsInput()

        if let ws = webSocketClient {
            webSocketClient = nil
            Task {
                await ws.disconnect()
            }
        }
    }

    public func reconnect() {
        start()
    }

    public func terminateDaemonIfOwned() {
        stop()
        processManager.terminateIfOwned()
        isDaemonManagedByApp = false
    }

    public func clearError() {
        lastError = nil
    }

    private func bootstrapAndConnect() async {
        var initialHealth: HealthResponse?
        if autoStartDaemon {
            do {
                let result = try await processManager.ensureRunning(client: client)
                if Task.isCancelled { return }
                switch result {
                case .alreadyRunning(let health):
                    isDaemonManagedByApp = false
                    initialHealth = health
                case .startedByApp(let health, _):
                    isDaemonManagedByApp = true
                    initialHealth = health
                }
            } catch {
                if Task.isCancelled { return }
                isDaemonManagedByApp = false
                // Graceful fallback to interactive Demo mode; WS loop will still reconnect if daemon appears.
                connectionMode = .demo
            }
        }

        if let initialHealth {
            applyHealth(initialHealth)
        }

        do {
            let state = try await client.fetchState()
            if Task.isCancelled { return }
            snapshot = state
            logsByTaskId = [:]
            connectionMode = .live
            lastError = nil
            Task { [weak self] in
                await self?.refreshHealth()
                await self?.refreshMcpConfig()
                await self?.refreshAgentCapabilities()
            }
        } catch {
            if Task.isCancelled { return }
            connectionMode = .demo
        }

        startWebSocketListener()
    }

    private func startWebSocketListener() {
        wsListenerTask?.cancel()
        let ws = DaemonWebSocketClient(wsURL: client.wsURL)
        webSocketClient = ws

        wsListenerTask = Task { [weak self] in
            let stream = await ws.updates()
            for await update in stream {
                if Task.isCancelled { break }
                self?.handleWebSocketUpdate(update)
            }
        }
    }

    private func handleWebSocketUpdate(_ update: DaemonWebSocketUpdate) {
        switch update {
        case .connected:
            connectionMode = .live
            lastError = nil
        case .disconnected:
            if connectionMode == .live {
                connectionMode = .connecting
            }
        case .event(let event):
            switch event {
            case .runLog(let entry, _):
                appendLogEntry(entry)
            case .stateSnapshot(let newSnapshot, _):
                let wasLive = (connectionMode == .live)
                snapshot = newSnapshot
                if !wasLive {
                    logsByTaskId = [:]
                }
                connectionMode = .live
                lastError = nil
                Task { [weak self] in
                    await self?.refreshHealth()
                    await self?.refreshMcpConfig()
                    await self?.refreshAgentCapabilities()
                }
            default:
                snapshot = Self.applyServerEvent(snapshot, event: event)
            }
        }
    }

    // MARK: - Pure Snapshot Reducer

    public static func applyServerEvent(
        _ prev: AppStateSnapshot,
        event: WebSocketServerEvent
    ) -> AppStateSnapshot {
        var next = prev
        switch event {
        case .stateSnapshot(let snap, _):
            return snap
        case .taskCreated(let task, _):
            if let idx = next.tasks.firstIndex(where: { $0.id == task.id }) {
                next.tasks[idx] = task
            } else {
                next.tasks.append(task)
            }
        case .taskUpdated(let task, _):
            if let idx = next.tasks.firstIndex(where: { $0.id == task.id }) {
                next.tasks[idx] = task
            } else {
                next.tasks.append(task)
            }
        case .taskDeleted(let id, _):
            next.tasks.removeAll { $0.id == id }
        case .tasksReordered(let taskIds, _):
            var orderMap: [String: Double] = [:]
            for (idx, id) in taskIds.enumerated() {
                orderMap[id] = Double(idx)
            }
            for i in next.tasks.indices {
                if let newOrder = orderMap[next.tasks[i].id] {
                    next.tasks[i].order = newOrder
                }
            }
        case .workspaceCreated(let ws, _):
            if let idx = next.workspaces.firstIndex(where: { $0.id == ws.id }) {
                next.workspaces[idx] = ws
            } else {
                next.workspaces.append(ws)
            }
        case .workspaceUpdated(let ws, _):
            if let idx = next.workspaces.firstIndex(where: { $0.id == ws.id }) {
                next.workspaces[idx] = ws
            }
        case .workspaceDeleted(let id, _):
            next.workspaces.removeAll { $0.id == id }
        case .settingsUpdated(let settings, _):
            next.settings = settings
        case .agentProfilesUpdated(let profiles, _):
            next.agentProfiles = profiles
        case .runStarted(let run, _), .runUpdated(let run, _):
            if let idx = next.runs.firstIndex(where: { $0.id == run.id }) {
                next.runs[idx] = run
            } else {
                next.runs.insert(run, at: 0)
                if next.runs.count > 60 {
                    next.runs = Array(next.runs.prefix(60))
                }
            }
        case .agentConnected(let agent, _), .agentUpdated(let agent, _):
            if let idx = next.connectedAgents.firstIndex(where: { $0.id == agent.id }) {
                next.connectedAgents[idx] = agent
            } else {
                next.connectedAgents.append(agent)
            }
        case .agentDisconnected(let id, _):
            if let idx = next.connectedAgents.firstIndex(where: { $0.id == id }) {
                next.connectedAgents[idx].status = .disconnected
            }
        case .commandCreated(let cmd, _), .commandUpdated(let cmd, _):
            if let idx = next.commands.firstIndex(where: { $0.id == cmd.id }) {
                next.commands[idx] = cmd
            } else {
                next.commands.insert(cmd, at: 0)
                if next.commands.count > 60 {
                    next.commands = Array(next.commands.prefix(60))
                }
            }
        case .runLog, .heartbeat, .error, .unknown:
            break
        }
        return next
    }

    // MARK: - Settings & Smooth Opacity Controls

    public func updateSettings(_ patch: UpdateAppearanceSettingsInput, immediate: Bool = false) {
        snapshot.settings = patch.applied(to: snapshot.settings)

        guard connectionMode == .live else { return }

        pendingSettingsPatch.merge(with: patch)
        settingsDebounceTask?.cancel()
        settingsDebounceTask = nil

        if immediate {
            let body = pendingSettingsPatch
            pendingSettingsPatch = UpdateAppearanceSettingsInput()
            guard !body.isEmpty else { return }
            Task { [weak self] in
                await self?.flushSettingsPatch(body)
            }
        } else {
            settingsDebounceTask = Task { [weak self] in
                do {
                    try await Task.sleep(nanoseconds: 120_000_000)
                } catch {
                    return
                }
                guard let self, !Task.isCancelled else { return }
                let body = self.pendingSettingsPatch
                self.pendingSettingsPatch = UpdateAppearanceSettingsInput()
                guard !body.isEmpty else { return }
                await self.flushSettingsPatch(body)
            }
        }
    }

    private func flushSettingsPatch(_ body: UpdateAppearanceSettingsInput) async {
        do {
            let updated = try await client.updateSettings(body)
            // Only overwrite if user isn't mid-drag on a newer debounced patch
            if pendingSettingsPatch.isEmpty {
                snapshot.settings = updated
            }
        } catch {
            lastError = error.localizedDescription
        }
    }

    public func setCordOpacity(_ value: Double, immediate: Bool = false) {
        let clamped = clampOpacity(
            value,
            min: KnottyConstants.cordOpacityMin,
            max: KnottyConstants.cordOpacityMax
        )
        updateSettings(UpdateAppearanceSettingsInput(cordOpacity: clamped), immediate: immediate)
    }

    public func adjustCordOpacity(delta: Double, immediate: Bool = false) {
        setCordOpacity(snapshot.settings.cordOpacity + delta, immediate: immediate)
    }

    public func setPanelOpacity(_ value: Double, immediate: Bool = false) {
        let clamped = clampOpacity(
            value,
            min: KnottyConstants.panelOpacityMin,
            max: KnottyConstants.panelOpacityMax
        )
        updateSettings(UpdateAppearanceSettingsInput(panelOpacity: clamped), immediate: immediate)
    }

    public func setHoverOpacityBoost(_ enabled: Bool, immediate: Bool = true) {
        updateSettings(UpdateAppearanceSettingsInput(hoverOpacityBoost: enabled), immediate: immediate)
    }

    public func setHoverOpacityTarget(_ value: Double, immediate: Bool = false) {
        let clamped = clampOpacity(
            value,
            min: KnottyConstants.cordOpacityMin,
            max: KnottyConstants.cordOpacityMax
        )
        updateSettings(UpdateAppearanceSettingsInput(hoverOpacityTarget: clamped), immediate: immediate)
    }

    public func setDockEdge(_ edge: DockEdge, immediate: Bool = true) {
        updateSettings(UpdateAppearanceSettingsInput(dockEdge: edge), immediate: immediate)
    }

    public func setCordPosition(x: Double?, y: Double, immediate: Bool = false) {
        updateSettings(
            UpdateAppearanceSettingsInput(cordX: .fromOptional(x), cordY: y),
            immediate: immediate
        )
    }

    public func setKnotLayout(_ layout: KnotLayout, immediate: Bool = true) {
        updateSettings(UpdateAppearanceSettingsInput(knotLayout: layout), immediate: immediate)
    }

    public func setTheme(_ theme: KnottyTheme, immediate: Bool = true) {
        updateSettings(UpdateAppearanceSettingsInput(theme: theme), immediate: immediate)
    }

    public func setSoundEnabled(_ enabled: Bool, immediate: Bool = true) {
        updateSettings(UpdateAppearanceSettingsInput(soundEnabled: enabled), immediate: immediate)
    }

    public func setDefaultWorkingDir(_ dir: String, immediate: Bool = true) {
        updateSettings(UpdateAppearanceSettingsInput(defaultWorkingDir: dir), immediate: immediate)
    }

    public func setExecutionMode(_ mode: ExecutionMode, immediate: Bool = true) {
        updateSettings(UpdateAppearanceSettingsInput(executionMode: mode), immediate: immediate)
    }

    public func setPanelWidthMode(_ mode: PanelWidthMode, immediate: Bool = true) {
        updateSettings(UpdateAppearanceSettingsInput(panelWidthMode: mode), immediate: immediate)
    }

    public func setLanguage(_ language: AppLanguage, immediate: Bool = true) {
        updateSettings(UpdateAppearanceSettingsInput(language: language), immediate: immediate)
    }

    public func applyHealth(_ health: HealthResponse) {
        tmuxAvailable = health.tmuxAvailable ?? false
        if let session = health.tmuxSession, !session.isEmpty {
            tmuxSessionName = session
        }
    }

    public func applySnapshotOverridesForPreview(
        task: KnottyTask,
        run: AgentRun? = nil,
        logs: [AgentLogEntry]? = nil
    ) {
        if let idx = snapshot.tasks.firstIndex(where: { $0.id == task.id }) {
            snapshot.tasks[idx] = task
        }
        if let run {
            if let idx = snapshot.runs.firstIndex(where: { $0.id == run.id }) {
                snapshot.runs[idx] = run
            } else {
                snapshot.runs.insert(run, at: 0)
            }
        }
        if let logs {
            logsByTaskId[task.id] = logs
        }
    }

    public func refreshHealth() async {
        do {
            let health = try await client.fetchHealth()
            applyHealth(health)
        } catch {
            // Keep existing tmux capability state on transient health check errors.
        }
    }

    // MARK: - Task CRUD & Knot Tie/Untie

    @discardableResult
    public func createTask(_ input: CreateTaskInput) async -> KnottyTask? {
        lastError = nil
        if connectionMode == .live {
            do {
                let res = try await client.createTask(input)
                applyTaskMutation(res)
                if input.autoDispatch == true && input.agentTarget.isAssigned {
                    soundPlayer.playDispatch(enabled: settings.soundEnabled)
                } else {
                    soundPlayer.playTie(enabled: settings.soundEnabled)
                }
                return res.task
            } catch {
                lastError = error.localizedDescription
                return nil
            }
        }

        // Interactive offline demo mode
        let nowIso = formatISO8601Date()
        let shouldDispatch = (input.autoDispatch == true) && input.agentTarget.isAssigned
        let runId = shouldDispatch ? makeLocalId("demo-run") : nil
        let nextOrder = (snapshot.tasks.map(\.order).max() ?? -1) + 1
        let newTask = KnottyTask(
            id: makeLocalId("demo-task"),
            title: input.title.trimmingCharacters(in: .whitespacesAndNewlines),
            description: input.description,
            status: shouldDispatch ? .inProgress : input.status,
            priority: input.priority,
            workingDir: input.workingDir,
            agentTarget: input.agentTarget,
            agentOptions: input.agentOptions?.normalizedOrNil(),
            resumeSessionId: input.resumeSessionId?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            progress: shouldDispatch ? 12 : input.progress,
            progressNote: shouldDispatch ? "Demo agent dispatched..." : input.progressNote,
            activeRunId: runId,
            order: input.order ?? nextOrder,
            createdAt: nowIso,
            updatedAt: nowIso,
            completedAt: input.status == .completed ? nowIso : nil
        )
        snapshot.tasks.append(newTask)

        if let runId {
            let (targetKind, targetId): (AgentRunTargetKind, String) = {
                switch input.agentTarget {
                case .cli(let id): return (.cli, id)
                case .mcp(let id): return (.mcp, id)
                case .none: return (.cli, "shell")
                }
            }()
            let useDemoTmux = (targetKind == .cli) && ((input.executionMode ?? settings.executionMode) == .tmux)
            let demoWindowNum = Int.random(in: 2...9)
            snapshot.runs.insert(
                AgentRun(
                    id: runId,
                    taskId: newTask.id,
                    targetKind: targetKind,
                    targetId: targetId,
                    workingDir: newTask.workingDir,
                    pid: Int.random(in: 20_000...70_000),
                    status: .running,
                    startedAt: nowIso,
                    tmuxSession: useDemoTmux ? tmuxSessionName : nil,
                    tmuxWindowId: useDemoTmux ? "@\(demoWindowNum)" : nil,
                    tmuxWindowName: useDemoTmux ? "\(targetId)-demo" : nil,
                    tmuxPaneId: useDemoTmux ? "%\(demoWindowNum)" : nil
                ),
                at: 0
            )
            appendLogEntry(
                AgentLogEntry(
                    id: makeLocalId("log"),
                    runId: runId,
                    taskId: newTask.id,
                    stream: .system,
                    text: "[Demo] Dispatched \"\(newTask.title)\" in \(newTask.workingDir ?? "(default dir)")",
                    timestamp: nowIso
                )
            )
            soundPlayer.playDispatch(enabled: settings.soundEnabled)
        } else {
            soundPlayer.playTie(enabled: settings.soundEnabled)
        }
        return newTask
    }

    public func updateTask(id: String, _ patch: UpdateTaskInput) async {
        lastError = nil
        let nowIso = formatISO8601Date()

        if let idx = snapshot.tasks.firstIndex(where: { $0.id == id }) {
            var updated = snapshot.tasks[idx]
            if let v = patch.title { updated.title = v }
            if let v = patch.description { updated.description = v }
            if let v = patch.status {
                updated.status = v
                if v == .completed {
                    if case .value(let explicit) = patch.completedAt {
                        updated.completedAt = explicit
                    } else {
                        updated.completedAt = nowIso
                    }
                } else {
                    updated.completedAt = nil
                }
            }
            if let v = patch.priority { updated.priority = v }
            switch patch.workingDir {
            case .omit: break
            case .null: updated.workingDir = nil
            case .value(let v): updated.workingDir = v
            }
            if let v = patch.agentTarget { updated.agentTarget = v }
            switch patch.agentOptions {
            case .omit: break
            case .null: updated.agentOptions = nil
            case .value(let v): updated.agentOptions = v.normalizedOrNil()
            }
            switch patch.resumeSessionId {
            case .omit: break
            case .null: updated.resumeSessionId = nil
            case .value(let v): updated.resumeSessionId = v.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
            }
            switch patch.sessionProfileId {
            case .omit: break
            case .null: updated.sessionProfileId = nil
            case .value(let v): updated.sessionProfileId = v.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
            }
            switch patch.sessionBoundAt {
            case .omit: break
            case .null: updated.sessionBoundAt = nil
            case .value(let v): updated.sessionBoundAt = v
            }
            if let v = patch.initialPromptDispatched { updated.initialPromptDispatched = v }
            if let v = patch.agentActivity {
                updated.agentActivity = v
                updated.agentActivityUpdatedAt = nowIso
            }
            switch patch.agentActivityDetail {
            case .omit: break
            case .null: updated.agentActivityDetail = nil
            case .value(let v): updated.agentActivityDetail = v
            }
            switch patch.progress {
            case .omit: break
            case .null: updated.progress = nil
            case .value(let v): updated.progress = v
            }
            switch patch.progressNote {
            case .omit: break
            case .null: updated.progressNote = nil
            case .value(let v): updated.progressNote = v
            }
            switch patch.activeRunId {
            case .omit: break
            case .null: updated.activeRunId = nil
            case .value(let v): updated.activeRunId = v
            }
            if let v = patch.order { updated.order = v }
            switch patch.completedAt {
            case .omit: break
            case .null: updated.completedAt = nil
            case .value(let v): updated.completedAt = v
            }
            updated.updatedAt = nowIso
            snapshot.tasks[idx] = updated
        }

        if connectionMode == .live {
            do {
                let serverTask = try await client.updateTask(id: id, patch)
                if let idx = snapshot.tasks.firstIndex(where: { $0.id == id }) {
                    snapshot.tasks[idx] = serverTask
                }
            } catch {
                lastError = error.localizedDescription
            }
        }
    }

    public func toggleTaskCompleted(_ task: KnottyTask) async {
        let completing = (task.status != .completed)
        let nextStatus: TaskStatus = completing ? .completed : .pending
        if completing {
            soundPlayer.playTie(enabled: settings.soundEnabled)
        } else {
            soundPlayer.playUntie(enabled: settings.soundEnabled)
        }
        await updateTask(
            id: task.id,
            UpdateTaskInput(
                status: nextStatus,
                progress: completing ? .value(100) : .null
            )
        )
    }

    public func deleteTask(id: String) async {
        lastError = nil
        snapshot.tasks.removeAll { $0.id == id }
        logsByTaskId.removeValue(forKey: id)
        if connectionMode == .live {
            do {
                _ = try await client.deleteTask(id: id)
            } catch {
                lastError = error.localizedDescription
            }
        }
    }

    public func clearCompleted() async {
        lastError = nil
        let hadCompleted = snapshot.tasks.contains { $0.status == .completed }
        if hadCompleted {
            soundPlayer.playSnip(enabled: settings.soundEnabled)
        }
        let completedIds = Set(snapshot.tasks.filter { $0.status == .completed }.map(\.id))
        snapshot.tasks.removeAll { $0.status == .completed }
        for id in completedIds {
            logsByTaskId.removeValue(forKey: id)
        }
        if connectionMode == .live {
            do {
                _ = try await client.clearCompleted()
            } catch {
                lastError = error.localizedDescription
            }
        }
    }

    public func reorderTasks(taskIds: [String]) async {
        lastError = nil
        var orderMap: [String: Double] = [:]
        for (idx, id) in taskIds.enumerated() {
            orderMap[id] = Double(idx)
        }
        for i in snapshot.tasks.indices {
            if let newOrder = orderMap[snapshot.tasks[i].id] {
                snapshot.tasks[i].order = newOrder
            }
        }
        if connectionMode == .live {
            do {
                let reordered = try await client.reorderTasks(taskIds: taskIds)
                snapshot.tasks = reordered
            } catch {
                lastError = error.localizedDescription
            }
        }
    }

    // MARK: - Agent Execution & Reverse Control

    public func unbindTaskSession(id taskId: String) async {
        await updateTask(
            id: taskId,
            UpdateTaskInput(
                resumeSessionId: .null,
                sessionProfileId: .null,
                sessionBoundAt: .null,
                initialPromptDispatched: false
            )
        )
    }

    @discardableResult
    public func dispatchTask(
        id taskId: String,
        workingDir: String? = nil,
        target: AgentTarget? = nil,
        agentOptions: AgentLaunchOptions? = nil,
        resumeSessionId: String? = nil,
        freshSession: Bool? = nil,
        followUpPrompt: String? = nil,
        executionMode: ExecutionMode? = nil
    ) async -> DispatchTaskOutcome {
        let input = DispatchTaskInput(
            agentTarget: target,
            agentOptions: agentOptions.map { .value($0) } ?? .omit,
            resumeSessionId: resumeSessionId.map { .value($0) } ?? .omit,
            workingDir: workingDir.map { .value($0) } ?? .omit,
            followUpPrompt: followUpPrompt,
            executionMode: executionMode,
            freshSession: freshSession
        )
        return await dispatchTask(id: taskId, input)
    }

    @discardableResult
    public func dispatchTask(id taskId: String, _ input: DispatchTaskInput) async -> DispatchTaskOutcome {
        lastError = nil
        let targetTask = snapshot.tasks.first(where: { $0.id == taskId })
        let resolvedTarget: AgentTarget? = {
            if let explicit = input.agentTarget, explicit.isAssigned {
                return explicit
            }
            if let targetTask {
                return resolveDefaultAgentTarget(for: targetTask)
            }
            return nil
        }()

        if connectionMode == .live {
            do {
                var body = input
                if let resolvedTarget {
                    body.agentTarget = resolvedTarget
                }
                let res = try await client.dispatchTask(id: taskId, body)
                applyTaskMutation(res)
                soundPlayer.playDispatch(enabled: settings.soundEnabled)
                return .dispatched
            } catch let clientError as KnottyClientError {
                lastError = clientError.localizedDescription
                if case .httpError(statusCode: 409, _, code: let code) = clientError,
                   code == "ANTIGRAVITY_DESKTOP_OFFLINE"
                {
                    return .antigravityDesktopOffline
                }
                return .failed
            } catch {
                lastError = error.localizedDescription
                return .failed
            }
        }

        // Demo mode dispatch
        guard let idx = snapshot.tasks.firstIndex(where: { $0.id == taskId }) else { return .failed }
        let nowIso = formatISO8601Date()
        let runId = makeLocalId("demo-run")
        let demoTarget = resolvedTarget ?? .cli(profileId: "claude")
        if isAntigravityDesktopMcpTarget(demoTarget) && !hasOnlineAntigravityAgent {
            return .antigravityDesktopOffline
        }
        let workdir: String? = {
            switch input.workingDir {
            case .value(let v): return v
            case .null: return nil
            case .omit:
                if let existing = snapshot.tasks[idx].workingDir, !existing.isEmpty {
                    return existing
                }
                return snapshot.settings.defaultWorkingDir.isEmpty ? nil : snapshot.settings.defaultWorkingDir
            }
        }()

        if input.freshSession == true {
            snapshot.tasks[idx].resumeSessionId = nil
            snapshot.tasks[idx].sessionProfileId = nil
            snapshot.tasks[idx].sessionBoundAt = nil
            snapshot.tasks[idx].initialPromptDispatched = false
        }
        snapshot.tasks[idx].status = .inProgress
        snapshot.tasks[idx].agentTarget = demoTarget
        switch input.agentOptions {
        case .omit: break
        case .null: snapshot.tasks[idx].agentOptions = nil
        case .value(let v): snapshot.tasks[idx].agentOptions = v.normalizedOrNil()
        }
        switch input.resumeSessionId {
        case .omit: break
        case .null: snapshot.tasks[idx].resumeSessionId = nil
        case .value(let v): snapshot.tasks[idx].resumeSessionId = v.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
        }
        snapshot.tasks[idx].workingDir = workdir
        snapshot.tasks[idx].activeRunId = runId
        snapshot.tasks[idx].initialPromptDispatched = true
        snapshot.tasks[idx].agentActivity = .working
        snapshot.tasks[idx].agentActivityDetail = input.followUpPrompt?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty ?? "Agent running..."
        snapshot.tasks[idx].agentActivityUpdatedAt = nowIso
        snapshot.tasks[idx].progress = 18
        snapshot.tasks[idx].progressNote = "Agent running..."
        snapshot.tasks[idx].updatedAt = nowIso

        let (kind, targetId): (AgentRunTargetKind, String) = {
            switch demoTarget {
            case .cli(let pid): return (.cli, pid)
            case .mcp(let aid): return (.mcp, aid)
            case .none: return (.cli, "claude")
            }
        }()

        let useDemoTmux = (kind == .cli) && ((input.executionMode ?? settings.executionMode) == .tmux)
        let demoWindowNum = Int.random(in: 2...9)
        snapshot.runs.insert(
            AgentRun(
                id: runId,
                taskId: taskId,
                targetKind: kind,
                targetId: targetId,
                workingDir: workdir,
                pid: Int.random(in: 30_000...70_000),
                status: .running,
                startedAt: nowIso,
                tmuxSession: useDemoTmux ? tmuxSessionName : nil,
                tmuxWindowId: useDemoTmux ? "@\(demoWindowNum)" : nil,
                tmuxWindowName: useDemoTmux ? "\(targetId)-demo" : nil,
                tmuxPaneId: useDemoTmux ? "%\(demoWindowNum)" : nil
            ),
            at: 0
        )

        appendLogEntry(
            AgentLogEntry(
                id: makeLocalId("log"),
                runId: runId,
                taskId: taskId,
                stream: .system,
                text: "[Demo] Started \(targetId) in \(workdir ?? "/")",
                timestamp: nowIso
            )
        )
        soundPlayer.playDispatch(enabled: settings.soundEnabled)
        return .dispatched
    }

    public func pauseTask(id taskId: String) async {
        lastError = nil
        if connectionMode == .live {
            do {
                let res = try await client.pauseTask(id: taskId)
                applyTaskMutation(res)
            } catch {
                lastError = error.localizedDescription
            }
            return
        }

        let nowIso = formatISO8601Date()
        if let idx = snapshot.tasks.firstIndex(where: { $0.id == taskId }) {
            if let runId = snapshot.tasks[idx].activeRunId {
                appendLogEntry(
                    AgentLogEntry(
                        id: makeLocalId("log"),
                        runId: runId,
                        taskId: taskId,
                        stream: .system,
                        text: "[Demo] Paused execution (SIGSTOP)",
                        timestamp: nowIso
                    )
                )
            }
            snapshot.tasks[idx].status = .paused
            snapshot.tasks[idx].agentActivity = .idle
            snapshot.tasks[idx].progressNote = "Paused by user"
            snapshot.tasks[idx].updatedAt = nowIso
        }
    }

    public func resumeTask(id taskId: String) async {
        lastError = nil
        if connectionMode == .live {
            do {
                let res = try await client.resumeTask(id: taskId)
                applyTaskMutation(res)
            } catch {
                lastError = error.localizedDescription
            }
            return
        }

        let nowIso = formatISO8601Date()
        if let idx = snapshot.tasks.firstIndex(where: { $0.id == taskId }) {
            if let runId = snapshot.tasks[idx].activeRunId {
                appendLogEntry(
                    AgentLogEntry(
                        id: makeLocalId("log"),
                        runId: runId,
                        taskId: taskId,
                        stream: .system,
                        text: "[Demo] Resumed execution (SIGCONT)",
                        timestamp: nowIso
                    )
                )
            }
            snapshot.tasks[idx].status = .inProgress
            snapshot.tasks[idx].agentActivity = .working
            snapshot.tasks[idx].progressNote = "Resumed..."
            snapshot.tasks[idx].updatedAt = nowIso
        }
    }

    public func cancelTask(id taskId: String) async {
        lastError = nil
        if connectionMode == .live {
            do {
                let res = try await client.cancelTask(id: taskId)
                applyTaskMutation(res)
            } catch {
                lastError = error.localizedDescription
            }
            return
        }

        let nowIso = formatISO8601Date()
        if let idx = snapshot.tasks.firstIndex(where: { $0.id == taskId }) {
            if let runId = snapshot.tasks[idx].activeRunId {
                appendLogEntry(
                    AgentLogEntry(
                        id: makeLocalId("log"),
                        runId: runId,
                        taskId: taskId,
                        stream: .system,
                        text: "[Demo] Cancelled active agent run",
                        timestamp: nowIso
                    )
                )
            }
            snapshot.tasks[idx].status = .pending
            snapshot.tasks[idx].activeRunId = nil
            snapshot.tasks[idx].agentActivity = .idle
            snapshot.tasks[idx].progress = nil
            snapshot.tasks[idx].progressNote = "Cancelled"
            snapshot.tasks[idx].updatedAt = nowIso
        }
    }

    public func steerTask(id taskId: String, message: String) async {
        let trimmed = message.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        lastError = nil

        if connectionMode == .live {
            do {
                let res = try await client.steerTask(id: taskId, message: trimmed)
                applyTaskMutation(res)
            } catch {
                lastError = error.localizedDescription
            }
            return
        }

        let now = Date()
        let runId = snapshot.tasks.first(where: { $0.id == taskId })?.activeRunId ?? makeLocalId("demo-run")
        appendLogEntry(
            AgentLogEntry(
                id: makeLocalId("log"),
                runId: runId,
                taskId: taskId,
                stream: .steer,
                text: trimmed,
                timestamp: formatISO8601Date(now)
            )
        )
        appendLogEntry(
            AgentLogEntry(
                id: makeLocalId("log"),
                runId: runId,
                taskId: taskId,
                stream: .stdout,
                text: "[Demo Agent] Received steering instruction: \"\(trimmed)\"",
                timestamp: formatISO8601Date(now.addingTimeInterval(0.25))
            )
        )
    }

    @discardableResult
    public func focusTask(_ task: KnottyTask) async -> TaskFocusResponse? {
        lastError = nil

        if connectionMode == .live {
            do {
                return try await client.focusTask(id: task.id)
            } catch let clientError as KnottyClientError {
                let isZh = (settings.language == .zhCN)
                if case .httpError(_, _, code: let code) = clientError {
                    switch code {
                    case "TMUX_WINDOW_CLOSED":
                        lastError = isZh
                            ? "该任务的 tmux 子窗口已关闭，可点击「派发」重新启动或在「日志」查看输出"
                            : "This task's tmux window is closed. Click Dispatch to restart or inspect Logs."
                    case "TMUX_UNAVAILABLE":
                        lastError = isZh
                            ? "本机未检测到 tmux，请在设置中切换到后台模式或安装 tmux"
                            : "tmux was not detected locally. Switch to Background mode in Settings or install tmux."
                    case "NO_FOCUSABLE_WINDOW":
                        lastError = isZh
                            ? "该任务尚未启动可切入的窗口，点击「派发」即可在 tmux 子窗口运行"
                            : "No active terminal window yet. Click Dispatch to launch in tmux."
                    default:
                        lastError = clientError.localizedDescription
                    }
                } else {
                    lastError = clientError.localizedDescription
                }
                return nil
            } catch {
                lastError = error.localizedDescription
                return nil
            }
        }

        // Interactive demo mode
        let isZh = (settings.language == .zhCN)
        if let run = latestRun(for: task.id), let windowId = run.tmuxWindowId {
            let winName = run.tmuxWindowName ?? windowId
            return TaskFocusResponse(
                focused: true,
                mechanism: TaskFocusMechanism.iterm2.rawValue,
                session: run.tmuxSession ?? tmuxSessionName,
                windowId: windowId,
                message: isZh
                    ? "[Demo] 已在 iTerm2 切入 tmux 窗口 · \(winName)"
                    : "[Demo] Focused tmux window in iTerm2 · \(winName)"
            )
        }

        if isAntigravityMcpTask(task, connectedAgents: snapshot.connectedAgents) {
            return TaskFocusResponse(
                focused: true,
                mechanism: TaskFocusMechanism.antigravity.rawValue,
                session: nil,
                windowId: nil,
                message: isZh
                    ? "[Demo] 已聚焦 Antigravity 桌面端"
                    : "[Demo] Focused Antigravity Desktop"
            )
        }

        lastError = isZh
            ? "该任务尚未启动可切入的 tmux 窗口，点击「派发」即可运行"
            : "No active tmux window for this task yet. Click Dispatch to run it."
        return nil
    }

    /// Hydrates historical CLI/MCP/completed/failed logs for a task via `GET /api/tasks/:id`
    /// and merges them seamlessly with any live WebSocket logs already buffered.
    public func hydrateTaskLogs(taskId: String) async {
        guard connectionMode == .live else { return }
        do {
            let detail = try await client.getTaskDetail(id: taskId)
            let existing = logsByTaskId[taskId] ?? []
            let fetchedIds = Set(detail.logs.map(\.id))
            let merged = (detail.logs + existing.filter { !fetchedIds.contains($0.id) })
            logsByTaskId[taskId] = Array(merged.suffix(300))

            if let idx = snapshot.tasks.firstIndex(where: { $0.id == detail.task.id }) {
                snapshot.tasks[idx] = detail.task
            }
            for run in detail.runs {
                if let rIdx = snapshot.runs.firstIndex(where: { $0.id == run.id }) {
                    snapshot.runs[rIdx] = run
                } else {
                    snapshot.runs.insert(run, at: 0)
                }
            }
            if snapshot.runs.count > 60 {
                snapshot.runs = Array(snapshot.runs.prefix(60))
            }
        } catch {
            // Silently ignore if task detail was deleted or unavailable.
        }
    }

    public func loadTaskLogs(taskId: String) async {
        await hydrateTaskLogs(taskId: taskId)
    }

    // MARK: - Workspaces, Agent Profiles, MCP Commands & Config

    public func createWorkspace(_ input: CreateWorkspacePresetInput) async {
        lastError = nil
        if connectionMode == .live {
            do {
                let ws = try await client.createWorkspace(input)
                snapshot.workspaces.removeAll { $0.id == ws.id }
                snapshot.workspaces.append(ws)
            } catch {
                lastError = error.localizedDescription
            }
            return
        }

        snapshot.workspaces.append(
            WorkspacePreset(
                id: makeLocalId("ws"),
                name: input.name.trimmingCharacters(in: .whitespacesAndNewlines),
                path: input.path.trimmingCharacters(in: .whitespacesAndNewlines),
                defaultAgentProfileId: input.defaultAgentProfileId,
                color: input.color,
                lastUsedAt: formatISO8601Date()
            )
        )
    }

    public func updateWorkspace(id: String, _ input: UpdateWorkspacePresetInput) async {
        lastError = nil
        if let idx = snapshot.workspaces.firstIndex(where: { $0.id == id }) {
            if let v = input.name { snapshot.workspaces[idx].name = v }
            if let v = input.path { snapshot.workspaces[idx].path = v }
            switch input.defaultAgentProfileId {
            case .omit: break
            case .null: snapshot.workspaces[idx].defaultAgentProfileId = nil
            case .value(let v): snapshot.workspaces[idx].defaultAgentProfileId = v
            }
            if let v = input.color { snapshot.workspaces[idx].color = v }
            switch input.lastUsedAt {
            case .omit: break
            case .null: snapshot.workspaces[idx].lastUsedAt = nil
            case .value(let v): snapshot.workspaces[idx].lastUsedAt = v
            }
        }
        if connectionMode == .live {
            do {
                let updated = try await client.updateWorkspace(id: id, input)
                if let idx = snapshot.workspaces.firstIndex(where: { $0.id == id }) {
                    snapshot.workspaces[idx] = updated
                }
            } catch {
                lastError = error.localizedDescription
            }
        }
    }

    public func deleteWorkspace(id: String) async {
        lastError = nil
        snapshot.workspaces.removeAll { $0.id == id }
        if connectionMode == .live {
            do {
                _ = try await client.deleteWorkspace(id: id)
            } catch {
                lastError = error.localizedDescription
            }
        }
    }

    public func createAgentProfile(_ input: CreateAgentProfileInput) async {
        lastError = nil
        if connectionMode == .live {
            do {
                let profile = try await client.createAgentProfile(input)
                snapshot.agentProfiles.removeAll { $0.id == profile.id }
                snapshot.agentProfiles.append(profile)
            } catch {
                lastError = error.localizedDescription
            }
            return
        }

        let trimmedId = input.id?.trimmingCharacters(in: .whitespacesAndNewlines)
        snapshot.agentProfiles.append(
            AgentProfile(
                id: (trimmedId?.isEmpty == false ? trimmedId! : makeLocalId("agent")),
                name: input.name.trimmingCharacters(in: .whitespacesAndNewlines),
                command: input.command.trimmingCharacters(in: .whitespacesAndNewlines),
                argsTemplate: input.argsTemplate,
                interactiveArgsTemplate: input.interactiveArgsTemplate,
                description: input.description,
                supportsStdin: input.supportsStdin,
                builtIn: false,
                detected: true
            )
        )
    }

    public func updateAgentProfile(id: String, _ input: UpdateAgentProfileInput) async {
        lastError = nil
        if let idx = snapshot.agentProfiles.firstIndex(where: { $0.id == id }) {
            if let v = input.name { snapshot.agentProfiles[idx].name = v }
            if let v = input.command { snapshot.agentProfiles[idx].command = v }
            if let v = input.argsTemplate { snapshot.agentProfiles[idx].argsTemplate = v }
            if let v = input.interactiveArgsTemplate { snapshot.agentProfiles[idx].interactiveArgsTemplate = v }
            if let v = input.description { snapshot.agentProfiles[idx].description = v }
            if let v = input.supportsStdin { snapshot.agentProfiles[idx].supportsStdin = v }
        }
        if connectionMode == .live {
            do {
                let updated = try await client.updateAgentProfile(id: id, input)
                if let idx = snapshot.agentProfiles.firstIndex(where: { $0.id == id }) {
                    snapshot.agentProfiles[idx] = updated
                }
            } catch {
                lastError = error.localizedDescription
            }
        }
    }

    public func deleteAgentProfile(id: String) async {
        lastError = nil
        snapshot.agentProfiles.removeAll { $0.id == id }
        if connectionMode == .live {
            do {
                _ = try await client.deleteAgentProfile(id: id)
            } catch {
                lastError = error.localizedDescription
            }
        }
    }

    public func sendAgentCommand(
        agentId: String,
        type: ControlCommandType,
        payload: [String: JSONValue] = [:],
        taskId: String? = nil
    ) async {
        lastError = nil
        if connectionMode == .live {
            do {
                let cmd = try await client.sendAgentCommand(
                    agentId: agentId,
                    CreateControlCommandInput(type: type, taskId: taskId, payload: payload)
                )
                snapshot.commands.removeAll { $0.id == cmd.id }
                snapshot.commands.insert(cmd, at: 0)
                if snapshot.commands.count > 60 {
                    snapshot.commands = Array(snapshot.commands.prefix(60))
                }
            } catch {
                lastError = error.localizedDescription
            }
            return
        }

        let nowIso = formatISO8601Date()
        if let idx = snapshot.connectedAgents.firstIndex(where: { $0.id == agentId }) {
            switch type {
            case .pause: snapshot.connectedAgents[idx].status = .paused
            case .cancel: snapshot.connectedAgents[idx].status = .idle
            case .dispatchTask, .resume: snapshot.connectedAgents[idx].status = .busy
            case .steer, .changeWorkdir: break
            }
            snapshot.connectedAgents[idx].lastHeartbeatAt = nowIso
        }

        let demoCmd = ControlCommand(
            id: makeLocalId("demo-cmd"),
            agentId: agentId,
            taskId: taskId,
            type: type,
            payload: payload,
            status: .acked,
            createdAt: nowIso,
            deliveredAt: nowIso,
            ackedAt: nowIso,
            result: .string("[Demo] Executed \(type.rawValue)")
        )
        snapshot.commands.insert(demoCmd, at: 0)
        if snapshot.commands.count > 60 {
            snapshot.commands = Array(snapshot.commands.prefix(60))
        }
    }

    public func refreshMcpConfig() async {
        do {
            let res = try await client.fetchMcpConfig()
            mcpConfigs = res.configs
        } catch {
            // Keep existing fallback/cached MCP config snippets.
        }
    }

    public func refreshAgentCapabilities(refresh: Bool = false) async {
        do {
            let res = try await client.fetchAgentCapabilities(refresh: refresh)
            if !res.capabilities.isEmpty {
                agentCapabilities = res.capabilities
            }
        } catch {
            // Keep existing fallback/cached capability specs.
        }
    }

    // MARK: - Historical External Agent Session Discovery & Import

    public func refreshExternalSessions(
        profileId: String? = nil,
        query: String? = nil,
        limit: Int = 40
    ) async {
        isLoadingExternalSessions = true
        defer { isLoadingExternalSessions = false }

        let normalizedProfile: String? = {
            guard let raw = profileId?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !raw.isEmpty,
                  raw.lowercased() != "all"
            else {
                return nil
            }
            return raw
        }()
        let normalizedQuery = query?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty

        if connectionMode == .live {
            do {
                let res = try await client.fetchExternalSessions(
                    profileId: normalizedProfile ?? "all",
                    query: normalizedQuery,
                    limit: limit
                )
                externalSessions = res.sessions
                lastError = nil
            } catch {
                lastError = error.localizedDescription
            }
            return
        }

        // Demo mode local discovery fallback with live task cross-referencing
        var sessions = KnottyDemoData.createDemoExternalSessions(repoRoot: repoRoot)
        let importedBySessionId: [String: String] = Dictionary(
            snapshot.tasks.compactMap { task in
                guard let sid = task.resumeSessionId?.trimmingCharacters(in: .whitespacesAndNewlines),
                      !sid.isEmpty
                else {
                    return nil
                }
                return (sid, task.id)
            },
            uniquingKeysWith: { first, _ in first }
        )

        for idx in sessions.indices {
            if let existingTaskId = importedBySessionId[sessions[idx].id] {
                sessions[idx].alreadyImportedTaskId = existingTaskId
            }
        }

        if let normalizedProfile {
            sessions = sessions.filter { $0.profileId.lowercased() == normalizedProfile.lowercased() }
        }
        if let normalizedQuery {
            let needle = normalizedQuery.lowercased()
            sessions = sessions.filter { session in
                session.title.lowercased().contains(needle)
                    || (session.preview?.lowercased().contains(needle) ?? false)
                    || (session.workingDir?.lowercased().contains(needle) ?? false)
                    || session.id.lowercased().contains(needle)
                    || session.agentName.lowercased().contains(needle)
            }
        }
        externalSessions = Array(sessions.prefix(max(1, limit)))
    }

    @discardableResult
    public func importExternalSession(_ input: ImportExternalSessionInput) async -> TaskMutationResponse? {
        lastError = nil
        let cleanSessionId = input.sessionId.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanProfileId = input.profileId.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanTitle = input.title.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanDescription = input.description?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
        let cleanWorkingDir = input.workingDir?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty

        guard !cleanSessionId.isEmpty, !cleanProfileId.isEmpty, !cleanTitle.isEmpty else {
            return nil
        }

        let normalizedInput = ImportExternalSessionInput(
            sessionId: cleanSessionId,
            profileId: cleanProfileId,
            title: cleanTitle,
            description: cleanDescription,
            workingDir: cleanWorkingDir,
            priority: input.priority,
            agentOptions: input.agentOptions?.normalizedOrNil(),
            autoDispatch: input.autoDispatch
        )

        if connectionMode == .live {
            do {
                let res = try await client.importExternalSession(normalizedInput)
                applyTaskMutation(res)
                markExternalSessionImported(sessionId: cleanSessionId, taskId: res.task.id)
                if normalizedInput.autoDispatch == true {
                    soundPlayer.playDispatch(enabled: settings.soundEnabled)
                } else {
                    soundPlayer.playTie(enabled: settings.soundEnabled)
                }
                return res
            } catch {
                lastError = error.localizedDescription
                return nil
            }
        }

        // Interactive offline Demo mode import
        let nowIso = formatISO8601Date()
        let shouldDispatch = (normalizedInput.autoDispatch == true)
        let resolvedDir = cleanWorkingDir ?? settings.defaultWorkingDir.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
        let runId = shouldDispatch ? makeLocalId("demo-run") : nil
        let nextOrder = (snapshot.tasks.map(\.order).max() ?? -1) + 1
        let profileDisplay = snapshot.agentProfiles.first(where: { $0.id == cleanProfileId })?.name ?? cleanProfileId

        let task = KnottyTask(
            id: makeLocalId("demo-task"),
            title: cleanTitle,
            description: cleanDescription ?? "",
            status: shouldDispatch ? .inProgress : .pending,
            priority: normalizedInput.priority ?? .normal,
            workingDir: resolvedDir,
            agentTarget: .cli(profileId: cleanProfileId),
            agentOptions: normalizedInput.agentOptions,
            resumeSessionId: cleanSessionId,
            sessionProfileId: cleanProfileId,
            sessionBoundAt: nowIso,
            initialPromptDispatched: shouldDispatch,
            agentActivity: shouldDispatch ? .working : .idle,
            agentActivityUpdatedAt: nowIso,
            progress: shouldDispatch ? 15 : nil,
            progressNote: shouldDispatch
                ? (settings.language == .zhCN
                    ? "已续接 \(profileDisplay) 历史对话 · 可随时切入或输入引导"
                    : "Resumed \(profileDisplay) session · jump in or steer anytime")
                : nil,
            activeRunId: runId,
            order: nextOrder,
            createdAt: nowIso,
            updatedAt: nowIso,
            completedAt: nil
        )
        snapshot.tasks.append(task)

        var createdRun: AgentRun? = nil
        if let runId {
            let useDemoTmux = (settings.executionMode == .tmux)
            let demoWindowNum = Int.random(in: 2...9)
            let run = AgentRun(
                id: runId,
                taskId: task.id,
                targetKind: .cli,
                targetId: cleanProfileId,
                workingDir: resolvedDir,
                pid: Int.random(in: 20_000...70_000),
                status: .running,
                startedAt: nowIso,
                tmuxSession: useDemoTmux ? tmuxSessionName : nil,
                tmuxWindowId: useDemoTmux ? "@\(demoWindowNum)" : nil,
                tmuxWindowName: useDemoTmux ? "\(cleanProfileId)-resume" : nil,
                tmuxPaneId: useDemoTmux ? "%\(demoWindowNum)" : nil
            )
            snapshot.runs.insert(run, at: 0)
            createdRun = run
            appendLogEntry(
                AgentLogEntry(
                    id: makeLocalId("log"),
                    runId: runId,
                    taskId: task.id,
                    stream: .system,
                    text: "[Demo] Resumed \(profileDisplay) session \(cleanSessionId.prefix(8)) in \(resolvedDir ?? "(default dir)")",
                    timestamp: nowIso
                )
            )
            soundPlayer.playDispatch(enabled: settings.soundEnabled)
        } else {
            soundPlayer.playTie(enabled: settings.soundEnabled)
        }

        markExternalSessionImported(sessionId: cleanSessionId, taskId: task.id)
        return TaskMutationResponse(task: task, run: createdRun)
    }

    private func markExternalSessionImported(sessionId: String, taskId: String) {
        if let idx = externalSessions.firstIndex(where: { $0.id == sessionId }) {
            externalSessions[idx].alreadyImportedTaskId = taskId
        }
    }

    // MARK: - Internal Helpers

    private func appendLogEntry(_ entry: AgentLogEntry) {
        var existing = logsByTaskId[entry.taskId] ?? []
        guard !existing.contains(where: { $0.id == entry.id }) else { return }
        existing.append(entry)
        if existing.count > 300 {
            existing = Array(existing.suffix(300))
        }
        logsByTaskId[entry.taskId] = existing
    }

    private func applyTaskMutation(_ res: TaskMutationResponse) {
        if let idx = snapshot.tasks.firstIndex(where: { $0.id == res.task.id }) {
            snapshot.tasks[idx] = res.task
        } else {
            snapshot.tasks.append(res.task)
        }
        if let run = res.run {
            snapshot.runs.removeAll { $0.id == run.id }
            snapshot.runs.insert(run, at: 0)
            if snapshot.runs.count > 60 {
                snapshot.runs = Array(snapshot.runs.prefix(60))
            }
        }
        if let cmd = res.command {
            snapshot.commands.removeAll { $0.id == cmd.id }
            snapshot.commands.insert(cmd, at: 0)
            if snapshot.commands.count > 60 {
                snapshot.commands = Array(snapshot.commands.prefix(60))
            }
        }
    }

    private func makeLocalId(_ prefix: String) -> String {
        "\(prefix)-\(UUID().uuidString.prefix(8).lowercased())"
    }
}

private extension String {
    var nilIfEmpty: String? {
        isEmpty ? nil : self
    }
}
