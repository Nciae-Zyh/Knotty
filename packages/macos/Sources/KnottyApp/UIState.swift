import AppKit
import Combine
import KnottyCore
import SwiftUI

enum ActiveOverlay: Equatable {
    case none
    case mcpDrawer
    case settings
    case sessionImport
}

enum McpDrawerTab: String, CaseIterable, Equatable {
    case agents
    case setup
}

enum SettingsTab: String, CaseIterable, Equatable {
    case workspaces
    case agents
    case appearance
}

enum ConsoleDisplayMode: String, Equatable {
    case terminal
    case logs
}

/// Shared AppKit + SwiftUI UI controller state coordinating Knotty's 4 native macOS surfaces:
/// 1. Standalone Floating Braided Cord (`FloatingPanelController`)
/// 2. Per-Task Independent Movable & Resizable Windows (`TaskWindowManager` / `TaskDetailPanelController`)
/// 3. Sleek Compact Task Hub / Overview Window (`WorkspacePanelController`)
/// 4. Standalone Independent New Task Window (`CreateTaskPanelController`)
@MainActor
final class KnottyUIState: ObservableObject {
    private static let workspacePinnedKey = "knotty.workspace.pinnedOnTop"
    private static let createTaskPinnedKey = "knotty.createTask.pinnedOnTop"

    // MARK: - Surface Visibility & Window Coordination

    @Published var isWorkspacePanelVisible: Bool = false
    @Published var isWorkspacePinnedOnTop: Bool = UserDefaults.standard.bool(forKey: KnottyUIState.workspacePinnedKey)
    @Published var isCreateTaskModalVisible: Bool = false
    @Published var isCreateTaskPinnedOnTop: Bool = {
        if UserDefaults.standard.object(forKey: KnottyUIState.createTaskPinnedKey) == nil {
            return true
        }
        return UserDefaults.standard.bool(forKey: KnottyUIState.createTaskPinnedKey)
    }()

    /// Set of task IDs currently open in their own independent `TaskDetailPanel` windows (Surface 2).
    /// Observed by Surface 1 (Cord active ring) and Surface 3 (Task Hub `已开窗` badge).
    @Published var openTaskWindowIds: Set<String> = []

    // MARK: - Task Hub Overlays & Per-Task Console Modes

    @Published var activeOverlay: ActiveOverlay = .none
    @Published var mcpDrawerTab: McpDrawerTab = .agents
    @Published var settingsTab: SettingsTab = .workspaces
    @Published var showOpacityPopover: Bool = false
    @Published var filterMode: TaskFilterMode = .all
    @Published var scrollToTaskId: String? = nil
    @Published var consoleModeByTaskId: [String: ConsoleDisplayMode] = [:]

    // MARK: - Composer & Draft Memory

    @Published var lastAgentOptionsByTarget: [String: AgentLaunchOptions] = [:]
    @Published var createTaskInitialTarget: AgentTarget? = nil
    @Published var createTaskFocusTrigger: Int = 0
    @Published var pendingCreateTaskFocus: Bool = false
    @Published var steerFocusTaskId: String? = nil

    // MARK: - Braided Cord Interaction & Visual State

    @Published var availableScreenHeight: CGFloat = KnottyMetrics.defaultAvailableScreenHeight
    @Published var recentlyTiedTaskId: String? = nil
    @Published var hoveredTaskId: String? = nil
    @Published var isHoveringCord: Bool = false
    @Published var isDraggingPin: Bool = false
    @Published var opacityHudPercent: Int? = nil
    @Published var toastMessage: String? = nil
    @Published var swayAngle: Double = 0

    /// Measured frames inside Surface 1's cord stage coordinate space (SwiftUI top-left origin)
    /// used for pixel-accurate native AppKit click-through and dynamic cord height sizing.
    @Published var cordFrame: CGRect = .zero
    @Published var hoverBubbleFrame: CGRect = .zero
    @Published var cordQuickAddFrame: CGRect = .zero

    /// Non-nil when rendering headless snapshots (disables live NSVisualEffectView for simulated glass).
    var isSnapshotMode: Bool = false

    // MARK: - Window Controller Routing Callbacks (wired by AppDelegate)

    var onOpenTaskWindow: ((String, Bool) -> Void)?
    var onCloseTaskWindow: ((String) -> Void)?
    var onCloseAllTaskWindows: (() -> Void)?
    var onOpenWorkspacePanel: ((String?) -> Void)?
    var onToggleWorkspacePanel: (() -> Void)?
    var onCloseWorkspacePanel: (() -> Void)?
    var onOpenCreateTaskPanel: ((AgentTarget?) -> Void)?
    var onCloseCreateTaskPanel: (() -> Void)?
    var onWorkspacePinnedChanged: ((Bool) -> Void)?
    var onCreateTaskPinnedChanged: ((Bool) -> Void)?

    private var hudClearTask: Task<Void, Never>?
    private var toastClearTask: Task<Void, Never>?
    private var swayResetTask: Task<Void, Never>?
    private var cinchResetTask: Task<Void, Never>?
    private var hoverLeaveTask: Task<Void, Never>?

    // MARK: - Per-Task Independent Window Actions (Surface 2)

    func isTaskWindowOpen(_ taskId: String) -> Bool {
        openTaskWindowIds.contains(taskId)
    }

    func openTaskWindow(taskId: String, focusSteer: Bool = false) {
        onOpenTaskWindow?(taskId, focusSteer)
    }

    func closeTaskWindow(taskId: String) {
        onCloseTaskWindow?(taskId)
    }

    func closeAllTaskWindows() {
        onCloseAllTaskWindows?()
    }

    func consoleDisplayMode(for taskId: String, supportsTerminal: Bool) -> ConsoleDisplayMode {
        guard supportsTerminal else { return .logs }
        return consoleModeByTaskId[taskId] ?? .terminal
    }

    func setConsoleDisplayMode(_ mode: ConsoleDisplayMode, for taskId: String) {
        consoleModeByTaskId[taskId] = mode
    }

    // MARK: - Surface Navigation Actions

    func openWorkspacePanel(focusingTaskId taskId: String? = nil) {
        onOpenWorkspacePanel?(taskId)
    }

    func toggleWorkspacePanel() {
        onToggleWorkspacePanel?()
    }

    func closeWorkspacePanel() {
        onCloseWorkspacePanel?()
    }

    func openCreateTaskPanel(initialTarget: AgentTarget? = nil) {
        onOpenCreateTaskPanel?(initialTarget)
    }

    func closeCreateTaskPanel() {
        onCloseCreateTaskPanel?()
    }

    func requestCreateTaskFocus() {
        pendingCreateTaskFocus = true
        createTaskFocusTrigger += 1
    }

    func setWorkspacePinnedOnTop(_ pinned: Bool, showFeedback: Bool = true, lang: AppLanguage = .en) {
        guard isWorkspacePinnedOnTop != pinned else { return }
        isWorkspacePinnedOnTop = pinned
        UserDefaults.standard.set(pinned, forKey: Self.workspacePinnedKey)
        onWorkspacePinnedChanged?(pinned)
        if showFeedback {
            showToast(
                pinned
                    ? L10n.tr("Task Hub pinned on top", "任务总览已置顶悬浮", lang: lang)
                    : L10n.tr("Task Hub unpinned", "任务总览已取消置顶", lang: lang),
                duration: 1.8
            )
        }
    }

    func toggleWorkspacePinnedOnTop(lang: AppLanguage = .en) {
        setWorkspacePinnedOnTop(!isWorkspacePinnedOnTop, showFeedback: true, lang: lang)
    }

    func setCreateTaskPinnedOnTop(_ pinned: Bool) {
        guard isCreateTaskPinnedOnTop != pinned else { return }
        isCreateTaskPinnedOnTop = pinned
        UserDefaults.standard.set(pinned, forKey: Self.createTaskPinnedKey)
        onCreateTaskPinnedChanged?(pinned)
    }

    func toggleCreateTaskPinnedOnTop() {
        setCreateTaskPinnedOnTop(!isCreateTaskPinnedOnTop)
    }

    // MARK: - Workspace Overlays

    func openMcpDrawer(tab: McpDrawerTab = .agents) {
        showOpacityPopover = false
        let wasSameTab = (activeOverlay == .mcpDrawer && mcpDrawerTab == tab)
        mcpDrawerTab = tab
        withAnimation(.easeOut(duration: 0.18)) {
            activeOverlay = wasSameTab ? .none : .mcpDrawer
        }
    }

    func openSettings(tab: SettingsTab = .workspaces) {
        showOpacityPopover = false
        settingsTab = tab
        withAnimation(.easeOut(duration: 0.18)) {
            activeOverlay = (activeOverlay == .settings) ? .none : .settings
        }
    }

    func openSessionImport() {
        showOpacityPopover = false
        withAnimation(.easeOut(duration: 0.18)) {
            activeOverlay = (activeOverlay == .sessionImport) ? .none : .sessionImport
        }
    }

    func closeOverlay() {
        withAnimation(.easeOut(duration: 0.18)) {
            activeOverlay = .none
        }
    }

    // MARK: - HUD, Toast, Sway & Cord Hover Feedback

    func flashOpacityHud(_ percent: Int) {
        opacityHudPercent = percent
        hudClearTask?.cancel()
        hudClearTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 1_350_000_000)
            guard !Task.isCancelled else { return }
            withAnimation(.easeOut(duration: 0.22)) {
                self?.opacityHudPercent = nil
            }
        }
    }

    func showToast(_ message: String, duration: TimeInterval = 2.1) {
        withAnimation(.easeOut(duration: 0.16)) {
            toastMessage = message
        }
        toastClearTask?.cancel()
        let sleepNs = UInt64(max(0.5, duration) * 1_000_000_000)
        toastClearTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: sleepNs)
            guard !Task.isCancelled else { return }
            withAnimation(.easeOut(duration: 0.25)) {
                self?.toastMessage = nil
            }
        }
    }

    func triggerSway(_ degrees: Double) {
        swayAngle = degrees
        swayResetTask?.cancel()
        swayResetTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 210_000_000)
            guard !Task.isCancelled else { return }
            self?.swayAngle = 0
        }
    }

    func triggerTieCinch(taskId: String) {
        recentlyTiedTaskId = taskId
        triggerSway(-3.2)
        cinchResetTask?.cancel()
        cinchResetTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 420_000_000)
            guard !Task.isCancelled else { return }
            if self?.recentlyTiedTaskId == taskId {
                self?.recentlyTiedTaskId = nil
            }
        }
    }

    func setCordHovering(_ hovering: Bool, taskId: String? = nil) {
        hoverLeaveTask?.cancel()
        hoverLeaveTask = nil
        if hovering {
            withAnimation(.easeOut(duration: 0.16)) {
                isHoveringCord = true
                if let taskId {
                    hoveredTaskId = taskId
                }
            }
        } else {
            hoverLeaveTask = Task { [weak self] in
                try? await Task.sleep(nanoseconds: 150_000_000)
                guard !Task.isCancelled else { return }
                withAnimation(.easeOut(duration: 0.16)) {
                    self?.isHoveringCord = false
                    self?.hoveredTaskId = nil
                    self?.hoverBubbleFrame = .zero
                    self?.cordQuickAddFrame = .zero
                }
            }
        }
    }

    func clearCordHoverImmediately() {
        hoverLeaveTask?.cancel()
        hoverLeaveTask = nil
        isHoveringCord = false
        hoveredTaskId = nil
        hoverBubbleFrame = .zero
        cordQuickAddFrame = .zero
    }

    func copyToClipboard(_ text: String, toast: String, duration: TimeInterval = 2.1) {
        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        pasteboard.setString(text, forType: .string)
        showToast(toast, duration: duration)
    }

    func openAntigravityDesktopWithSlashCommand(
        toast: String? = nil,
        toastDuration: TimeInterval = 3.2,
        lang: AppLanguage = .en
    ) {
        let command = "/knotty"
        let explicitAppURL = URL(fileURLWithPath: "/Applications/Antigravity.app")
        let resolvedAppURL: URL? = {
            if FileManager.default.fileExists(atPath: explicitAppURL.path) {
                return explicitAppURL
            }
            let userAppURL = FileManager.default.homeDirectoryForCurrentUser
                .appendingPathComponent("Applications/Antigravity.app")
            if FileManager.default.fileExists(atPath: userAppURL.path) {
                return userAppURL
            }
            return NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.google.antigravity")
        }()

        guard let appURL = resolvedAppURL else {
            copyToClipboard(
                command,
                toast: toast ?? L10n.tr(
                    "Copied /knotty (/Applications/Antigravity.app not found)",
                    "已复制 /knotty（未检测到 /Applications/Antigravity.app）",
                    lang: lang
                ),
                duration: toastDuration
            )
            return
        }

        copyToClipboard(
            command,
            toast: toast ?? L10n.tr(
                "Copied /knotty and opened Antigravity — paste to start listening",
                "已复制 /knotty 并打开 Antigravity — 粘贴发送即可接单",
                lang: lang
            ),
            duration: toastDuration
        )
        let config = NSWorkspace.OpenConfiguration()
        config.activates = true
        NSWorkspace.shared.openApplication(at: appURL, configuration: config) { _, _ in }
    }
}

// MARK: - Native Directory Picker (NSOpenPanel)

@MainActor
enum DirectoryPicker {
    /// Presents a native `NSOpenPanel` asynchronously above floating Knotty windows
    /// so any open SwiftUI `.popover` dismisses cleanly first and Finder never opens behind Knotty.
    static func pickDirectory(
        initialPath: String? = nil,
        lang: AppLanguage = .en,
        completion: @escaping @MainActor (String?) -> Void
    ) {
        DispatchQueue.main.async {
            let panel = NSOpenPanel()
            panel.title = L10n.tr("Choose Working Directory", "选择工作目录", lang: lang)
            panel.message = L10n.tr(
                "Select a local project folder for this Knotty task or workspace preset",
                "为 Knotty 任务或预设选择本地项目文件夹",
                lang: lang
            )
            panel.prompt = L10n.tr("Select Folder", "选择目录", lang: lang)
            panel.canChooseFiles = false
            panel.canChooseDirectories = true
            panel.allowsMultipleSelection = false
            panel.canCreateDirectories = true
            panel.level = NSWindow.Level(rawValue: NSWindow.Level.floating.rawValue + 2)

            if let initialPath, !initialPath.isEmpty {
                let expanded = NSString(string: initialPath).expandingTildeInPath
                if FileManager.default.fileExists(atPath: expanded) {
                    panel.directoryURL = URL(fileURLWithPath: expanded, isDirectory: true)
                }
            }

            NSApp.activate(ignoringOtherApps: true)
            panel.orderFrontRegardless()
            panel.begin { response in
                let selectedPath = (response == .OK) ? panel.url?.path : nil
                Task { @MainActor in
                    completion(selectedPath)
                }
            }
        }
    }
}

// MARK: - Preference Keys for Surface 1 Hit-Test Geometry

struct CordFramePreferenceKey: PreferenceKey {
    static let defaultValue: CGRect = .zero
    static func reduce(value: inout CGRect, nextValue: () -> CGRect) {
        let next = nextValue()
        if next != .zero { value = next }
    }
}

struct HoverBubbleFramePreferenceKey: PreferenceKey {
    static let defaultValue: CGRect = .zero
    static func reduce(value: inout CGRect, nextValue: () -> CGRect) {
        let next = nextValue()
        if next != .zero { value = next }
    }
}

struct CordQuickAddFramePreferenceKey: PreferenceKey {
    static let defaultValue: CGRect = .zero
    static func reduce(value: inout CGRect, nextValue: () -> CGRect) {
        let next = nextValue()
        if next != .zero { value = next }
    }
}
