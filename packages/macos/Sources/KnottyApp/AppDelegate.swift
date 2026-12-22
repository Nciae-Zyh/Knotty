import AppKit
import Combine
import Darwin
import Foundation
import KnottyCore

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private let store: KnottyStore
    private let uiState = KnottyUIState()
    private var cordController: FloatingPanelController?
    private var taskWindowManager: TaskWindowManager?
    private var workspaceController: WorkspacePanelController?
    private var createTaskController: CreateTaskPanelController?
    private var statusBarController: StatusBarController?
    private let hotkeyManager = GlobalHotkeyManager()
    private var signalSources: [DispatchSourceSignal] = []
    private var cancellables: Set<AnyCancellable> = []

    override init() {
        self.store = Self.makeStoreFromEnvironment()
        super.init()
    }

    private static func makeStoreFromEnvironment() -> KnottyStore {
        let env = ProcessInfo.processInfo.environment
        let statePath = env["KNOTTY_STATE_PATH"]?.trimmingCharacters(in: .whitespacesAndNewlines)
        let defaultWorkdir = env["KNOTTY_WORKDIR"]?.trimmingCharacters(in: .whitespacesAndNewlines)

        let daemonURL: URL
        let host: String
        let port: Int

        if let rawURL = env["KNOTTY_DAEMON_URL"]?.trimmingCharacters(in: .whitespacesAndNewlines),
           !rawURL.isEmpty,
           let parsed = URL(string: rawURL)
        {
            daemonURL = parsed
            host = parsed.host ?? KnottyConstants.defaultDaemonHost
            port = parsed.port ?? KnottyConstants.defaultDaemonPort
        } else {
            let envHost = env["KNOTTY_HOST"]?.trimmingCharacters(in: .whitespacesAndNewlines)
            host = (envHost?.isEmpty == false) ? envHost! : KnottyConstants.defaultDaemonHost
            if let rawPort = env["KNOTTY_PORT"]?.trimmingCharacters(in: .whitespacesAndNewlines),
               let parsedPort = Int(rawPort),
               parsedPort > 0
            {
                port = parsedPort
            } else {
                port = KnottyConstants.defaultDaemonPort
            }
            daemonURL = KnottyConstants.buildDaemonURL(host: host, port: port)
        }

        let manager = DaemonProcessManager(
            host: host,
            port: port,
            statePath: (statePath?.isEmpty == false) ? statePath : nil,
            defaultWorkingDir: (defaultWorkdir?.isEmpty == false) ? defaultWorkdir : nil
        )
        return KnottyStore(
            daemonURL: daemonURL,
            autoStartDaemon: true,
            processManager: manager
        )
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        // Show Knotty as a regular macOS Dock app (with Retina AppIcon, ⌘Tab, Dock window list,
        // Mission Control, and native ⌘~ window cycling) alongside the Menu Bar status item!
        NSApplication.shared.setActivationPolicy(.regular)

        // Ensure SIGTERM / SIGINT route cleanly through NSApp.terminate so owned daemon & terminals clean up
        installTerminationSignalHandlers()

        // Ensure standard Edit / File / Window menu shortcuts (⌘C / ⌘V / ⌘X / ⌘A / ⌘N / ⌘W / ⌘Q) work cleanly
        installMinimalMainMenu(lang: store.language)
        store.$snapshot
            .map(\.settings.language)
            .removeDuplicates()
            .dropFirst()
            .sink { [weak self] nextLang in
                self?.installMinimalMainMenu(lang: nextLang)
            }
            .store(in: &cancellables)

        // Instantiate all 4 independent native macOS surfaces:
        // 1. Floating Braided Cord (edge anchor)
        // 2. Per-Task Independent Windows (TaskWindowManager -> [taskId: TaskDetailPanelController])
        // 3. Sleek Compact Task Hub / Overview Window (WorkspacePanelController)
        // 4. Standalone Independent New Task Window (CreateTaskPanelController)
        let cord = FloatingPanelController(store: store, uiState: uiState)
        let taskWindows = TaskWindowManager(store: store, uiState: uiState)
        let workspace = WorkspacePanelController(store: store, uiState: uiState)
        let composer = CreateTaskPanelController(store: store, uiState: uiState)

        self.cordController = cord
        self.taskWindowManager = taskWindows
        self.workspaceController = workspace
        self.createTaskController = composer

        // Wire cross-surface routing callbacks on shared UIState
        uiState.onOpenTaskWindow = { [weak taskWindows] taskId, focusSteer in
            taskWindows?.openOrFocusTaskWindow(taskId: taskId, focusSteer: focusSteer)
        }
        uiState.onCloseTaskWindow = { [weak taskWindows] taskId in
            taskWindows?.closeTaskWindow(taskId: taskId)
        }
        uiState.onCloseAllTaskWindows = { [weak taskWindows] in
            taskWindows?.closeAllTaskWindows()
        }
        uiState.onOpenWorkspacePanel = { [weak workspace] taskId in
            workspace?.showAndFocus(focusingTaskId: taskId)
        }
        uiState.onToggleWorkspacePanel = { [weak workspace] in
            workspace?.toggleVisibility()
        }
        uiState.onCloseWorkspacePanel = { [weak workspace] in
            workspace?.hide()
        }
        uiState.onOpenCreateTaskPanel = { [weak composer] initialTarget in
            composer?.show(initialTarget: initialTarget)
        }
        uiState.onCloseCreateTaskPanel = { [weak composer] in
            composer?.hide()
        }
        uiState.onWorkspacePinnedChanged = { [weak workspace] pinned in
            workspace?.setPinnedOnTop(pinned)
        }
        uiState.onCreateTaskPinnedChanged = { [weak composer] pinned in
            composer?.setPinnedOnTop(pinned)
        }

        self.statusBarController = StatusBarController(
            store: store,
            uiState: uiState,
            cordController: cord,
            taskWindowManager: taskWindows,
            workspaceController: workspace,
            createTaskController: composer
        )

        // Global hotkey ⌘⇧K summons Surface 4 (Standalone Independent New Task Window) from anywhere on macOS!
        hotkeyManager.registerCommandShiftK { [weak self] in
            self?.uiState.openCreateTaskPanel(initialTarget: nil)
        }

        store.start()

        // Launch shows Surface 1 (Floating Braided Cord) + Surface 3 (Compact 460pt Task Hub)
        // so the user immediately sees Knotty opened; closing the Hub leaves the cord and all
        // independent per-task windows completely unaffected!
        cord.show()
        workspace.showAndFocus()
    }

    func applicationWillTerminate(_ notification: Notification) {
        cancellables.removeAll()
        for source in signalSources {
            source.cancel()
        }
        signalSources.removeAll()
        hotkeyManager.unregister()

        taskWindowManager?.closeAllTaskWindows()
        createTaskController?.close()
        workspaceController?.close()
        cordController?.close()

        EmbeddedTerminalRegistry.shared.cleanupAllSynchronously()
        store.terminateDaemonIfOwned()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        false
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        NSApp.activate(ignoringOtherApps: true)
        let visibleWindows = AppWindowCycler.cyclableWindows()
        if let frontmost = visibleWindows.last {
            frontmost.makeKeyAndOrderFront(nil)
            return true
        }
        if let minimized = NSApp.windows.first(where: {
            $0.isMiniaturized && !$0.isExcludedFromWindowsMenu && !($0 is FloatingKnotPanel)
        }) {
            minimized.deminiaturize(nil)
            minimized.makeKeyAndOrderFront(nil)
            return true
        }
        workspaceController?.showAndFocus()
        return true
    }

    @objc private func handleMenuNewTask(_ sender: Any?) {
        uiState.openCreateTaskPanel(initialTarget: nil)
    }

    @objc private func handleCycleNextWindow(_ sender: Any?) {
        AppWindowCycler.cycleVisibleWindows(reverse: false)
    }

    @objc private func handleCyclePreviousWindow(_ sender: Any?) {
        AppWindowCycler.cycleVisibleWindows(reverse: true)
    }

    private func installTerminationSignalHandlers() {
        for sig in [SIGTERM, SIGINT] {
            signal(sig, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: sig, queue: .main)
            source.setEventHandler {
                NSApp.terminate(nil)
            }
            source.resume()
            signalSources.append(source)
        }
    }

    private func installMinimalMainMenu(lang: AppLanguage = .en) {
        let mainMenu = NSMenu()

        let appMenuItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(
            withTitle: L10n.tr("Hide Knotty", "隐藏 Knotty", lang: lang),
            action: #selector(NSApplication.hide(_:)),
            keyEquivalent: "h"
        )
        appMenu.addItem(.separator())
        appMenu.addItem(
            withTitle: L10n.tr("Quit Knotty", "退出 Knotty", lang: lang),
            action: #selector(NSApplication.terminate(_:)),
            keyEquivalent: "q"
        )
        appMenuItem.submenu = appMenu
        mainMenu.addItem(appMenuItem)

        let fileMenuItem = NSMenuItem()
        let fileMenu = NSMenu(title: L10n.tr("File", "文件", lang: lang))
        let newTaskItem = NSMenuItem(
            title: L10n.tr("New Task", "新建任务", lang: lang),
            action: #selector(handleMenuNewTask(_:)),
            keyEquivalent: "n"
        )
        newTaskItem.target = self
        fileMenu.addItem(newTaskItem)
        fileMenu.addItem(
            withTitle: L10n.tr("Close Window", "关闭窗口", lang: lang),
            action: #selector(NSWindow.performClose(_:)),
            keyEquivalent: "w"
        )
        fileMenuItem.submenu = fileMenu
        mainMenu.addItem(fileMenuItem)

        let editMenuItem = NSMenuItem()
        let editMenu = NSMenu(title: L10n.tr("Edit", "编辑", lang: lang))
        editMenu.addItem(withTitle: L10n.tr("Undo", "撤销", lang: lang), action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: L10n.tr("Redo", "重做", lang: lang), action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: L10n.tr("Cut", "剪切", lang: lang), action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: L10n.tr("Copy", "拷贝", lang: lang), action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: L10n.tr("Paste", "粘贴", lang: lang), action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: L10n.tr("Select All", "全选", lang: lang), action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu
        mainMenu.addItem(editMenuItem)

        let windowMenuItem = NSMenuItem()
        let windowMenu = NSMenu(title: L10n.tr("Window", "窗口", lang: lang))
        windowMenu.addItem(
            withTitle: L10n.tr("Minimize", "最小化", lang: lang),
            action: #selector(NSWindow.performMiniaturize(_:)),
            keyEquivalent: "m"
        )
        windowMenu.addItem(
            withTitle: L10n.tr("Zoom", "缩放", lang: lang),
            action: #selector(NSWindow.performZoom(_:)),
            keyEquivalent: ""
        )
        windowMenu.addItem(.separator())

        let nextWindowItem = NSMenuItem(
            title: L10n.tr("Cycle Next Window", "切换下一个窗口", lang: lang),
            action: #selector(handleCycleNextWindow(_:)),
            keyEquivalent: "`"
        )
        nextWindowItem.keyEquivalentModifierMask = [.command]
        nextWindowItem.target = self
        windowMenu.addItem(nextWindowItem)

        let prevWindowItem = NSMenuItem(
            title: L10n.tr("Cycle Previous Window", "切换上一个窗口", lang: lang),
            action: #selector(handleCyclePreviousWindow(_:)),
            keyEquivalent: "`"
        )
        prevWindowItem.keyEquivalentModifierMask = [.command, .shift]
        prevWindowItem.target = self
        windowMenu.addItem(prevWindowItem)

        windowMenu.addItem(.separator())
        windowMenu.addItem(
            withTitle: L10n.tr("Bring All to Front", "全部置于最前", lang: lang),
            action: #selector(NSApplication.arrangeInFront(_:)),
            keyEquivalent: ""
        )
        windowMenuItem.submenu = windowMenu
        mainMenu.addItem(windowMenuItem)

        NSApplication.shared.mainMenu = mainMenu
        NSApplication.shared.windowsMenu = windowMenu
    }
}
