import KnottyCore
import SwiftUI

/// Surface 3 — Sleek Compact Task Hub / Overview Window (`460×600`, `minSize: 380×420`).
/// Pure, ultra-scannable task list & control hub with ZERO inline expanded terminals:
/// clicking any task row opens (or raises) THAT task's own independent `TaskDetailPanel` window!
struct ExpandedPanelView: View {
    @ObservedObject var store: KnottyStore
    @ObservedObject var uiState: KnottyUIState
    let palette: KnottyPalette
    let visibleTasks: [KnottyTask]

    private var activeBadgeCount: Int {
        store.onlineConnectedAgents.count + store.activeTaskCount
    }

    private var lang: AppLanguage {
        store.language
    }

    var body: some View {
        ZStack(alignment: .topTrailing) {
            VStack(spacing: 0) {
                headerBar

                // Optional Error / Toast Feedback Banner
                if let toast = uiState.toastMessage {
                    feedbackBanner(text: toast, tint: palette.navyKnot, icon: "checkmark.circle.fill")
                } else if let err = store.lastError {
                    feedbackBanner(text: err, tint: palette.crimson, icon: "exclamationmark.triangle.fill") {
                        store.clearError()
                    }
                }

                Divider().overlay(palette.divider)

                // Body Switches Between Main Single-Task Accordion List, Session Import, MCP Drawer, and Settings
                switch uiState.activeOverlay {
                case .none:
                    mainTasksContent
                case .sessionImport:
                    SessionImportView(store: store, uiState: uiState, palette: palette)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                case .mcpDrawer:
                    AgentMcpDrawerView(store: store, uiState: uiState, palette: palette)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                case .settings:
                    SettingsView(store: store, uiState: uiState, palette: palette)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(
                VisualEffectBackdrop(
                    isDark: palette.isDark,
                    panelOpacity: store.settings.panelOpacity,
                    cornerRadius: KnottyMetrics.workspaceCornerRadius,
                    isSnapshotMode: uiState.isSnapshotMode
                )
            )
            .clipShape(RoundedRectangle(cornerRadius: KnottyMetrics.workspaceCornerRadius, style: .continuous))

            // Floating Translucent Opacity Popover anchored cleanly beneath header controls
            if uiState.showOpacityPopover {
                OpacityPopoverView(store: store, uiState: uiState, palette: palette)
                    .nonDraggableHeaderControl()
                    .padding(.top, 56)
                    .padding(.trailing, 14)
                    .transition(.opacity.combined(with: .scale(scale: 0.96, anchor: .topTrailing)))
                    .zIndex(50)
            }
        }
    }

    // MARK: - Sleek Compact Task Hub Header Bar

    private var headerBar: some View {
        let openCount = uiState.openTaskWindowIds.count
        return HStack(spacing: 8) {
            KnotEmblemView(size: 20, showTile: true, isDark: palette.isDark)

            VStack(alignment: .leading, spacing: 1.5) {
                HStack(spacing: 5.5) {
                    Text("Knotty")
                        .font(.system(size: 15.5, weight: .bold))
                        .foregroundStyle(palette.textPrimary)

                    connectionPill
                }

                HStack(spacing: 4) {
                    Text(
                        L10n.tr(
                            "\(store.completedTaskCount)/\(store.tasks.count) tied",
                            "\(store.completedTaskCount)/\(store.tasks.count) 已打结",
                            lang: lang
                        )
                    )
                    .font(.system(size: 10.5, weight: .regular))
                    .foregroundStyle(palette.textSecondary)
                    .monospacedDigit()

                    if openCount > 0 {
                        Text(
                            L10n.tr("· \(openCount) open", "· \(openCount) 窗", lang: lang)
                        )
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundStyle(palette.indigo)
                        .monospacedDigit()
                    }
                }
            }
            .fixedSize()

            Spacer(minLength: 4)

            HStack(spacing: 4) {
                // Prominent "+ New Task" CTA Pill (opens Surface 4 standalone independent New Task window)
                Button {
                    uiState.showOpacityPopover = false
                    uiState.openCreateTaskPanel(initialTarget: nil)
                } label: {
                    HStack(spacing: 3.5) {
                        Image(systemName: "plus")
                            .font(.system(size: 10, weight: .bold))
                        Text(L10n.tr("New Task", "新建任务", lang: lang))
                            .font(.system(size: 11, weight: .semibold))
                    }
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, 9.5)
                    .frame(height: 26)
                    .background(
                        Capsule(style: .continuous)
                            .fill(palette.indigo)
                    )
                    .shadow(color: palette.indigo.opacity(0.26), radius: 4, y: 1.5)
                    .contentShape(Capsule(style: .continuous))
                }
                .buttonStyle(.plain)
                .fixedSize()
                .help(L10n.tr("Create a new task in a standalone window (⌘N / ⌘⇧K)", "在独立窗口中新建任务 (⌘N / ⌘⇧K)", lang: lang))

                // Import Historical Agent Sessions Toggle
                headerIconButton(
                    systemName: "clock.arrow.circlepath",
                    isActive: uiState.activeOverlay == .sessionImport,
                    help: L10n.tr("Import historical Antigravity / Codex / Claude sessions", "导入 Antigravity / Codex / Claude 历史对话为任务", lang: lang)
                ) {
                    uiState.openSessionImport()
                }

                // Opacity Popover Toggle
                headerIconButton(
                    systemName: "drop.halffull",
                    isActive: uiState.showOpacityPopover,
                    help: L10n.tr("Cord & glass opacity", "绳结与毛玻璃透明度", lang: lang)
                ) {
                    withAnimation(.easeOut(duration: 0.16)) {
                        uiState.showOpacityPopover.toggle()
                    }
                }

                // Agents & MCP Drawer Toggle with Active Count Badge
                headerIconButton(
                    systemName: "antenna.radiowaves.left.and.right",
                    isActive: uiState.activeOverlay == .mcpDrawer,
                    badgeCount: activeBadgeCount,
                    help: L10n.tr("Reverse-control MCP Agents & setup", "反向控制 MCP Agents & 接入配置", lang: lang)
                ) {
                    uiState.openMcpDrawer(tab: .agents)
                }

                // Always-on-Top Pin Toggle (persisted)
                headerIconButton(
                    systemName: uiState.isWorkspacePinnedOnTop ? "pin.fill" : "pin",
                    isActive: uiState.isWorkspacePinnedOnTop,
                    activeTint: palette.indigo,
                    help: uiState.isWorkspacePinnedOnTop
                        ? L10n.tr("Unpin Task Hub", "取消任务总览置顶", lang: lang)
                        : L10n.tr("Pin Task Hub on top", "将任务总览置顶悬浮", lang: lang)
                ) {
                    uiState.toggleWorkspacePinnedOnTop(lang: lang)
                }

                // Settings Toggle
                headerIconButton(
                    systemName: "gearshape",
                    isActive: uiState.activeOverlay == .settings,
                    help: L10n.tr("Language, workspaces, CLI agents & appearance", "语言、工作目录、CLI Agents 与外观设置", lang: lang)
                ) {
                    uiState.openSettings()
                }

                // Close Task Hub Button (leaves braided cord + all open independent task windows untouched!)
                headerIconButton(
                    systemName: "xmark",
                    isActive: false,
                    help: L10n.tr("Hide Task Hub; cord & open task windows stay active (⌘W / Esc)", "隐藏任务总览，保留绳结与所有已打开的任务窗口 (⌘W / Esc)", lang: lang)
                ) {
                    uiState.closeWorkspacePanel()
                }
            }
            .nonDraggableHeaderControl()
        }
        .padding(.horizontal, 14)
        .padding(.top, 13)
        .padding(.bottom, 11)
        .windowDraggableHeader()
    }

    private var connectionPill: some View {
        let (label, color): (String, Color) = {
            if uiState.isSnapshotMode {
                return ("Live", palette.emerald)
            }
            switch store.connectionMode {
            case .live: return ("Live", palette.emerald)
            case .connecting: return (L10n.tr("Sync", "连接中", lang: lang), palette.amber)
            case .demo: return (L10n.tr("Offline", "离线", lang: lang), palette.linenStone)
            }
        }()

        return HStack(spacing: 3.5) {
            Circle()
                .fill(color)
                .frame(width: 5.5, height: 5.5)
            Text(label)
                .font(.system(size: 9.5, weight: .semibold))
                .foregroundStyle(color)
        }
        .padding(.horizontal, 6.5)
        .padding(.vertical, 2)
        .background(
            Capsule(style: .continuous)
                .fill(color.opacity(0.13))
        )
        .fixedSize()
    }

    private func headerIconButton(
        systemName: String,
        isActive: Bool,
        activeTint: Color? = nil,
        badgeCount: Int = 0,
        help: String,
        action: @escaping () -> Void
    ) -> some View {
        let fillTint = activeTint ?? palette.navyKnot
        return Button(action: action) {
            ZStack(alignment: .topTrailing) {
                Image(systemName: systemName)
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(isActive ? Color.white : palette.textSecondary)
                    .frame(width: 26, height: 26)
                    .background(
                        RoundedRectangle(cornerRadius: 7.5, style: .continuous)
                            .fill(isActive ? fillTint : palette.chipBackground)
                    )

                if badgeCount > 0 && !isActive {
                    Text("\(min(badgeCount, 99))")
                        .font(.system(size: 8.5, weight: .bold))
                        .foregroundStyle(Color.white)
                        .padding(.horizontal, 3.5)
                        .frame(minWidth: 14, minHeight: 14)
                        .background(Capsule().fill(palette.indigo))
                        .offset(x: 4, y: -4)
                }
            }
            .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .buttonStyle(.plain)
        .help(help)
    }

    // MARK: - Compact Task Hub List (Zero Inline Terminals!)

    private var mainTasksContent: some View {
        VStack(spacing: 0) {
            if visibleTasks.isEmpty {
                emptyTasksPlaceholder
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ScrollViewReader { scrollProxy in
                    ScrollView(.vertical, showsIndicators: !uiState.isSnapshotMode) {
                        VStack(spacing: 6) {
                            ForEach(visibleTasks) { task in
                                TaskRowView(
                                    task: task,
                                    store: store,
                                    uiState: uiState,
                                    palette: palette
                                )
                                .id(task.id)
                            }
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 10)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .onChange(of: uiState.scrollToTaskId) { _, targetId in
                        guard let targetId else { return }
                        DispatchQueue.main.async {
                            withAnimation(.easeOut(duration: 0.2)) {
                                scrollProxy.scrollTo(targetId, anchor: .top)
                            }
                            if uiState.scrollToTaskId == targetId {
                                uiState.scrollToTaskId = nil
                            }
                        }
                    }
                }
            }

            Divider().overlay(palette.divider)

            footerBar
        }
    }

    private var emptyTasksPlaceholder: some View {
        VStack(spacing: 10) {
            Image(systemName: uiState.filterMode == .all ? "sparkles.rectangle.stack" : "line.3.horizontal.decrease.circle")
                .font(.system(size: 24))
                .foregroundStyle(palette.textMuted)
            Text(
                uiState.filterMode == .all
                    ? L10n.tr("No task knots yet", "还没有任务绳结", lang: lang)
                    : L10n.tr("No tasks match this filter", "当前筛选条件下没有任务", lang: lang)
            )
            .font(.system(size: 13.5, weight: .semibold))
            .foregroundStyle(palette.textPrimary)
            Text(
                uiState.filterMode == .all
                    ? L10n.tr(
                        "Click \"+ New Task\" or press ⌘⇧K to create and dispatch a task in its own window.",
                        "点击右上角「+ 新建任务」或按 ⌘⇧K 在独立窗口中创建并派发任务",
                        lang: lang
                    )
                    : L10n.tr(
                        "Switch the bottom filter pill to inspect tasks in other states.",
                        "切换底部筛选条件即可查看其他状态的任务",
                        lang: lang
                    )
            )
            .font(.system(size: 11.5))
            .foregroundStyle(palette.textSecondary)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 28)

            if uiState.filterMode == .all {
                Button {
                    uiState.openCreateTaskPanel(initialTarget: nil)
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "plus")
                            .font(.system(size: 10.5, weight: .bold))
                        Text(L10n.tr("New Task", "新建任务", lang: lang))
                            .font(.system(size: 11.5, weight: .semibold))
                    }
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 6.5)
                    .background(Capsule(style: .continuous).fill(palette.indigo))
                }
                .buttonStyle(.plain)
                .padding(.top, 4)
            }
        }
        .padding(.vertical, 40)
    }

    // MARK: - Footer Bar

    private var footerBar: some View {
        HStack(spacing: 5) {
            Text(
                L10n.tr(
                    "\(store.completedTaskCount)/\(store.tasks.count) tied",
                    "结绳 \(store.completedTaskCount)/\(store.tasks.count)",
                    lang: lang
                )
            )
            .font(.system(size: 10.5, weight: .semibold))
            .foregroundStyle(palette.textSecondary)
            .monospacedDigit()
            .fixedSize()

            Spacer(minLength: 4)

            HStack(spacing: 2.5) {
                filterPill(L10n.tr("All", "全部", lang: lang), mode: .all)
                filterPill(L10n.tr("Active", "待办", lang: lang), mode: .pending)
                filterPill(L10n.tr("Running", "执行中", lang: lang), mode: .active)
                filterPill(L10n.tr("Done", "已完成", lang: lang), mode: .completed)
            }

            Spacer(minLength: 4)

            Button {
                Task {
                    await store.clearCompleted()
                }
            } label: {
                HStack(spacing: 3) {
                    Image(systemName: "scissors")
                        .font(.system(size: 9.5, weight: .semibold))
                    Text(L10n.tr("Untie", "解绳", lang: lang))
                        .font(.system(size: 10.5, weight: .semibold))
                }
                .foregroundStyle(store.completedTaskCount > 0 ? palette.textPrimary : palette.textMuted)
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
                .background(
                    Capsule(style: .continuous)
                        .fill(palette.chipBackground)
                )
            }
            .buttonStyle(.plain)
            .disabled(store.completedTaskCount == 0)
            .opacity(store.completedTaskCount > 0 ? 1.0 : 0.45)
            .fixedSize()
            .help(L10n.tr("Clear all completed knots", "剪断并清理全部已完成绳结", lang: lang))
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
    }

    private func filterPill(_ label: String, mode: TaskFilterMode) -> some View {
        let selected = (uiState.filterMode == mode)
        return Button {
            withAnimation(.easeOut(duration: 0.14)) {
                uiState.filterMode = mode
            }
        } label: {
            Text(label)
                .font(.system(size: 10.5, weight: selected ? .semibold : .medium))
                .foregroundStyle(selected ? Color.white : palette.textSecondary)
                .padding(.horizontal, 8)
                .padding(.vertical, 3.5)
                .background(
                    Capsule(style: .continuous)
                        .fill(selected ? palette.navyKnot : Color.clear)
                )
                .contentShape(Capsule(style: .continuous))
        }
        .buttonStyle(.plain)
        .fixedSize()
    }

    private func feedbackBanner(
        text: String,
        tint: Color,
        icon: String,
        onDismiss: (() -> Void)? = nil
    ) -> some View {
        HStack(spacing: 6) {
            Image(systemName: icon)
                .font(.system(size: 10.5))
            Text(text)
                .font(.system(size: 11, weight: .medium))
                .lineLimit(3)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 4)
            if let onDismiss {
                Button(action: onDismiss) {
                    Image(systemName: "xmark")
                        .font(.system(size: 9, weight: .bold))
                }
                .buttonStyle(.plain)
            }
        }
        .foregroundStyle(Color.white)
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(
            RoundedRectangle(cornerRadius: 9, style: .continuous)
                .fill(tint.opacity(0.92))
        )
        .padding(.horizontal, 14)
        .padding(.bottom, 8)
        .transition(.opacity.combined(with: .move(edge: .top)))
    }
}
