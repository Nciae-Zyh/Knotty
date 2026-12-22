import AppKit
import KnottyCore
import SwiftUI

/// Headless Retina (2x) visual QA & README screenshot renderer invoked via `--snapshot-dir <path>`.
/// Renders 4 sanitized English (`language: .en`) macOS surfaces with realistic open-source developer
/// demo tasks (`acme-api`, `web-app`, `design-system`) and zero personal paths:
/// 1. `hero-multi-window.png` — Two independent per-task windows side-by-side (`Needs Input` amber
///    question card + `🔗 Claude · d723c71b` + expanded Progress Trail + `Resume Session`/`New Session`;
///    `Turn Done` emerald completion card + live console with passing tests) + detached braided cord.
/// 2. `cord-hover-bubble.png` — Standalone floating braided cord with the `Needs Input` knot hovered,
///    showing the frosted-glass hover micro-tooltip bubble + `+` quick-add button.
/// 3. `compact-task-hub.png` — Sleek compact Task Hub (`460×600`) with live inner-agent activity pills,
///    bound session short IDs, `Open` window badges, and detached braided cord.
/// 4. `new-task-window.png` — Standalone New Task composer (`580pt`) with Title, Description/Prompt,
///    Workspace Directory (`acme-api`), Red Thread toggle, Agent selector (`OpenAI Codex`), full Agent
///    Launch Options (`GPT-5.4`, `High`, `Auto Approve`, `/goal`), and `Tie Only` / `Tie & Dispatch`.
@MainActor
enum SnapshotRenderer {
    enum SurfaceMode {
        case heroMultiWindow
        case cordHoverBubble
        case compactTaskHub
        case newTaskWindow
    }

    struct Scenario {
        let filename: String
        let canvasSize: CGSize
        let ideOffsetX: CGFloat
        let surfaceMode: SurfaceMode
        let configure: (KnottyStore, KnottyUIState) -> Void
    }

    static func renderAll(to directoryPath: String) throws {
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)

        let dirURL = URL(fileURLWithPath: directoryPath, isDirectory: true)
        try FileManager.default.createDirectory(at: dirURL, withIntermediateDirectories: true)

        let now = Date()
        func iso(_ offsetSec: TimeInterval) -> String {
            formatISO8601Date(now.addingTimeInterval(offsetSec))
        }

        let demoAcmeApi = "/Users/demo/workspace/acme-api"
        let demoWebApp = "/Users/demo/workspace/web-app"
        let demoDesignSystem = "/Users/demo/workspace/design-system"

        let scenarios: [Scenario] = [
            // 1. Hero Multi-Window: Two Independent Per-Task Windows + Detached Braided Cord
            Scenario(
                filename: "hero-multi-window.png",
                canvasSize: CGSize(width: 1520, height: 780),
                ideOffsetX: -480,
                surfaceMode: .heroMultiWindow
            ) { store, uiState in
                uiState.isWorkspacePanelVisible = false
                uiState.openTaskWindowIds = ["demo-task-4", "demo-task-3"]
                uiState.consoleModeByTaskId["demo-task-4"] = .logs
                uiState.consoleModeByTaskId["demo-task-3"] = .terminal
                store.setLanguage(.en, immediate: false)
                store.setCordOpacity(0.95, immediate: false)
                store.setPanelOpacity(0.93, immediate: false)
            },

            // 2. Cord Hover Bubble: Standalone Cord + Hovered `Needs Input` Knot + `+` Quick-Add Button
            Scenario(
                filename: "cord-hover-bubble.png",
                canvasSize: CGSize(width: 900, height: 560),
                ideOffsetX: -206,
                surfaceMode: .cordHoverBubble
            ) { store, uiState in
                uiState.isWorkspacePanelVisible = false
                uiState.openTaskWindowIds = ["demo-task-3"]
                uiState.isHoveringCord = true
                uiState.hoveredTaskId = "demo-task-4"
                store.setLanguage(.en, immediate: false)
                store.setCordOpacity(0.96, immediate: false)
                store.setPanelOpacity(0.90, immediate: false)
            },

            // 3. Compact Task Hub: Sleek 460×600 Hub + Live Inner Activity + Detached Cord
            Scenario(
                filename: "compact-task-hub.png",
                canvasSize: CGSize(width: 920, height: 700),
                ideOffsetX: 0,
                surfaceMode: .compactTaskHub
            ) { store, uiState in
                uiState.isWorkspacePanelVisible = true
                uiState.isWorkspacePinnedOnTop = false
                uiState.openTaskWindowIds = ["demo-task-4", "demo-task-3"]
                uiState.activeOverlay = .none
                uiState.showOpacityPopover = false
                store.setLanguage(.en, immediate: false)
                store.setCordOpacity(0.94, immediate: false)
                store.setPanelOpacity(0.90, immediate: false)
            },

            // 4. Standalone New Task Window: Full 580pt Composer with Agent Launch Options
            Scenario(
                filename: "new-task-window.png",
                canvasSize: CGSize(width: 960, height: 640),
                ideOffsetX: 0,
                surfaceMode: .newTaskWindow
            ) { store, uiState in
                uiState.isWorkspacePanelVisible = false
                uiState.isCreateTaskModalVisible = true
                uiState.isCreateTaskPinnedOnTop = true
                uiState.openTaskWindowIds = ["demo-task-3"]
                store.setLanguage(.en, immediate: false)
                store.setCordOpacity(0.94, immediate: false)
                store.setPanelOpacity(0.92, immediate: false)
            },
        ]

        for scenario in scenarios {
            let store = KnottyStore(autoStartDaemon: false)
            store.setLanguage(.en, immediate: false)
            store.setDefaultWorkingDir(demoAcmeApi, immediate: false)

            // Completed Knot 1 (settled dark-navy tight knot)
            if var done1 = store.tasks.first(where: { $0.id == "demo-task-1" }) {
                done1.title = "Review Q1 API architecture RFC"
                done1.workingDir = demoAcmeApi
                done1.status = .completed
                done1.priority = .normal
                done1.progress = 100
                done1.progressNote = "Tied cleanly"
                store.applySnapshotOverridesForPreview(task: done1)
            }

            // Completed Knot 2 (settled dark-navy tight knot)
            if var done2 = store.tasks.first(where: { $0.id == "demo-task-2" }) {
                done2.title = "Audit design system spacing tokens"
                done2.workingDir = demoDesignSystem
                done2.status = .completed
                done2.priority = .normal
                done2.progress = 100
                done2.progressNote = nil
                store.applySnapshotOverridesForPreview(task: done2)
            }

            // Left Window & Hovered Knot: Claude `needsInput` (amber `?` + coral red-thread weave + bound session + milestones)
            if var claudeAskTask = store.tasks.first(where: { $0.id == "demo-task-4" }) {
                claudeAskTask.title = "Refactor JWT auth middleware & concurrent refresh lock"
                claudeAskTask.description = "Audit token verification and concurrent refresh-token rotation across acme-api, ensuring zero race conditions under 401 bursts."
                claudeAskTask.workingDir = demoAcmeApi
                claudeAskTask.status = .inProgress
                claudeAskTask.priority = .high
                claudeAskTask.progress = nil
                claudeAskTask.progressNote = nil
                claudeAskTask.activeRunId = nil
                claudeAskTask.agentTarget = .cli(profileId: "claude")
                claudeAskTask.agentOptions = AgentLaunchOptions(
                    model: "Claude Sonnet 4.6",
                    effort: "high",
                    workflow: "/plan"
                )
                claudeAskTask.resumeSessionId = "d723c71b-8c42-49ef-a512-903a7d1e4f02"
                claudeAskTask.sessionProfileId = "claude"
                claudeAskTask.sessionBoundAt = iso(-720)
                claudeAskTask.initialPromptDispatched = true
                claudeAskTask.agentActivity = .needsInput
                claudeAskTask.agentActivityDetail = "Should we keep the legacy HS256 fallback verifier for older mobile clients, or enforce strict RS256 and drop HS256?"
                claudeAskTask.agentActivityUpdatedAt = iso(-25)
                claudeAskTask.progressMilestones = [
                    TaskProgressMilestone(
                        timestamp: iso(-690),
                        summary: "Captured & bound Claude Code session d723c71b",
                        activity: .working,
                        source: .session
                    ),
                    TaskProgressMilestone(
                        timestamp: iso(-410),
                        summary: "Located concurrent refresh-token race in src/middleware/auth.ts",
                        activity: .working,
                        source: .terminal
                    ),
                    TaskProgressMilestone(
                        timestamp: iso(-160),
                        summary: "Drafted RS256 migration checklist & client compatibility matrix",
                        activity: .working,
                        source: .mcp
                    ),
                    TaskProgressMilestone(
                        timestamp: iso(-25),
                        summary: "Waiting for decision on legacy HS256 fallback verifier",
                        activity: .needsInput,
                        source: .terminal
                    ),
                ]

                let claudeAskLogs: [AgentLogEntry] = [
                    AgentLogEntry(id: "al-1", runId: "demo-run-prev", taskId: "demo-task-4", stream: .system, text: "Bound Claude Code session d723c71b (initial prompt dispatched once)", timestamp: iso(-690)),
                    AgentLogEntry(id: "al-2", runId: "demo-run-prev", taskId: "demo-task-4", stream: .stdout, text: "Audited src/middleware/auth.ts · found legacy HS256 fallback branch at L142", timestamp: iso(-410)),
                    AgentLogEntry(id: "al-3", runId: "demo-run-prev", taskId: "demo-task-4", stream: .stdout, text: "? Before modifying token verifier: keep HS256 fallback or enforce strict RS256?", timestamp: iso(-25)),
                ]
                store.applySnapshotOverridesForPreview(task: claudeAskTask, run: nil, logs: claudeAskLogs)
            }

            // Right Window: Codex `turnCompleted` (emerald `✓` + bound session + live tmux console with test passes)
            if var codexTask = store.tasks.first(where: { $0.id == "demo-task-3" }) {
                codexTask.title = "Add exponential backoff & WebSocket reconnect unit tests"
                codexTask.description = "Harden session reconnect jitter in web-app and cover concurrent 401 refresh bursts with deterministic vitest regression tests."
                codexTask.workingDir = demoWebApp
                codexTask.status = .inProgress
                codexTask.priority = .normal
                codexTask.progress = 100
                codexTask.progressNote = nil
                codexTask.activeRunId = "demo-run-1"
                codexTask.agentTarget = .cli(profileId: "codex")
                codexTask.agentOptions = AgentLaunchOptions(
                    model: "gpt-5.4",
                    effort: "high",
                    permissionMode: "auto",
                    workflow: "/goal",
                    extraFlags: ["--search"]
                )
                codexTask.resumeSessionId = "019d2f81-7b4c-78a1-9e11-7640b24a5e19"
                codexTask.sessionProfileId = "codex"
                codexTask.sessionBoundAt = iso(-540)
                codexTask.initialPromptDispatched = true
                codexTask.agentActivity = .turnCompleted
                codexTask.agentActivityDetail = "All 18/18 reconnect & concurrent refresh tests pass with 0 warnings — ready for review or follow-up."
                codexTask.agentActivityUpdatedAt = iso(-18)
                codexTask.progressMilestones = [
                    TaskProgressMilestone(
                        timestamp: iso(-520),
                        summary: "Bound Codex session 019d2f81 in tmux window @1",
                        activity: .working,
                        source: .session
                    ),
                    TaskProgressMilestone(
                        timestamp: iso(-290),
                        summary: "Fixed exponential backoff jitter ceiling in ws-client.ts",
                        activity: .working,
                        source: .terminal
                    ),
                    TaskProgressMilestone(
                        timestamp: iso(-95),
                        summary: "Added 4 concurrent 401 refresh-race regression tests",
                        activity: .working,
                        source: .terminal
                    ),
                    TaskProgressMilestone(
                        timestamp: iso(-18),
                        summary: "Turn completed: vitest 18/18 passing (0 warnings)",
                        activity: .turnCompleted,
                        source: .terminal
                    ),
                ]

                let codexRun = AgentRun(
                    id: "demo-run-1",
                    taskId: "demo-task-3",
                    targetKind: .cli,
                    targetId: "codex",
                    workingDir: demoWebApp,
                    pid: 48291,
                    status: .running,
                    startedAt: iso(-540),
                    tmuxSession: "knotty",
                    tmuxWindowId: "@1",
                    tmuxWindowName: "codex-ws-reconnect",
                    tmuxPaneId: "%1",
                    resumeSessionId: "019d2f81-7b4c-78a1-9e11-7640b24a5e19",
                    sessionProfileId: "codex",
                    sessionBoundAt: iso(-540)
                )
                let codexLogs: [AgentLogEntry] = [
                    AgentLogEntry(id: "cl-1", runId: "demo-run-1", taskId: "demo-task-3", stream: .system, text: "OpenAI Codex (gpt-5.4 · high) attached in tmux window @1", timestamp: iso(-520)),
                    AgentLogEntry(id: "cl-2", runId: "demo-run-1", taskId: "demo-task-3", stream: .stdout, text: "Patched exponential backoff retry guard (maxRetries=3, jitter=120ms)", timestamp: iso(-290)),
                    AgentLogEntry(id: "cl-3", runId: "demo-run-1", taskId: "demo-task-3", stream: .steer, text: "Add regression tests for concurrent 401 bursts before finishing", timestamp: iso(-140)),
                    AgentLogEntry(id: "cl-4", runId: "demo-run-1", taskId: "demo-task-3", stream: .stdout, text: "✓ tests/ws-reconnect.spec.ts — 18/18 tests passing (0 warnings, 1.42s)", timestamp: iso(-18)),
                ]
                store.applySnapshotOverridesForPreview(task: codexTask, run: codexRun, logs: codexLogs)
            }

            // Third Active Knot on Cord: Gemini `working` (pulsing indigo+gold weave!)
            if var geminiTask = store.tasks.first(where: { $0.id == "demo-task-5" }) {
                geminiTask.title = "Migrate design-system tokens to semantic CSS variables"
                geminiTask.description = "Replace raw hex constants with semantic light/dark CSS custom properties across core button & card primitives."
                geminiTask.workingDir = demoDesignSystem
                geminiTask.status = .inProgress
                geminiTask.priority = .normal
                geminiTask.progress = 52
                geminiTask.progressNote = nil
                geminiTask.activeRunId = "demo-run-3"
                geminiTask.agentTarget = .cli(profileId: "gemini")
                geminiTask.agentOptions = AgentLaunchOptions(model: "gemini-2.5-pro")
                geminiTask.resumeSessionId = "8f6c2e90-1a3d-4b28-b904-12c9a68e7d31"
                geminiTask.sessionProfileId = "gemini"
                geminiTask.sessionBoundAt = iso(-210)
                geminiTask.initialPromptDispatched = true
                geminiTask.agentActivity = .working
                geminiTask.agentActivityDetail = "Updating button.css & verifying contrast ratios across light/dark tokens..."
                geminiTask.agentActivityUpdatedAt = iso(-6)
                let geminiRun = AgentRun(
                    id: "demo-run-3",
                    taskId: "demo-task-5",
                    targetKind: .cli,
                    targetId: "gemini",
                    workingDir: demoDesignSystem,
                    pid: 48402,
                    status: .running,
                    startedAt: iso(-210),
                    tmuxSession: "knotty",
                    tmuxWindowId: "@3",
                    tmuxWindowName: "gemini-tokens",
                    tmuxPaneId: "%3",
                    resumeSessionId: "8f6c2e90-1a3d-4b28-b904-12c9a68e7d31",
                    sessionProfileId: "gemini",
                    sessionBoundAt: iso(-210)
                )
                store.applySnapshotOverridesForPreview(task: geminiTask, run: geminiRun)
            }

            store.applyHealth(
                HealthResponse(
                    ok: true,
                    protocolVersion: KnottyConstants.protocolVersion,
                    daemonUrl: KnottyConstants.defaultDaemonURLString,
                    wsUrl: KnottyConstants.defaultDaemonWSURLString,
                    mcpHttpUrl: KnottyConstants.buildMcpHttpURL(),
                    mcpEnabled: true,
                    tmuxAvailable: true,
                    tmuxSession: "knotty",
                    pid: 48290,
                    uptimeMs: 120_000
                )
            )

            let uiState = KnottyUIState()
            uiState.isSnapshotMode = true
            scenario.configure(store, uiState)

            let pngData = try renderRetinaSnapshot(
                store: store,
                uiState: uiState,
                canvasSize: scenario.canvasSize,
                ideOffsetX: scenario.ideOffsetX,
                surfaceMode: scenario.surfaceMode
            )

            let outURL = dirURL.appendingPathComponent(scenario.filename)
            try pngData.write(to: outURL, options: .atomic)
            print(
                "[snapshot] wrote \(outURL.path) (\(Int(scenario.canvasSize.width * 2))x\(Int(scenario.canvasSize.height * 2))px)"
            )
        }
    }

    private static func renderRetinaSnapshot(
        store: KnottyStore,
        uiState: KnottyUIState,
        canvasSize: CGSize,
        ideOffsetX: CGFloat,
        surfaceMode: SurfaceMode
    ) throws -> Data {
        let frameView = SnapshotDesktopBackdrop(
            store: store,
            uiState: uiState,
            canvasSize: canvasSize,
            ideOffsetX: ideOffsetX,
            surfaceMode: surfaceMode
        )

        let host = NSHostingView(rootView: frameView)
        host.wantsLayer = true
        host.frame = NSRect(origin: .zero, size: canvasSize)

        let window = NSWindow(
            contentRect: NSRect(x: -16000, y: -16000, width: canvasSize.width, height: canvasSize.height),
            styleMask: [.borderless],
            backing: .buffered,
            defer: false
        )
        window.isOpaque = true
        window.backgroundColor = .clear
        window.appearance = NSAppearance(named: .aqua)
        window.contentView = host

        window.layoutIfNeeded()
        host.layoutSubtreeIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.14))
        host.layoutSubtreeIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.10))
        host.layoutSubtreeIfNeeded()

        let scale: CGFloat = 2.0
        let pixelW = Int((canvasSize.width * scale).rounded())
        let pixelH = Int((canvasSize.height * scale).rounded())

        guard let rep = NSBitmapImageRep(
            bitmapDataPlanes: nil,
            pixelsWide: pixelW,
            pixelsHigh: pixelH,
            bitsPerSample: 8,
            samplesPerPixel: 4,
            hasAlpha: true,
            isPlanar: false,
            colorSpaceName: .deviceRGB,
            bytesPerRow: 0,
            bitsPerPixel: 0
        ) else {
            window.contentView = nil
            window.close()
            throw NSError(domain: "KnottySnapshot", code: 1, userInfo: [NSLocalizedDescriptionKey: "Failed to allocate bitmap"])
        }
        rep.size = canvasSize

        host.cacheDisplay(in: host.bounds, to: rep)

        window.contentView = nil
        window.close()

        guard let pngData = rep.representation(using: .png, properties: [:]) else {
            throw NSError(domain: "KnottySnapshot", code: 2, userInfo: [NSLocalizedDescriptionKey: "Failed to encode PNG"])
        }
        return pngData
    }
}

/// Serene macOS coastal wallpaper + authentic translucent menu bar strip used for headless Retina QA snapshots.
private struct SnapshotDesktopBackdrop: View {
    @ObservedObject var store: KnottyStore
    @ObservedObject var uiState: KnottyUIState
    let canvasSize: CGSize
    let ideOffsetX: CGFloat
    let surfaceMode: SnapshotRenderer.SurfaceMode

    private var palette: KnottyPalette {
        KnottyPalette.resolve(theme: store.settings.theme, systemIsDark: false)
    }

    var body: some View {
        ZStack(alignment: .topTrailing) {
            // Soft misty macOS coastal horizon wallpaper
            ZStack {
                LinearGradient(
                    stops: [
                        .init(color: Color(hex: "#C5D7E3"), location: 0.0),
                        .init(color: Color(hex: "#DCE5EB"), location: 0.34),
                        .init(color: Color(hex: "#C5CBD0"), location: 0.56),
                        .init(color: Color(hex: "#8E9EA9"), location: 0.78),
                        .init(color: Color(hex: "#586A78"), location: 1.0),
                    ],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )

                RadialGradient(
                    colors: [Color(hex: "#FFF6E9").opacity(0.72), Color.clear],
                    center: UnitPoint(x: 0.25, y: 0.28),
                    startRadius: 20,
                    endRadius: 380
                )

                RadialGradient(
                    colors: [Color(hex: "#3E5061").opacity(0.36), Color.clear],
                    center: UnitPoint(x: 0.30, y: 0.94),
                    startRadius: 30,
                    endRadius: 420
                )

                RadialGradient(
                    colors: [Color(hex: "#B8A086").opacity(0.30), Color.clear],
                    center: UnitPoint(x: 0.80, y: 0.82),
                    startRadius: 20,
                    endRadius: 340
                )

                if surfaceMode == .cordHoverBubble {
                    mockDesktopIDEWindow(width: 430)
                        .offset(x: ideOffsetX, y: 42)
                }
            }

            // Authentic macOS translucent menu bar strip along top
            VStack(spacing: 0) {
                HStack(spacing: 14) {
                    HStack(spacing: 12) {
                        Image(systemName: "apple.logo")
                            .font(.system(size: 12, weight: .semibold))
                        Text("Knotty")
                            .font(.system(size: 12, weight: .bold))
                        Text("File")
                        Text("Edit")
                        Text("Window")
                    }
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Color(hex: "#1C212E").opacity(0.86))

                    Spacer()

                    HStack(spacing: 12) {
                        KnotEmblemView(size: 14, showTile: false, isDark: false)
                        Image(systemName: "battery.100")
                        Image(systemName: "wifi")
                        Image(systemName: "magnifyingglass")
                        Text("Mon 5:18 PM")
                            .font(.system(size: 11.5, weight: .medium))
                    }
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(Color(hex: "#1C212E").opacity(0.84))
                }
                .padding(.horizontal, 16)
                .frame(height: 28)
                .background(Color.white.opacity(0.58))
                .overlay(
                    Rectangle()
                        .fill(Color.black.opacity(0.08))
                        .frame(height: 0.5),
                    alignment: .bottom
                )

                Spacer()
            }

            // Render the requested independent surface(s)
            switch surfaceMode {
            case .heroMultiWindow:
                // Detached floating braided cord hanging at screen edge showing working / needsInput (?) / turnCompleted (✓) / red-thread / tightKnot
                RootStageView(
                    store: store,
                    uiState: uiState,
                    onPinDragBegan: {},
                    onPinDragChanged: { _ in },
                    onPinDragEnded: {}
                )
                .padding(.top, 26)
                .padding(.trailing, 4)

                // TWO separate independent Per-Task Windows open side-by-side simultaneously!
                HStack(alignment: .top, spacing: 24) {
                    TaskDetailView(
                        taskId: "demo-task-4",
                        store: store,
                        uiState: uiState,
                        windowState: TaskDetailWindowState(isPinnedOnTop: true),
                        palette: palette,
                        initialMilestonesExpanded: true
                    )
                    .frame(width: 660, height: 650)
                    .shadow(color: Color.black.opacity(0.24), radius: 28, y: 14)

                    TaskDetailView(
                        taskId: "demo-task-3",
                        store: store,
                        uiState: uiState,
                        windowState: TaskDetailWindowState(isPinnedOnTop: false),
                        palette: palette,
                        initialMilestonesExpanded: false
                    )
                    .frame(width: 660, height: 620)
                    .shadow(color: Color.black.opacity(0.22), radius: 26, y: 12)
                    .padding(.top, 28)
                }
                .padding(.top, 52)
                .padding(.trailing, 128)

            case .cordHoverBubble:
                // Standalone Floating Braided Cord with `Needs Input` Knot Hovered + `+` Quick-Add Button
                RootStageView(
                    store: store,
                    uiState: uiState,
                    onPinDragBegan: {},
                    onPinDragChanged: { _ in },
                    onPinDragEnded: {}
                )
                .padding(.top, 26)
                .padding(.trailing, 4)

            case .compactTaskHub:
                // Detached floating braided cord at the right edge
                RootStageView(
                    store: store,
                    uiState: uiState,
                    onPinDragBegan: {},
                    onPinDragChanged: { _ in },
                    onPinDragEnded: {}
                )
                .padding(.top, 26)
                .padding(.trailing, 4)

                // Sleek compact 460×600 Task Hub window showcasing live inner activity states & session tags
                ExpandedPanelView(
                    store: store,
                    uiState: uiState,
                    palette: palette,
                    visibleTasks: filterTasks(store.sortedTasks, mode: uiState.filterMode)
                )
                .frame(width: KnottyMetrics.workspaceDefaultWidth, height: KnottyMetrics.workspaceDefaultHeight)
                .shadow(color: Color.black.opacity(0.22), radius: 26, y: 12)
                .padding(.top, 54)
                .padding(.trailing, 188)

            case .newTaskWindow:
                // Detached floating braided cord hanging gently at the screen edge
                RootStageView(
                    store: store,
                    uiState: uiState,
                    onPinDragBegan: {},
                    onPinDragChanged: { _ in },
                    onPinDragEnded: {}
                )
                .padding(.top, 26)
                .padding(.trailing, 4)

                // Standalone 580pt New Task Composer window with full Agent Launch Options
                CreateTaskModalView(
                    store: store,
                    uiState: uiState,
                    palette: palette,
                    initialTitle: "Harden OAuth2 token refresh lock & concurrency tests",
                    initialDescription: "Audit src/middleware/auth.ts for concurrent 401 refresh races, enforce a single-flight lock with bounded jittered backoff, and verify the full vitest suite passes with zero warnings.",
                    initialWorkingDir: "/Users/demo/workspace/acme-api",
                    initialHighPriority: true,
                    initialAgentTarget: .cli(profileId: "codex"),
                    initialAgentOptions: AgentLaunchOptions(
                        model: "gpt-5.4",
                        effort: "high",
                        permissionMode: "auto",
                        workflow: "/goal",
                        extraFlags: ["--search"]
                    )
                )
                .shadow(color: Color.black.opacity(0.24), radius: 28, y: 14)
                .padding(.top, 56)
                .padding(.trailing, 210)
            }
        }
        .frame(width: canvasSize.width, height: canvasSize.height, alignment: .topTrailing)
        .clipped()
    }

    private func mockDesktopIDEWindow(width: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Circle().fill(Color(hex: "#FF5F56")).frame(width: 9, height: 9)
                Circle().fill(Color(hex: "#FFBD2E")).frame(width: 9, height: 9)
                Circle().fill(Color(hex: "#27C93F")).frame(width: 9, height: 9)
                Spacer()
                Text("acme-api — auth.middleware.ts")
                    .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                    .foregroundStyle(Color.white.opacity(0.55))
                    .lineLimit(1)
                Spacer()
            }
            .padding(.bottom, 6)

            Group {
                Text("export async function verifySession(token: string) {")
                    .foregroundStyle(Color(hex: "#9CDCFE"))
                Text("  const payload = await jwt.verify(token, publicKey);")
                    .foregroundStyle(Color(hex: "#D4D4D4"))
                Text("  if (!payload.sub) throw new AuthError('expired');")
                    .foregroundStyle(Color(hex: "#CE9178"))
                Text("  return store.hydrateWorkspace(payload.sub);")
                    .foregroundStyle(Color(hex: "#B5CEA8"))
                Text("}")
                    .foregroundStyle(Color(hex: "#9CDCFE"))
            }
            .font(.system(size: width < 380 ? 10 : 11, design: .monospaced))
            .lineLimit(1)

            Spacer()
        }
        .padding(14)
        .frame(width: width, height: 320, alignment: .topLeading)
        .background(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(Color(hex: "#1B212E").opacity(0.84))
                .shadow(color: Color.black.opacity(0.22), radius: 18, y: 8)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(Color.white.opacity(0.12), lineWidth: 0.75)
        )
    }
}
