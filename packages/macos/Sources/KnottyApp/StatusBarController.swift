import AppKit
import Combine
import KnottyCore

/// Native macOS Menu Bar status item with a programmatically rendered Retina braided-knot template icon.
@MainActor
final class StatusBarController: NSObject, NSMenuDelegate {
    private let store: KnottyStore
    private let uiState: KnottyUIState
    private weak var cordController: FloatingPanelController?
    private weak var taskWindowManager: TaskWindowManager?
    private weak var workspaceController: WorkspacePanelController?
    private weak var createTaskController: CreateTaskPanelController?

    private let statusItem: NSStatusItem
    private let menu: NSMenu
    private var cancellables: Set<AnyCancellable> = []

    init(
        store: KnottyStore,
        uiState: KnottyUIState,
        cordController: FloatingPanelController,
        taskWindowManager: TaskWindowManager,
        workspaceController: WorkspacePanelController,
        createTaskController: CreateTaskPanelController
    ) {
        self.store = store
        self.uiState = uiState
        self.cordController = cordController
        self.taskWindowManager = taskWindowManager
        self.workspaceController = workspaceController
        self.createTaskController = createTaskController
        self.statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        self.menu = NSMenu()
        super.init()

        if let button = statusItem.button {
            button.image = MenuBarIconRenderer.makeTemplateImage(size: 18)
        }
        updateTooltip()

        menu.delegate = self
        statusItem.menu = menu
        rebuildMenu()

        store.$snapshot
            .map(\.settings.language)
            .removeDuplicates()
            .dropFirst()
            .sink { [weak self] _ in
                self?.updateTooltip()
                self?.rebuildMenu()
            }
            .store(in: &cancellables)
    }

    private func updateTooltip() {
        let lang = store.language
        statusItem.button?.toolTip = L10n.tr(
            "Knotty — Braided Task Cord & AI Agent Workspace (⌘⇧K New Task)",
            "Knotty — 结绳记事 · AI Agent 独立工作区 (⌘⇧K 新建任务)",
            lang: lang
        )
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        rebuildMenu()
    }

    private func rebuildMenu() {
        let lang = store.language
        menu.removeAllItems()

        // 1. Open / Hide Compact Task Hub (Surface 3)
        let toggleWorkspaceItem = NSMenuItem(
            title: uiState.isWorkspacePanelVisible
                ? L10n.tr("Hide Task Hub", "隐藏任务总览", lang: lang)
                : L10n.tr("Open Task Hub", "打开任务总览", lang: lang),
            action: #selector(handleToggleWorkspace),
            keyEquivalent: ""
        )
        toggleWorkspaceItem.target = self
        menu.addItem(toggleWorkspaceItem)

        // 2. New Task Standalone Independent Window (Surface 4, ⌘⇧K)
        let newTaskItem = NSMenuItem(
            title: L10n.tr("New Task", "新建任务", lang: lang),
            action: #selector(handleNewTask),
            keyEquivalent: "k"
        )
        newTaskItem.keyEquivalentModifierMask = [.command, .shift]
        newTaskItem.target = self
        menu.addItem(newTaskItem)

        // 2b. Open Independent Per-Task Windows Submenu + Close All (Surface 2)
        let openTasks = taskWindowManager?.openTaskList() ?? []
        if !openTasks.isEmpty {
            menu.addItem(.separator())

            let openWindowsParent = NSMenuItem(
                title: L10n.tr(
                    "Open Task Windows (\(openTasks.count))",
                    "已打开的任务窗口 (\(openTasks.count))",
                    lang: lang
                ),
                action: nil,
                keyEquivalent: ""
            )
            let openWindowsMenu = NSMenu()
            for entry in openTasks {
                let truncated = entry.title.count > 34
                    ? "\(entry.title.prefix(33))…"
                    : entry.title
                let item = NSMenuItem(
                    title: truncated,
                    action: #selector(handleFocusTaskWindow(_:)),
                    keyEquivalent: ""
                )
                item.representedObject = entry.id
                item.target = self
                openWindowsMenu.addItem(item)
            }
            openWindowsMenu.addItem(.separator())
            let closeAllInSubmenu = NSMenuItem(
                title: L10n.tr("Close All Task Windows", "关闭所有任务窗口", lang: lang),
                action: #selector(handleCloseAllTaskWindows),
                keyEquivalent: ""
            )
            closeAllInSubmenu.target = self
            openWindowsMenu.addItem(closeAllInSubmenu)
            openWindowsParent.submenu = openWindowsMenu
            menu.addItem(openWindowsParent)

            let closeAllItem = NSMenuItem(
                title: L10n.tr("Close All Task Windows", "关闭所有任务窗口", lang: lang),
                action: #selector(handleCloseAllTaskWindows),
                keyEquivalent: ""
            )
            closeAllItem.target = self
            menu.addItem(closeAllItem)
        }

        menu.addItem(.separator())

        // 3. Cord Opacity Submenu
        let pct = Int((store.settings.cordOpacity * 100).rounded())
        let opacityParent = NSMenuItem(
            title: L10n.tr("Cord Opacity (\(pct)%)", "绳结透明度 (\(pct)%)", lang: lang),
            action: nil,
            keyEquivalent: ""
        )
        let opacityMenu = NSMenu()

        for preset in [25, 50, 75, 100] {
            let item = NSMenuItem(
                title: "\(preset)%",
                action: #selector(handleOpacityPreset(_:)),
                keyEquivalent: ""
            )
            item.tag = preset
            item.target = self
            item.state = (abs(pct - preset) <= 3) ? .on : .off
            opacityMenu.addItem(item)
        }

        opacityMenu.addItem(.separator())

        let boostItem = NSMenuItem(
            title: L10n.tr("Boost Opacity on Hover", "悬停自动提亮", lang: lang),
            action: #selector(handleToggleHoverBoost),
            keyEquivalent: ""
        )
        boostItem.target = self
        boostItem.state = store.settings.hoverOpacityBoost ? .on : .off
        opacityMenu.addItem(boostItem)

        opacityParent.submenu = opacityMenu
        menu.addItem(opacityParent)

        // 4. Dock Edge Submenu
        let dockParent = NSMenuItem(
            title: L10n.tr("Dock Edge", "贴边位置", lang: lang),
            action: nil,
            keyEquivalent: ""
        )
        let dockMenu = NSMenu()

        let rightItem = NSMenuItem(
            title: L10n.tr("Dock Right", "吸附右侧", lang: lang),
            action: #selector(handleDockRight),
            keyEquivalent: ""
        )
        rightItem.target = self
        rightItem.state = (store.settings.dockEdge == .right) ? .on : .off
        dockMenu.addItem(rightItem)

        let leftItem = NSMenuItem(
            title: L10n.tr("Dock Left", "吸附左侧", lang: lang),
            action: #selector(handleDockLeft),
            keyEquivalent: ""
        )
        leftItem.target = self
        leftItem.state = (store.settings.dockEdge == .left) ? .on : .off
        dockMenu.addItem(leftItem)

        dockParent.submenu = dockMenu
        menu.addItem(dockParent)

        // 4b. Quick Language Toggle (English / 中文)
        let languageItem = NSMenuItem(
            title: lang == .en ? "Language: English → 中文" : "语言: 中文 → English",
            action: #selector(handleToggleLanguage),
            keyEquivalent: ""
        )
        languageItem.target = self
        menu.addItem(languageItem)

        menu.addItem(.separator())

        // 5. Daemon Connection Status + Reconnect
        let statusTitle: String = {
            switch store.connectionMode {
            case .live:
                let managed = store.isDaemonManagedByApp
                    ? L10n.tr(" (Managed)", " (App 托管)", lang: lang)
                    : ""
                return L10n.tr(
                    "● Live · Daemon Connected\(managed)",
                    "● Live · 已连接 Daemon\(managed)",
                    lang: lang
                )
            case .connecting:
                return L10n.tr("◐ Connecting to Daemon...", "◐ 连接 Daemon 中...", lang: lang)
            case .demo:
                return L10n.tr("○ Offline · Demo Mode", "○ Demo · 离线演示模式", lang: lang)
            }
        }()
        let statusHeader = NSMenuItem(title: statusTitle, action: nil, keyEquivalent: "")
        statusHeader.isEnabled = false
        menu.addItem(statusHeader)

        let reconnectItem = NSMenuItem(
            title: L10n.tr("Reconnect Daemon", "重新连接 Daemon", lang: lang),
            action: #selector(handleReconnect),
            keyEquivalent: ""
        )
        reconnectItem.target = self
        menu.addItem(reconnectItem)

        // 6. Copy MCP Config Submenu
        let mcpParent = NSMenuItem(
            title: L10n.tr("Copy MCP Config", "复制 MCP 配置", lang: lang),
            action: nil,
            keyEquivalent: ""
        )
        let mcpMenu = NSMenu()

        let clients: [(title: String, id: McpClientId)] = [
            ("Antigravity", .antigravity),
            ("Claude Code", .claudeCode),
            ("Claude Desktop", .claudeDesktop),
            ("Cursor", .cursor),
        ]
        for entry in clients {
            let item = NSMenuItem(
                title: entry.title,
                action: #selector(handleCopyMcpClient(_:)),
                keyEquivalent: ""
            )
            item.representedObject = entry.id.rawValue
            item.target = self
            mcpMenu.addItem(item)
        }

        mcpMenu.addItem(.separator())

        let httpUrlItem = NSMenuItem(
            title: "Streamable HTTP URL (\(store.mcpConfigs.mcpHttpUrl))",
            action: #selector(handleCopyMcpHttpUrl),
            keyEquivalent: ""
        )
        httpUrlItem.target = self
        mcpMenu.addItem(httpUrlItem)

        mcpParent.submenu = mcpMenu
        menu.addItem(mcpParent)

        menu.addItem(.separator())

        // 7. Quit Knotty
        let quitItem = NSMenuItem(
            title: L10n.tr("Quit Knotty", "退出 Knotty", lang: lang),
            action: #selector(handleQuit),
            keyEquivalent: "q"
        )
        quitItem.keyEquivalentModifierMask = [.command]
        quitItem.target = self
        menu.addItem(quitItem)
    }

    // MARK: - Menu Actions

    @objc private func handleToggleWorkspace() {
        workspaceController?.toggleVisibility()
    }

    @objc private func handleNewTask() {
        createTaskController?.show(initialTarget: nil)
    }

    @objc private func handleFocusTaskWindow(_ sender: NSMenuItem) {
        guard let taskId = sender.representedObject as? String else { return }
        taskWindowManager?.openOrFocusTaskWindow(taskId: taskId)
    }

    @objc private func handleCloseAllTaskWindows() {
        taskWindowManager?.closeAllTaskWindows()
    }

    @objc private func handleOpacityPreset(_ sender: NSMenuItem) {
        let value = Double(sender.tag) / 100.0
        store.setCordOpacity(value, immediate: true)
        uiState.flashOpacityHud(sender.tag)
    }

    @objc private func handleToggleHoverBoost() {
        store.setHoverOpacityBoost(!store.settings.hoverOpacityBoost, immediate: true)
    }

    @objc private func handleDockRight() {
        cordController?.snapToEdge(.right, animated: true)
    }

    @objc private func handleDockLeft() {
        cordController?.snapToEdge(.left, animated: true)
    }

    @objc private func handleToggleLanguage() {
        let next: AppLanguage = (store.language == .en) ? .zhCN : .en
        store.updateSettings(UpdateAppearanceSettingsInput(language: next), immediate: true)
        updateTooltip()
        rebuildMenu()
    }

    @objc private func handleReconnect() {
        store.reconnect()
        uiState.showToast(
            L10n.tr("Reconnecting to Knotty Daemon...", "正在重新连接 Knotty Daemon...", lang: store.language)
        )
    }

    @objc private func handleCopyMcpClient(_ sender: NSMenuItem) {
        guard let raw = sender.representedObject as? String,
              let clientId = McpClientId(rawValue: raw)
        else { return }
        let entry = store.mcpConfigs.entry(for: clientId)
        let payload = entry.httpJson ?? entry.stdioJson
        uiState.copyToClipboard(
            payload,
            toast: L10n.tr(
                "Copied \(entry.label) MCP config",
                "已复制 \(entry.label) MCP 配置",
                lang: store.language
            )
        )
    }

    @objc private func handleCopyMcpHttpUrl() {
        uiState.copyToClipboard(
            store.mcpConfigs.mcpHttpUrl,
            toast: L10n.tr(
                "Copied Streamable HTTP URL",
                "已复制 Streamable HTTP URL",
                lang: store.language
            )
        )
    }

    @objc private func handleQuit() {
        NSApp.terminate(nil)
    }
}
