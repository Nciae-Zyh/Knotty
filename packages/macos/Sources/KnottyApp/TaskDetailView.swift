import AppKit
import KnottyCore
import SwiftUI

/// Surface 2 — Single-Task Independent Window View (`TaskDetailPanel`).
/// Houses ONLY THIS ONE TASK with zero sibling clutter:
/// - Header: Knot status circle, 16pt Semibold Hero Title, quiet interactive metadata strip,
///   individual `📌 置顶` toggle & `×` close button.
/// - Clickable description / AI prompt card (when present).
/// - Progress bar + substantive progress note (suppressing boilerplate).
/// - Restrained reverse-control action bar (`切入 iTerm` / `派发` / `暂停` / `恢复` / `引导` / `停止` / `红绳` / `删除`).
/// - Flexible full-height Live Console (`SwiftTerm` + `tmux` / Structured Logs) + bottom Steer input bar
///   that expands smoothly to fill all remaining vertical height as the window resizes!
struct TaskDetailView: View {
    let taskId: String
    @ObservedObject var store: KnottyStore
    @ObservedObject var uiState: KnottyUIState
    @ObservedObject var windowState: TaskDetailWindowState
    let palette: KnottyPalette

    @LocalState private var isDirHovered: Bool = false
    @LocalState private var isDescriptionHovered: Bool = false
    @LocalState private var isSessionPillHovered: Bool = false
    @LocalState private var isMilestonesExpanded: Bool = false
    @LocalState private var showDirPopover: Bool = false
    @LocalState private var steerDraft: String = ""
    @LocalState private var terminalReconnectNonce: Int = 0
    @LocalState private var isTerminalConnected: Bool = true
    @FocusState private var isSteerFocused: Bool

    init(
        taskId: String,
        store: KnottyStore,
        uiState: KnottyUIState,
        windowState: TaskDetailWindowState,
        palette: KnottyPalette,
        initialMilestonesExpanded: Bool = false
    ) {
        self.taskId = taskId
        self.store = store
        self.uiState = uiState
        self.windowState = windowState
        self.palette = palette
        self._isMilestonesExpanded = LocalState(initialValue: initialMilestonesExpanded)
    }

    private var task: KnottyTask? {
        store.tasks.first(where: { $0.id == taskId })
    }

    private var lang: AppLanguage {
        store.language
    }

    var body: some View {
        Group {
            if let task {
                taskWindowBody(for: task)
            } else {
                missingTaskPlaceholder
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(
            VisualEffectBackdrop(
                isDark: palette.isDark,
                panelOpacity: store.settings.panelOpacity,
                cornerRadius: KnottyMetrics.taskWindowCornerRadius,
                isSnapshotMode: uiState.isSnapshotMode
            )
        )
        .clipShape(RoundedRectangle(cornerRadius: KnottyMetrics.taskWindowCornerRadius, style: .continuous))
        .onChange(of: uiState.steerFocusTaskId) { _, _ in
            consumeSteerFocusIfNeeded()
        }
        .onAppear {
            consumeSteerFocusIfNeeded()
        }
    }

    // MARK: - Main Single-Task Layout

    private func taskWindowBody(for task: KnottyTask) -> some View {
        let meta = store.visualMeta(for: task)
        let latestRun = store.latestRun(for: task.id)
        let hasTmuxWindow = latestRun?.tmuxWindowId != nil
        let isCompleted = (task.status == .completed)
        let isRunning = (task.status == .inProgress)
        let isPaused = (task.status == .paused)
        let isLiveRun = (isRunning || isPaused)
        let logs = store.logs(for: task.id)
        let trimmedDescription = task.description.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanSessionId: String? = {
            guard let raw = task.resumeSessionId?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !raw.isEmpty
            else { return nil }
            return raw
        }()
        let cleanActivityDetail: String? = {
            guard let raw = task.agentActivityDetail?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !raw.isEmpty
            else { return nil }
            return raw
        }()
        let milestones = Array(task.progressMilestones.suffix(8))
        let showSessionMemoryStrip = (cleanSessionId != nil) || (cleanActivityDetail != nil) || !milestones.isEmpty
        let rawVisibleNote = substantiveProgressNote(task.progressNote, status: task.status)
        let visibleNote = (rawVisibleNote == cleanActivityDetail) ? nil : rawVisibleNote
        let isAntigravityMcp = isAntigravityMcpTask(task, connectedAgents: store.connectedAgents)
        let showConsole = hasTmuxWindow || !logs.isEmpty || isLiveRun || task.status == .failed || task.agentTarget.isAssigned || cleanSessionId != nil

        return VStack(alignment: .leading, spacing: 0) {
            // 1. Single-Task Hero Header + Metadata + Pin / Close
            headerSection(
                task: task,
                meta: meta,
                latestRun: latestRun,
                hasTmuxWindow: hasTmuxWindow,
                isCompleted: isCompleted,
                isLiveRun: isLiveRun
            )

            // Optional Window Toast or Error Banner
            if let toast = windowState.localToastMessage {
                feedbackBanner(text: toast, tint: palette.navyKnot, icon: "checkmark.circle.fill")
            } else if let err = store.lastError {
                feedbackBanner(text: err, tint: palette.crimson, icon: "exclamationmark.triangle.fill") {
                    store.clearError()
                }
            }

            Divider().overlay(palette.divider)

            // 2. Body: Description, Session & Progress Memory, Progress, Action Strip, and Flexible Live Console
            VStack(alignment: .leading, spacing: 10) {
                if !trimmedDescription.isEmpty {
                    clickableDescriptionView(
                        task: task,
                        trimmedDescription: trimmedDescription,
                        hasTmuxWindow: hasTmuxWindow,
                        isAntigravityMcp: isAntigravityMcp,
                        isCompleted: isCompleted
                    )
                }

                if showSessionMemoryStrip {
                    sessionMemoryStrip(
                        task: task,
                        meta: meta,
                        sessionId: cleanSessionId,
                        activityDetail: cleanActivityDetail,
                        milestones: milestones
                    )
                }

                if (task.progress != nil && !isCompleted) || visibleNote != nil {
                    progressSection(
                        task: task,
                        isCompleted: isCompleted,
                        isPaused: isPaused,
                        visibleNote: visibleNote
                    )
                }

                actionStrip(
                    task: task,
                    hasTmuxWindow: hasTmuxWindow,
                    isAntigravityMcp: isAntigravityMcp,
                    isRunning: isRunning,
                    isPaused: isPaused,
                    isCompleted: isCompleted
                )

                if showConsole {
                    flexibleLiveConsole(
                        task: task,
                        meta: meta,
                        latestRun: latestRun,
                        hasTmuxWindow: hasTmuxWindow,
                        logs: logs,
                        hasDescription: !trimmedDescription.isEmpty
                    )
                    .frame(minHeight: 220, maxHeight: .infinity)
                } else {
                    memoReadyCard(task: task)
                        .frame(minHeight: 220, maxHeight: .infinity)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 14)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }

    // MARK: - Header Section

    private func headerSection(
        task: KnottyTask,
        meta: TaskVisualMeta,
        latestRun: AgentRun?,
        hasTmuxWindow: Bool,
        isCompleted: Bool,
        isLiveRun: Bool
    ) -> some View {
        HStack(alignment: .top, spacing: 11) {
            TaskStatusCircleButton(
                task: task,
                store: store,
                uiState: uiState,
                palette: palette,
                size: 22
            )
            .nonDraggableHeaderControl()
            .padding(.top, 2)

            VStack(alignment: .leading, spacing: 6) {
                Text(task.title)
                    .font(.system(size: 16, weight: .semibold))
                    .tracking(-0.2)
                    .foregroundStyle(isCompleted ? palette.textMuted : palette.textPrimary)
                    .strikethrough(isCompleted, color: palette.textMuted.opacity(0.75))
                    .lineSpacing(2.5)
                    .lineLimit(3)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)

                metadataStrip(
                    task: task,
                    meta: meta,
                    latestRun: latestRun,
                    hasTmuxWindow: hasTmuxWindow,
                    isLiveRun: isLiveRun
                )
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            // Right-Side Individual Window Controls: Pin + Close
            HStack(spacing: 5) {
                windowControlButton(
                    systemName: windowState.isPinnedOnTop ? "pin.fill" : "pin",
                    isActive: windowState.isPinnedOnTop,
                    activeTint: palette.indigo,
                    help: windowState.isPinnedOnTop
                        ? L10n.tr("Unpin this task window", "取消此任务窗口置顶", lang: lang)
                        : L10n.tr("Pin this task window on top", "将此任务窗口置顶悬浮", lang: lang)
                ) {
                    windowState.onTogglePin?()
                }

                windowControlButton(
                    systemName: "xmark",
                    isActive: false,
                    help: L10n.tr("Close this window; task keeps running (⌘W)", "关闭此任务窗口，不影响任务运行 (⌘W)", lang: lang)
                ) {
                    windowState.onClose?()
                }
            }
            .nonDraggableHeaderControl()
        }
        .padding(.horizontal, 16)
        .padding(.top, 14)
        .padding(.bottom, 12)
        .windowDraggableHeader()
    }

    private func windowControlButton(
        systemName: String,
        isActive: Bool,
        activeTint: Color? = nil,
        help: String,
        action: @escaping () -> Void
    ) -> some View {
        let tint = activeTint ?? palette.navyKnot
        return Button(action: action) {
            Image(systemName: systemName)
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(isActive ? Color.white : palette.textSecondary)
                .frame(width: 28, height: 28)
                .background(
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .fill(isActive ? tint : palette.chipBackground)
                )
                .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .buttonStyle(.plain)
        .help(help)
    }

    // MARK: - Quiet Interactive Metadata Strip

    private func metadataStrip(
        task: KnottyTask,
        meta: TaskVisualMeta,
        latestRun: AgentRun?,
        hasTmuxWindow: Bool,
        isLiveRun: Bool
    ) -> some View {
        let opts = formatInlineAgentOptionsSummary(
            task.agentOptions,
            spec: store.capabilitySpec(for: task.agentTarget),
            language: lang
        )
        let activity = effectiveDisplayActivity(for: task)
        let statusText = TaskPresentation.detailHeaderStatusText(for: task, meta: meta, lang: lang)
        let statusColor = TaskPresentation.statusForegroundColor(for: task, palette: palette)
        let statusWeight: Font.Weight = {
            if task.visualState == .activeWeave {
                return activity == .idle ? .medium : .semibold
            }
            return (isLiveRun || task.visualState == .accentTie || task.visualState == .failedKnot)
                ? .semibold
                : .medium
        }()
        let tmuxDisplayName: String = {
            if let name = latestRun?.tmuxWindowName, !name.isEmpty { return name }
            return latestRun?.tmuxWindowId ?? "tmux"
        }()

        return HStack(spacing: 5) {
            Text(statusText)
                .font(.system(size: 11.2, weight: statusWeight))
                .foregroundStyle(statusColor)
                .lineLimit(1)
                .fixedSize(horizontal: true, vertical: false)
                .layoutPriority(3.0)
                .help(meta.agentLabel.map { "\(statusText) (\($0))" } ?? statusText)

            if shouldShowInlineRedThreadBadge(for: task) {
                TaskPresentation.highPriorityMicroTag(palette: palette, lang: lang)
                    .layoutPriority(2.8)
            }

            TaskPresentation.metadataDot(palette: palette)

            workingDirButton(for: task)
                .nonDraggableHeaderControl()
                .layoutPriority(2.5)

            if hasTmuxWindow {
                TaskPresentation.metadataDot(palette: palette)
                Button {
                    focusAgent(for: task)
                } label: {
                    Text("tmux")
                        .font(.system(size: 9.8, weight: .semibold, design: .monospaced))
                        .foregroundStyle(TaskPresentation.emeraldTextColor(palette: palette))
                        .lineLimit(1)
                        .padding(.horizontal, 4.5)
                        .padding(.vertical, 1)
                        .background(
                            RoundedRectangle(cornerRadius: 4, style: .continuous)
                                .fill(palette.emerald.opacity(palette.isDark ? 0.16 : 0.09))
                        )
                }
                .buttonStyle(.plain)
                .fixedSize()
                .nonDraggableHeaderControl()
                .layoutPriority(2.2)
                .help(L10n.tr("Focus tmux window (\(tmuxDisplayName))", "点击切入 tmux 子窗口 (\(tmuxDisplayName))", lang: lang))
            }

            if !opts.isEmpty {
                TaskPresentation.metadataDot(palette: palette)
                if let workflow = opts.workflow {
                    TaskPresentation.workflowMicroTag(workflow, palette: palette)
                        .layoutPriority(1.6)
                }
                if !opts.details.isEmpty {
                    let detailsText = opts.details.joined(separator: " · ")
                    Text(detailsText)
                        .font(.system(size: 10.8, weight: .regular))
                        .foregroundStyle(palette.textMuted)
                        .lineLimit(1)
                        .truncationMode(.tail)
                        .layoutPriority(0.5)
                        .help(detailsText)
                }
            }

            Spacer(minLength: 0)
        }
    }

    private func workingDirButton(for task: KnottyTask) -> some View {
        Button {
            showDirPopover.toggle()
        } label: {
            HStack(spacing: 3) {
                Image(systemName: "folder")
                    .font(.system(size: 9.5, weight: .medium))
                    .foregroundStyle(isDirHovered ? palette.textPrimary : palette.textMuted)
                Text(TaskPresentation.compactDirLabel(workingDir: task.workingDir, maxLength: 24, lang: lang))
                    .font(.system(size: 11.2, weight: .medium))
                    .foregroundStyle(isDirHovered ? palette.textPrimary : palette.textSecondary)
                    .lineLimit(1)
            }
            .padding(.horizontal, isDirHovered ? 5 : 1)
            .padding(.vertical, 1)
            .background(
                RoundedRectangle(cornerRadius: 4.5, style: .continuous)
                    .fill(isDirHovered ? palette.chipBackground : Color.clear)
            )
            .contentShape(RoundedRectangle(cornerRadius: 4.5, style: .continuous))
        }
        .buttonStyle(.plain)
        .fixedSize(horizontal: true, vertical: false)
        .onHover { hovering in
            withAnimation(.easeOut(duration: 0.12)) {
                isDirHovered = hovering
            }
        }
        .popover(isPresented: $showDirPopover, arrowEdge: .bottom) {
            workingDirPopover(for: task)
        }
        .help(
            task.workingDir.map {
                L10n.tr("Working Directory: \($0) (click to change)", "工作目录: \($0)（点击切换）", lang: lang)
            } ?? L10n.tr("Click to choose a working directory", "点击绑定工作目录", lang: lang)
        )
    }

    private func workingDirPopover(for task: KnottyTask) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(L10n.tr("Switch Working Directory", "切换任务工作目录", lang: lang))
                .font(.system(size: 11.5, weight: .semibold))

            ForEach(store.workspaces) { ws in
                let isSelected = (task.workingDir == ws.path)
                Button {
                    showDirPopover = false
                    Task {
                        await store.updateTask(
                            id: task.id,
                            UpdateTaskInput(workingDir: .value(ws.path))
                        )
                    }
                } label: {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(Color(hex: ws.color))
                            .frame(width: 6.5, height: 6.5)
                        Text(ws.name)
                            .font(.system(size: 11.5, weight: .medium))
                        Spacer(minLength: 6)
                        if isSelected {
                            Image(systemName: "checkmark")
                                .font(.system(size: 10, weight: .bold))
                                .foregroundStyle(palette.indigo)
                        }
                    }
                    .padding(.horizontal, 6)
                    .padding(.vertical, 4)
                    .background(
                        RoundedRectangle(cornerRadius: 6, style: .continuous)
                            .fill(isSelected ? palette.indigo.opacity(0.11) : Color.clear)
                    )
                }
                .buttonStyle(.plain)
            }

            Divider()

            Button {
                showDirPopover = false
                let initial = task.workingDir
                let id = task.id
                DirectoryPicker.pickDirectory(initialPath: initial, lang: lang) { picked in
                    guard let picked else { return }
                    Task {
                        await store.updateTask(
                            id: id,
                            UpdateTaskInput(workingDir: .value(picked))
                        )
                    }
                }
            } label: {
                HStack(spacing: 5) {
                    Image(systemName: "folder.badge.plus")
                        .font(.system(size: 11))
                    Text(L10n.tr("Browse Folder...", "浏览本地目录...", lang: lang))
                        .font(.system(size: 11.5, weight: .semibold))
                }
                .foregroundStyle(palette.indigo)
            }
            .buttonStyle(.plain)
        }
        .padding(10)
        .frame(width: 218)
    }

    // MARK: - Description & Progress

    private func clickableDescriptionView(
        task: KnottyTask,
        trimmedDescription: String,
        hasTmuxWindow: Bool,
        isAntigravityMcp: Bool,
        isCompleted: Bool
    ) -> some View {
        let emerald = TaskPresentation.emeraldTextColor(palette: palette)
        return Button {
            focusAgent(for: task)
        } label: {
            HStack(alignment: .top, spacing: 6) {
                Text(trimmedDescription)
                    .font(.system(size: 12, weight: .regular))
                    .foregroundStyle(
                        isCompleted
                            ? palette.textMuted.opacity(0.82)
                            : (isDescriptionHovered ? palette.textPrimary : palette.textSecondary)
                    )
                    .lineSpacing(2.2)
                    .lineLimit(4)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)

                Spacer(minLength: 4)

                Image(systemName: "arrow.up.right")
                    .font(.system(size: 9.5, weight: .semibold))
                    .foregroundStyle(
                        hasTmuxWindow
                            ? emerald.opacity(isDescriptionHovered ? 0.95 : 0.5)
                            : (isAntigravityMcp
                                ? palette.indigo.opacity(isDescriptionHovered ? 0.95 : 0.5)
                                : palette.textMuted.opacity(isDescriptionHovered ? 0.85 : 0.35))
                    )
                    .padding(.top, 2.5)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7.5)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: 9, style: .continuous)
                    .fill(
                        isDescriptionHovered
                            ? (hasTmuxWindow ? palette.emerald.opacity(0.08) : palette.indigo.opacity(0.07))
                            : palette.subcardBackground
                    )
            )
            .overlay(
                RoundedRectangle(cornerRadius: 9, style: .continuous)
                    .strokeBorder(
                        isDescriptionHovered
                            ? (hasTmuxWindow ? palette.emerald.opacity(0.24) : palette.indigo.opacity(0.22))
                            : palette.divider.opacity(0.7),
                        lineWidth: 0.65
                    )
            )
            .contentShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
        }
        .buttonStyle(.plain)
        .onHover { hovering in
            withAnimation(.easeOut(duration: 0.12)) {
                isDescriptionHovered = hovering
            }
            guard !uiState.isSnapshotMode else { return }
            if hovering {
                NSCursor.pointingHand.set()
            } else {
                NSCursor.arrow.set()
            }
        }
        .onDisappear {
            if isDescriptionHovered {
                isDescriptionHovered = false
                if !uiState.isSnapshotMode {
                    NSCursor.arrow.set()
                }
            }
        }
        .help(L10n.tr("Click to focus the linked Agent / iTerm2 window", "点击直接聚焦并切入对应的 Agent / iTerm2 窗口", lang: lang))
    }

    private func progressSection(
        task: KnottyTask,
        isCompleted: Bool,
        isPaused: Bool,
        visibleNote: String?
    ) -> some View {
        let isWarning = visibleNote.map { note in
            let lower = note.lowercased()
            return note.contains("等待终端")
                || note.contains("未能启动")
                || note.contains("超时")
                || lower.contains("waiting for terminal")
                || lower.contains("failed to start")
                || lower.contains("timed out")
        } ?? false
        let noteColor: Color = {
            if task.status == .failed { return palette.crimson }
            if isWarning { return palette.amber }
            return palette.textSecondary
        }()

        return VStack(alignment: .leading, spacing: 4.5) {
            if let progress = task.progress, !isCompleted {
                let activity = effectiveDisplayActivity(for: task)
                let barColors: [Color] = {
                    if isPaused || activity == .needsInput {
                        return [palette.amber, Color(hex: "#F4BC68")]
                    }
                    if activity == .turnCompleted {
                        return [TaskPresentation.emeraldTextColor(palette: palette), Color(hex: "#34D399")]
                    }
                    return [palette.indigo, Color(hex: "#7B94FF")]
                }()
                GeometryReader { geo in
                    let clamped = max(0.04, min(1.0, progress / 100.0))
                    ZStack(alignment: .leading) {
                        Capsule(style: .continuous)
                            .fill(palette.divider)
                        Capsule(style: .continuous)
                            .fill(
                                LinearGradient(
                                    colors: barColors,
                                    startPoint: .leading,
                                    endPoint: .trailing
                                )
                            )
                            .frame(width: geo.size.width * clamped)
                    }
                }
                .frame(height: 4)
            }

            if let note = visibleNote {
                let prefix = (task.progress != nil && !isCompleted)
                    ? "\(Int(task.progress!.rounded()))% · "
                    : ""
                Text("\(prefix)\(note)")
                    .font(.system(size: 11.2, weight: task.status == .failed || isWarning ? .medium : .regular))
                    .foregroundStyle(noteColor)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
                    .help(note)
            }
        }
    }

    // MARK: - Compact Session & Progress Memory Strip

    private func sessionMemoryStrip(
        task: KnottyTask,
        meta: TaskVisualMeta,
        sessionId: String?,
        activityDetail: String?,
        milestones: [TaskProgressMilestone]
    ) -> some View {
        let activity = effectiveDisplayActivity(for: task)
        let activityColor = TaskPresentation.activityForegroundColor(for: activity, palette: palette)
        let tealColor = TaskPresentation.tealTextColor(palette: palette)
        let resolvedSessionAgent: String = {
            if let profileId = task.sessionProfileId, !profileId.isEmpty {
                let rawName = store.agentProfiles.first(where: { $0.id == profileId })?.name ?? profileId
                if let compact = compactAgentDisplayLabel(rawName) {
                    return compact
                }
            }
            return compactAgentDisplayLabel(meta.agentLabel) ?? "Agent"
        }()

        let stripBorderColor: Color = {
            switch activity {
            case .needsInput:
                return activityColor.opacity(palette.isDark ? 0.42 : 0.34)
            case .turnCompleted:
                return activityColor.opacity(palette.isDark ? 0.36 : 0.28)
            case .working, .idle:
                return palette.divider.opacity(0.85)
            }
        }()

        return VStack(alignment: .leading, spacing: 7.5) {
            // Top Line: Interactive Session Pill + Unbind + Live Activity Badge + Milestones Toggle
            HStack(spacing: 6) {
                if let sessionId, let shortId = shortSessionId(sessionId) {
                    let boundTooltip: String = {
                        if let boundAt = task.sessionBoundAt, !boundAt.isEmpty {
                            let rel = formatRelativeTime(boundAt, language: lang)
                            let suffix = rel.isEmpty ? boundAt : "\(boundAt) (\(rel))"
                            return L10n.tr(
                                "Bound Session ID: \(sessionId)\nBound at: \(suffix)\nClick to copy full UUID",
                                "已记忆会话 ID: \(sessionId)\n绑定时间: \(suffix)\n点击复制完整 UUID",
                                lang: lang
                            )
                        }
                        return L10n.tr(
                            "Bound Session ID: \(sessionId)\nClick to copy full UUID",
                            "已记忆会话 ID: \(sessionId)\n点击复制完整 UUID",
                            lang: lang
                        )
                    }()

                    HStack(spacing: 3) {
                        Button {
                            let pasteboard = NSPasteboard.general
                            pasteboard.clearContents()
                            pasteboard.setString(sessionId, forType: .string)
                            windowState.showLocalToast(
                                L10n.tr("Copied session ID: \(shortId)", "已复制会话 ID: \(shortId)", lang: lang),
                                duration: 2.2
                            )
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "link")
                                    .font(.system(size: 9, weight: .semibold))
                                Text("\(resolvedSessionAgent) · \(shortId)")
                                    .font(.system(size: 10.2, weight: .semibold, design: .monospaced))
                                    .lineLimit(1)
                            }
                            .foregroundStyle(tealColor)
                            .padding(.horizontal, 7.5)
                            .padding(.vertical, 3)
                            .background(
                                Capsule(style: .continuous)
                                    .fill(
                                        Color(hex: "#14B8A6").opacity(
                                            isSessionPillHovered
                                                ? (palette.isDark ? 0.26 : 0.16)
                                                : (palette.isDark ? 0.17 : 0.10)
                                        )
                                    )
                            )
                            .overlay(
                                Capsule(style: .continuous)
                                    .strokeBorder(
                                        Color(hex: "#14B8A6").opacity(isSessionPillHovered ? 0.45 : 0.26),
                                        lineWidth: 0.65
                                    )
                            )
                            .contentShape(Capsule(style: .continuous))
                        }
                        .buttonStyle(.plain)
                        .fixedSize()
                        .onHover { hovering in
                            withAnimation(.easeOut(duration: 0.12)) {
                                isSessionPillHovered = hovering
                            }
                        }
                        .help(boundTooltip)

                        Button {
                            Task {
                                await store.unbindTaskSession(id: task.id)
                                windowState.showLocalToast(
                                    L10n.tr(
                                        "Session unbound — next dispatch will start fresh",
                                        "已解除会话绑定 · 下次将开启全新对话",
                                        lang: lang
                                    ),
                                    duration: 2.4
                                )
                            }
                        } label: {
                            Image(systemName: "xmark.circle")
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(palette.textMuted)
                                .frame(width: 20, height: 20)
                                .contentShape(Circle())
                        }
                        .buttonStyle(.plain)
                        .help(L10n.tr("Unbind remembered session ID (start fresh next time)", "解绑已记忆会话 ID（重置后可重新开启全新对话）", lang: lang))
                    }
                }

                if task.status == .inProgress || activity != .idle {
                    Text(agentActivityDetailBadgeLabel(activity, language: lang))
                        .font(.system(size: 10.2, weight: .semibold))
                        .foregroundStyle(activityColor)
                        .lineLimit(1)
                        .padding(.horizontal, 7.5)
                        .padding(.vertical, 3)
                        .background(
                            Capsule(style: .continuous)
                                .fill(activityColor.opacity(palette.isDark ? 0.20 : 0.12))
                        )
                        .overlay(
                            Capsule(style: .continuous)
                                .strokeBorder(activityColor.opacity(palette.isDark ? 0.40 : 0.28), lineWidth: 0.65)
                        )
                        .fixedSize()
                }

                Spacer(minLength: 4)

                if !milestones.isEmpty {
                    Button {
                        withAnimation(.easeOut(duration: 0.16)) {
                            isMilestonesExpanded.toggle()
                        }
                    } label: {
                        HStack(spacing: 3.5) {
                            Image(systemName: "clock.arrow.trianglehead.counterclockwise.rotate.90")
                                .font(.system(size: 9.2, weight: .semibold))
                            Text(
                                L10n.tr(
                                    "Progress Trail (\(milestones.count))",
                                    "进度轨迹 (\(milestones.count))",
                                    lang: lang
                                )
                            )
                            .font(.system(size: 10.2, weight: .medium))
                            .monospacedDigit()
                            Image(systemName: isMilestonesExpanded ? "chevron.up" : "chevron.down")
                                .font(.system(size: 8.5, weight: .semibold))
                        }
                        .foregroundStyle(isMilestonesExpanded ? palette.indigo : palette.textSecondary)
                        .padding(.horizontal, 7.5)
                        .padding(.vertical, 3)
                        .background(
                            Capsule(style: .continuous)
                                .fill(
                                    isMilestonesExpanded
                                        ? palette.indigo.opacity(palette.isDark ? 0.20 : 0.11)
                                        : palette.chipBackground
                                )
                        )
                        .overlay(
                            Capsule(style: .continuous)
                                .strokeBorder(
                                    isMilestonesExpanded ? palette.indigo.opacity(0.30) : palette.chipBorder,
                                    lineWidth: 0.6
                                )
                        )
                    }
                    .buttonStyle(.plain)
                    .fixedSize()
                    .help(
                        isMilestonesExpanded
                            ? L10n.tr("Collapse progress trail", "收起进度轨迹", lang: lang)
                            : L10n.tr("Expand recent \(milestones.count) progress milestones", "展开查看最近 \(milestones.count) 条进度记忆", lang: lang)
                    )
                }
            }

            // Live 1-2 line Activity Detail Banner (Amber question / Emerald conclusion / Indigo status)
            if let detail = activityDetail {
                let bannerIcon: String = {
                    switch activity {
                    case .needsInput: return "questionmark.circle.fill"
                    case .turnCompleted: return "checkmark.circle.fill"
                    case .working: return "sparkle"
                    case .idle: return "info.circle"
                    }
                }()
                let fillOpacity: Double = {
                    switch activity {
                    case .needsInput: return palette.isDark ? 0.17 : 0.10
                    case .turnCompleted: return palette.isDark ? 0.15 : 0.085
                    case .working: return palette.isDark ? 0.13 : 0.07
                    case .idle: return palette.isDark ? 0.08 : 0.045
                    }
                }()
                let strokeOpacity: Double = {
                    switch activity {
                    case .needsInput: return palette.isDark ? 0.46 : 0.36
                    case .turnCompleted: return palette.isDark ? 0.40 : 0.30
                    case .working: return palette.isDark ? 0.30 : 0.22
                    case .idle: return palette.isDark ? 0.18 : 0.14
                    }
                }()

                HStack(alignment: .top, spacing: 6.5) {
                    Image(systemName: bannerIcon)
                        .font(.system(size: 11.2, weight: .semibold))
                        .foregroundStyle(activityColor)
                        .padding(.top, 1.5)
                    Text(detail)
                        .font(.system(size: 11.5, weight: activity == .needsInput ? .medium : .regular))
                        .foregroundStyle(
                            (activity == .needsInput || activity == .turnCompleted)
                                ? palette.textPrimary
                                : palette.textSecondary
                        )
                        .lineSpacing(2)
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 9.5)
                .padding(.vertical, 6.5)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .fill(activityColor.opacity(fillOpacity))
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .strokeBorder(activityColor.opacity(strokeOpacity), lineWidth: 0.8)
                )
                .help(detail)
            }

            // Expandable Progress Milestones Trail (last 8 remembered checkpoints)
            if isMilestonesExpanded && !milestones.isEmpty {
                VStack(alignment: .leading, spacing: 4.5) {
                    ForEach(Array(milestones.enumerated()), id: \.offset) { _, milestone in
                        let dotColor = TaskPresentation.activityForegroundColor(
                            for: milestone.activity,
                            palette: palette
                        )
                        HStack(alignment: .center, spacing: 6) {
                            Circle()
                                .fill(dotColor)
                                .frame(width: 5.5, height: 5.5)

                            Text(formatMilestoneClockTime(milestone.timestamp))
                                .font(.system(size: 9.8, weight: .medium, design: .monospaced))
                                .foregroundStyle(palette.textMuted)
                                .fixedSize()

                            Text(milestone.summary)
                                .font(.system(size: 10.8, weight: .regular))
                                .foregroundStyle(palette.textPrimary.opacity(0.92))
                                .lineLimit(1)
                                .truncationMode(.tail)
                                .help(milestone.summary)

                            Spacer(minLength: 4)

                            Text(milestoneSourceLabel(milestone.source, language: lang))
                                .font(.system(size: 9, weight: .semibold))
                                .foregroundStyle(palette.textSecondary)
                                .padding(.horizontal, 5)
                                .padding(.vertical, 1.5)
                                .background(
                                    RoundedRectangle(cornerRadius: 4, style: .continuous)
                                        .fill(palette.chipBackground)
                                )
                                .fixedSize()
                        }
                    }
                }
                .padding(.horizontal, 8.5)
                .padding(.vertical, 6.5)
                .background(
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .fill(palette.isDark ? Color.black.opacity(0.18) : Color(hex: "#1F2636").opacity(0.032))
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .strokeBorder(palette.divider.opacity(0.75), lineWidth: 0.6)
                )
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .fill(palette.subcardBackground)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(stripBorderColor, lineWidth: 0.75)
        )
    }

    // MARK: - Restrained Reverse-Control Action Bar

    private func actionStrip(
        task: KnottyTask,
        hasTmuxWindow: Bool,
        isAntigravityMcp: Bool,
        isRunning: Bool,
        isPaused: Bool,
        isCompleted: Bool
    ) -> some View {
        let emerald = TaskPresentation.emeraldTextColor(palette: palette)
        let hasBoundSession = (shortSessionId(task.resumeSessionId) != nil)

        return HStack(spacing: 6) {
            if isRunning {
                if hasTmuxWindow {
                    CalmActionPill(
                        title: L10n.tr("Open in iTerm", "切入 iTerm", lang: lang),
                        icon: "terminal.fill",
                        tone: .primaryTint(emerald),
                        palette: palette
                    ) {
                        focusAgent(for: task)
                    }
                    .help(L10n.tr("Jump into this task's live tmux window in iTerm2 / Terminal", "切入 iTerm2 / Terminal 中的 tmux 子窗口查看实时交互", lang: lang))
                } else if isAntigravityMcp {
                    CalmActionPill(
                        title: L10n.tr("Focus", "聚焦", lang: lang),
                        icon: "arrow.up.forward.app",
                        tone: .primaryTint(palette.indigo),
                        palette: palette
                    ) {
                        focusAgent(for: task)
                    }
                    .help(L10n.tr("Focus Antigravity Desktop", "聚焦到 Antigravity 桌面端", lang: lang))
                } else if hasBoundSession {
                    CalmActionPill(
                        title: L10n.tr("Resume Session", "续接原对话", lang: lang),
                        icon: "arrow.uturn.right",
                        tone: .primaryTint(palette.indigo),
                        palette: palette
                    ) {
                        dispatchTaskFromWindow(task, freshSession: false)
                    }
                    .help(L10n.tr("Silently resume the remembered session without re-sending the initial prompt", "静默续接已记忆的会话，不重复发送旧任务指令", lang: lang))

                    CalmActionPill(
                        title: L10n.tr("New Session", "新开对话", lang: lang),
                        icon: "sparkles",
                        tone: .neutral(hoverTint: palette.indigo),
                        palette: palette
                    ) {
                        dispatchTaskFromWindow(task, freshSession: true)
                    }
                    .help(L10n.tr("Clear remembered session ID and dispatch in a fresh session", "清空已记忆会话 ID 并以全新对话重新派发", lang: lang))
                }
                CalmActionPill(
                    title: L10n.tr("Pause", "暂停", lang: lang),
                    icon: "pause.fill",
                    tone: .neutral(hoverTint: palette.amber),
                    palette: palette
                ) {
                    Task { await store.pauseTask(id: task.id) }
                }
                CalmActionPill(
                    title: L10n.tr("Steer", "引导", lang: lang),
                    icon: "text.bubble",
                    tone: (!hasTmuxWindow && !isAntigravityMcp && !hasBoundSession)
                        ? .primaryTint(palette.indigo)
                        : .neutral(hoverTint: palette.indigo),
                    palette: palette
                ) {
                    isSteerFocused = true
                }
                CalmActionPill(
                    title: L10n.tr("Stop", "停止", lang: lang),
                    icon: "stop.fill",
                    tone: .neutral(hoverTint: palette.crimson),
                    palette: palette
                ) {
                    Task { await store.cancelTask(id: task.id) }
                }
                priorityToggleButton(for: task)
                Spacer(minLength: 0)
                deleteIconButton(for: task)
            } else if isPaused {
                if hasTmuxWindow {
                    CalmActionPill(
                        title: L10n.tr("Open in iTerm", "切入 iTerm", lang: lang),
                        icon: "terminal.fill",
                        tone: .primaryTint(emerald),
                        palette: palette
                    ) {
                        focusAgent(for: task)
                    }
                    CalmActionPill(
                        title: L10n.tr("Resume", "恢复", lang: lang),
                        icon: "play.fill",
                        tone: .neutral(hoverTint: palette.indigo),
                        palette: palette
                    ) {
                        Task { await store.resumeTask(id: task.id) }
                    }
                } else if hasBoundSession {
                    CalmActionPill(
                        title: L10n.tr("Resume Session", "续接原对话", lang: lang),
                        icon: "arrow.uturn.right",
                        tone: .primaryTint(palette.indigo),
                        palette: palette
                    ) {
                        dispatchTaskFromWindow(task, freshSession: false)
                    }
                    .help(L10n.tr("Silently resume the remembered session without re-sending the initial prompt", "静默续接已记忆的会话，不重复发送旧任务指令", lang: lang))

                    CalmActionPill(
                        title: L10n.tr("New Session", "新开对话", lang: lang),
                        icon: "sparkles",
                        tone: .neutral(hoverTint: palette.indigo),
                        palette: palette
                    ) {
                        dispatchTaskFromWindow(task, freshSession: true)
                    }
                    .help(L10n.tr("Clear remembered session ID and dispatch in a fresh session", "清空已记忆会话 ID 并以全新对话重新派发", lang: lang))
                } else {
                    if isAntigravityMcp {
                        CalmActionPill(
                            title: L10n.tr("Focus", "聚焦", lang: lang),
                            icon: "arrow.up.forward.app",
                            tone: .neutral(hoverTint: palette.indigo),
                            palette: palette
                        ) {
                            focusAgent(for: task)
                        }
                    }
                    CalmActionPill(
                        title: L10n.tr("Resume", "恢复", lang: lang),
                        icon: "play.fill",
                        tone: .primaryTint(palette.indigo),
                        palette: palette
                    ) {
                        Task { await store.resumeTask(id: task.id) }
                    }
                }
                CalmActionPill(
                    title: L10n.tr("Steer", "引导", lang: lang),
                    icon: "text.bubble",
                    tone: .neutral(hoverTint: palette.indigo),
                    palette: palette
                ) {
                    isSteerFocused = true
                }
                CalmActionPill(
                    title: L10n.tr("Stop", "停止", lang: lang),
                    icon: "stop.fill",
                    tone: .neutral(hoverTint: palette.crimson),
                    palette: palette
                ) {
                    Task { await store.cancelTask(id: task.id) }
                }
                priorityToggleButton(for: task)
                Spacer(minLength: 0)
                deleteIconButton(for: task)
            } else if isCompleted {
                if hasTmuxWindow {
                    CalmActionPill(
                        title: L10n.tr("Open in iTerm", "切入 iTerm", lang: lang),
                        icon: "terminal.fill",
                        tone: .primaryTint(emerald),
                        palette: palette
                    ) {
                        focusAgent(for: task)
                    }
                    .help(L10n.tr("Open tmux window to inspect final output", "切入 tmux 子窗口查看最终输出", lang: lang))
                } else if hasBoundSession {
                    CalmActionPill(
                        title: L10n.tr("Resume Session", "续接原对话", lang: lang),
                        icon: "arrow.uturn.right",
                        tone: .primaryTint(palette.indigo),
                        palette: palette
                    ) {
                        dispatchTaskFromWindow(task, freshSession: false)
                    }
                    .help(L10n.tr("Silently resume the remembered session without re-sending the initial prompt", "恢复并静默续接已记忆会话，不重复发送旧任务指令", lang: lang))

                    CalmActionPill(
                        title: L10n.tr("New Session", "新开对话", lang: lang),
                        icon: "sparkles",
                        tone: .neutral(hoverTint: palette.indigo),
                        palette: palette
                    ) {
                        dispatchTaskFromWindow(task, freshSession: true)
                    }
                    .help(L10n.tr("Clear remembered session ID and dispatch in a fresh session", "清空已记忆会话 ID 并以全新对话重新派发", lang: lang))
                } else if isAntigravityMcp {
                    CalmActionPill(
                        title: L10n.tr("Focus", "聚焦", lang: lang),
                        icon: "arrow.up.forward.app",
                        tone: .neutral(hoverTint: palette.indigo),
                        palette: palette
                    ) {
                        focusAgent(for: task)
                    }
                }
                CalmActionPill(
                    title: L10n.tr("Untie Knot", "解开活结", lang: lang),
                    icon: "arrow.uturn.backward",
                    tone: .neutral(hoverTint: palette.indigo),
                    palette: palette
                ) {
                    uiState.triggerTieCinch(taskId: task.id)
                    Task { await store.toggleTaskCompleted(task) }
                }
                Spacer(minLength: 0)
                deleteIconButton(for: task)
            } else {
                if hasTmuxWindow {
                    CalmActionPill(
                        title: L10n.tr("Open in iTerm", "切入 iTerm", lang: lang),
                        icon: "terminal.fill",
                        tone: .primaryTint(emerald),
                        palette: palette
                    ) {
                        focusAgent(for: task)
                    }
                    .help(L10n.tr("Focus the attached tmux window without re-dispatching", "切入已挂载的 tmux 子窗口（避免重复派发）", lang: lang))

                    if hasBoundSession {
                        CalmActionPill(
                            title: L10n.tr("New Session", "新开对话", lang: lang),
                            icon: "sparkles",
                            tone: .neutral(hoverTint: palette.indigo),
                            palette: palette
                        ) {
                            dispatchTaskFromWindow(task, freshSession: true)
                        }
                        .help(L10n.tr("Clear remembered session ID and dispatch in a fresh session", "清空已记忆会话 ID 并以全新对话重新派发", lang: lang))
                    }
                } else if hasBoundSession {
                    CalmActionPill(
                        title: L10n.tr("Resume Session", "续接原对话", lang: lang),
                        icon: "arrow.uturn.right",
                        tone: .primaryTint(palette.indigo),
                        palette: palette
                    ) {
                        dispatchTaskFromWindow(task, freshSession: false)
                    }
                    .help(L10n.tr("Silently resume the remembered session without re-sending the initial prompt", "静默续接已记忆的会话，不重复发送旧任务指令", lang: lang))

                    CalmActionPill(
                        title: L10n.tr("New Session", "新开对话", lang: lang),
                        icon: "sparkles",
                        tone: .neutral(hoverTint: palette.indigo),
                        palette: palette
                    ) {
                        dispatchTaskFromWindow(task, freshSession: true)
                    }
                    .help(L10n.tr("Clear remembered session ID and dispatch in a fresh session", "清空已记忆会话 ID 并以全新对话重新派发", lang: lang))
                } else {
                    CalmActionPill(
                        title: L10n.tr("Dispatch", "派发", lang: lang),
                        icon: "play.fill",
                        tone: .primaryTint(palette.indigo),
                        palette: palette
                    ) {
                        dispatchTaskFromWindow(task, freshSession: false)
                    }
                    if isAntigravityMcp {
                        CalmActionPill(
                            title: L10n.tr("Focus", "聚焦", lang: lang),
                            icon: "arrow.up.forward.app",
                            tone: .neutral(hoverTint: palette.indigo),
                            palette: palette
                        ) {
                            focusAgent(for: task)
                        }
                    }
                }
                priorityToggleButton(for: task)
                Spacer(minLength: 0)
                deleteIconButton(for: task)
            }
        }
    }

    private func priorityToggleButton(for task: KnottyTask) -> some View {
        CalmActionPill(
            title: task.priority == .high
                ? L10n.tr("Unmark Red", "取消红绳", lang: lang)
                : L10n.tr("Red Thread", "红绳", lang: lang),
            icon: "flame",
            tone: task.priority == .high
                ? .activeToggle(palette.coralRed)
                : .neutral(hoverTint: palette.coralRed),
            palette: palette
        ) {
            let next: TaskPriority = (task.priority == .high) ? .normal : .high
            uiState.triggerTieCinch(taskId: task.id)
            Task {
                await store.updateTask(id: task.id, UpdateTaskInput(priority: next))
            }
        }
    }

    private func deleteIconButton(for task: KnottyTask) -> some View {
        CalmIconButton(
            icon: "trash",
            hoverTint: palette.crimson,
            palette: palette
        ) {
            let id = task.id
            windowState.onClose?()
            Task { await store.deleteTask(id: id) }
        }
        .help(L10n.tr("Delete task and close window", "删除任务并关闭窗口", lang: lang))
    }

    // MARK: - Flexible Full-Height Live Console (SwiftTerm + tmux / Structured Logs + Steer Bar)

    private func flexibleLiveConsole(
        task: KnottyTask,
        meta: TaskVisualMeta,
        latestRun: AgentRun?,
        hasTmuxWindow: Bool,
        logs: [AgentLogEntry],
        hasDescription: Bool
    ) -> some View {
        let resolvedSession: String = {
            if let s = latestRun?.tmuxSession, !s.isEmpty { return s }
            return store.tmuxSessionName
        }()
        let canEmbedNativeTerminal = hasTmuxWindow
            && store.tmuxAvailable
            && !uiState.isSnapshotMode
            && windowState.isWindowVisible
        let activeMode = uiState.consoleDisplayMode(for: task.id, supportsTerminal: canEmbedNativeTerminal)
        let supportsTerminalHeader = hasTmuxWindow && store.tmuxAvailable
        let showNativeTerminal = canEmbedNativeTerminal && activeMode == .terminal

        return VStack(alignment: .leading, spacing: 0) {
            // Single-line dark console header
            HStack(spacing: 5.5) {
                if supportsTerminalHeader {
                    consoleModeSegmentedControl(for: task, activeMode: activeMode)
                        .layoutPriority(1.3)
                }

                Text("cwd: \(task.workingDir ?? "(default)")")
                    .font(.system(size: 10, design: .monospaced))
                    .foregroundStyle(Color(hex: "#9AA7C2"))
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .layoutPriority(0.2)

                Spacer(minLength: 4)

                if showNativeTerminal && !isTerminalConnected {
                    Button {
                        isTerminalConnected = true
                        terminalReconnectNonce += 1
                    } label: {
                        HStack(spacing: 2.5) {
                            Image(systemName: "arrow.clockwise")
                                .font(.system(size: 8.5, weight: .semibold))
                            Text(L10n.tr("Reconnect", "重连", lang: lang))
                                .font(.system(size: 9.2, weight: .semibold))
                        }
                        .foregroundStyle(Color(hex: "#F4BC68"))
                        .padding(.horizontal, 6.5)
                        .padding(.vertical, 2.5)
                        .background(
                            Capsule(style: .continuous)
                                .fill(Color(hex: "#D98A2B").opacity(0.24))
                        )
                    }
                    .buttonStyle(.plain)
                    .fixedSize()
                    .help(L10n.tr("Re-attach embedded tmux terminal", "重新挂载 tmux 原生终端视图", lang: lang))
                }

                if hasTmuxWindow {
                    Button {
                        sendFullTaskPromptToTmux(for: task)
                    } label: {
                        HStack(spacing: 2.5) {
                            Image(systemName: "paperplane")
                                .font(.system(size: 8.5, weight: .semibold))
                            Text(L10n.tr("Send Task", "发送任务", lang: lang))
                                .font(.system(size: 9.2, weight: .semibold))
                        }
                        .foregroundStyle(Color(hex: "#F5C97B"))
                        .padding(.horizontal, 6.5)
                        .padding(.vertical, 2.5)
                        .background(
                            Capsule(style: .continuous)
                                .fill(Color(hex: "#D98A2B").opacity(0.22))
                        )
                    }
                    .buttonStyle(.plain)
                    .fixedSize()
                    .help(
                        task.resumeSessionId != nil && !hasDescription
                            ? L10n.tr("Send task title as a follow-up prompt to this resumed session", "向当前续接的对话发送任务标题作为后续指令", lang: lang)
                            : L10n.tr("Send full task title & prompt to the active tmux session", "向当前 tmux 对话发送完整任务标题与描述", lang: lang)
                    )
                }

                if hasTmuxWindow {
                    Button {
                        focusAgent(for: task)
                    } label: {
                        HStack(spacing: 2.5) {
                            Image(systemName: "terminal.fill")
                                .font(.system(size: 8.5))
                            Text(L10n.tr("Open in iTerm", "切入 iTerm", lang: lang))
                                .font(.system(size: 9.2, weight: .semibold))
                        }
                        .foregroundStyle(Color(hex: "#6EF0A9"))
                        .padding(.horizontal, 6.5)
                        .padding(.vertical, 2.5)
                        .background(
                            Capsule(style: .continuous)
                                .fill(Color(hex: "#22A45D").opacity(0.24))
                        )
                    }
                    .buttonStyle(.plain)
                    .fixedSize()
                    .help(L10n.tr("Open this task's tmux window in iTerm2 / Terminal", "在 iTerm2 / Terminal 中切入该任务的 tmux 子窗口", lang: lang))
                }

                Text(compactAgentDisplayLabel(meta.agentLabel) ?? "Agent")
                    .font(.system(size: 9.2, weight: .semibold))
                    .foregroundStyle(Color(hex: "#DCE4F7"))
                    .lineLimit(1)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2.5)
                    .background(
                        Capsule(style: .continuous)
                            .fill(Color(hex: "#4F6BF0").opacity(0.28))
                    )
                    .fixedSize()
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(palette.consoleHeaderBg)
            .contentShape(Rectangle())
            .zIndex(2)

            // Flexible Full-Height Terminal (always active by default — zero click-to-activate gate!) or Log Stream
            if showNativeTerminal, let windowId = latestRun?.tmuxWindowId {
                EmbeddedTmuxTerminalView(
                    tmuxSession: resolvedSession,
                    tmuxWindowId: windowId,
                    isWide: true,
                    reconnectNonce: terminalReconnectNonce,
                    language: lang,
                    autoFocusOnAttach: uiState.steerFocusTaskId != task.id,
                    onConnectionStateChanged: { connected in
                        isTerminalConnected = connected
                    }
                )
                .id("\(task.id)-\(resolvedSession)-\(windowId)")
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .clipped()
                .padding(.horizontal, 5)
                .padding(.vertical, 4)
                .background(palette.consoleBg)
                .clipped()
                .zIndex(1)
            } else {
                if uiState.isSnapshotMode && hasTmuxWindow {
                    snapshotTerminalStatusBar(windowName: latestRun?.tmuxWindowName ?? "tmux")
                }
                structuredLogStreamView(logs: logs, task: task)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }

            Divider()
                .overlay(Color.white.opacity(0.08))

            // Interactive Bottom Steer Input Bar
            HStack(spacing: 7) {
                ZStack(alignment: .leading) {
                    if steerDraft.isEmpty {
                        Text(
                            L10n.tr(
                                "Send live steering instruction to agent...",
                                "向 Agent 发送实时引导指令 (Steer)...",
                                lang: lang
                            )
                        )
                        .font(.system(size: 11.2))
                        .foregroundStyle(Color(hex: "#8E9DBB").opacity(0.75))
                        .allowsHitTesting(false)
                    }
                    TextField("", text: $steerDraft)
                        .textFieldStyle(.plain)
                        .font(.system(size: 11.2))
                        .foregroundStyle(Color.white)
                        .focused($isSteerFocused)
                        .onSubmit {
                            submitSteer(for: task)
                        }
                }
                .padding(.horizontal, 9.5)
                .padding(.vertical, 6)
                .background(
                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                        .fill(Color.white.opacity(0.08))
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                        .strokeBorder(Color.white.opacity(0.11), lineWidth: 0.65)
                )

                Button {
                    submitSteer(for: task)
                } label: {
                    HStack(spacing: 3.5) {
                        Image(systemName: "paperplane.fill")
                            .font(.system(size: 9.2))
                        Text(L10n.tr("Send", "发送", lang: lang))
                            .font(.system(size: 10.8, weight: .semibold))
                    }
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, 10.5)
                    .padding(.vertical, 6)
                    .background(
                        RoundedRectangle(cornerRadius: 7, style: .continuous)
                            .fill(
                                steerDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                                    ? Color.white.opacity(0.14)
                                    : palette.indigo
                            )
                    )
                }
                .buttonStyle(.plain)
                .disabled(steerDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .fixedSize()
            }
            .padding(.horizontal, 9)
            .padding(.vertical, 7.5)
            .background(Color(hex: "#101520"))
            .contentShape(Rectangle())
            .zIndex(2)
        }
        .background(palette.consoleBg)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(palette.consoleBorder, lineWidth: 1)
        )
        .shadow(
            color: Color.black.opacity(palette.isDark ? 0.22 : 0.08),
            radius: 7,
            y: 2
        )
    }

    private func snapshotTerminalStatusBar(windowName: String) -> some View {
        HStack(spacing: 6) {
            Circle()
                .fill(Color(hex: "#64D2E6"))
                .frame(width: 5.5, height: 5.5)
            Text(
                L10n.tr(
                    "Attached live terminal · tmux (\(windowName)) · Esc sends directly to Agent",
                    "独立终端已挂载 · tmux (\(windowName)) · Esc 直达 Agent",
                    lang: lang
                )
            )
            .font(.system(size: 9.5, weight: .semibold))
            .foregroundStyle(Color(hex: "#8FE8F7"))
            Spacer(minLength: 4)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 4)
        .background(Color(hex: "#4F6BF0").opacity(0.14))
        .overlay(
            Rectangle()
                .fill(Color(hex: "#64D2E6").opacity(0.24))
                .frame(height: 0.5),
            alignment: .bottom
        )
    }

    private func consoleModeSegmentedControl(for task: KnottyTask, activeMode: ConsoleDisplayMode) -> some View {
        let currentMode = uiState.isSnapshotMode
            ? (uiState.consoleModeByTaskId[task.id] ?? .terminal)
            : activeMode
        return HStack(spacing: 1) {
            consoleModeButton(for: task, label: L10n.tr("Terminal", "终端", lang: lang), mode: .terminal, isSelected: currentMode == .terminal)
            consoleModeButton(for: task, label: L10n.tr("Logs", "日志", lang: lang), mode: .logs, isSelected: currentMode == .logs)
        }
        .padding(1.5)
        .background(
            Capsule(style: .continuous)
                .fill(Color.white.opacity(0.08))
        )
        .fixedSize()
    }

    private func consoleModeButton(
        for task: KnottyTask,
        label: String,
        mode: ConsoleDisplayMode,
        isSelected: Bool
    ) -> some View {
        Button {
            uiState.setConsoleDisplayMode(mode, for: task.id)
            if mode == .logs {
                Task {
                    await store.hydrateTaskLogs(taskId: task.id)
                }
            }
        } label: {
            Text(label)
                .font(.system(size: 9.2, weight: isSelected ? .semibold : .medium))
                .foregroundStyle(isSelected ? Color.white : Color(hex: "#8E9DBB"))
                .padding(.horizontal, 7)
                .padding(.vertical, 2)
                .background(
                    Capsule(style: .continuous)
                        .fill(isSelected ? palette.indigo.opacity(0.85) : Color.clear)
                )
        }
        .buttonStyle(.plain)
    }

    private func structuredLogStreamView(logs: [AgentLogEntry], task: KnottyTask) -> some View {
        ScrollViewReader { proxy in
            ScrollView(.vertical, showsIndicators: !uiState.isSnapshotMode) {
                LazyVStack(alignment: .leading, spacing: 5.5) {
                    if logs.isEmpty {
                        VStack(alignment: .leading, spacing: 5) {
                            Text(
                                shortSessionId(task.resumeSessionId) != nil && task.status != .inProgress
                                    ? L10n.tr(
                                        "Remembered session ready · Click \"Resume Session\" above to continue silently, or \"New Session\" to start fresh.",
                                        "已记忆历史会话 · 点击上方「续接原对话」静默恢复，或「新开对话」重新开始",
                                        lang: lang
                                    )
                                    : (task.status == .pending
                                        ? L10n.tr(
                                            "Ready to run · Click \"Dispatch\" above to launch in a dedicated terminal.",
                                            "任务已准备就绪 · 点击上方「派发」立即在专属终端中启动执行",
                                            lang: lang
                                        )
                                        : L10n.tr("Waiting for live agent logs...", "等待 Agent 实时日志输出...", lang: lang))
                            )
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(Color(hex: "#8A98B5"))
                        }
                        .padding(.vertical, 6)
                    } else {
                        ForEach(logs) { entry in
                            HStack(alignment: .top, spacing: 6) {
                                Text(streamPrefix(entry.stream))
                                    .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                                    .foregroundStyle(streamColor(entry.stream).opacity(0.85))
                                    .fixedSize()

                                Text(entry.text)
                                    .font(.system(size: 11, design: .monospaced))
                                    .foregroundStyle(streamColor(entry.stream))
                                    .textSelection(.enabled)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                            .id(entry.id)
                        }
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .onChange(of: logs.count) { _, _ in
                if let last = logs.last {
                    proxy.scrollTo(last.id, anchor: .bottom)
                }
            }
        }
    }

    private func memoReadyCard(task: KnottyTask) -> some View {
        VStack(spacing: 10) {
            Image(systemName: "terminal")
                .font(.system(size: 24, weight: .medium))
                .foregroundStyle(palette.textMuted)
            Text(L10n.tr("Task Window Ready", "独立任务窗口已就绪", lang: lang))
                .font(.system(size: 13.5, weight: .semibold))
                .foregroundStyle(palette.textPrimary)
            Text(
                L10n.tr(
                    "Click \"Dispatch\" above to assign an agent and embed a live tmux terminal right inside this window.",
                    "点击上方「派发」即可自动分配 Agent 并在当前独立窗口内嵌实时 tmux 终端。",
                    lang: lang
                )
            )
            .font(.system(size: 11.5))
            .foregroundStyle(palette.textSecondary)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 36)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(palette.subcardBackground)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(palette.divider, lineWidth: 0.7)
        )
    }

    private var missingTaskPlaceholder: some View {
        VStack(spacing: 8) {
            Image(systemName: "checkmark.circle")
                .font(.system(size: 22))
                .foregroundStyle(palette.textMuted)
            Text(L10n.tr("This task has been removed", "该任务已移除", lang: lang))
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(palette.textSecondary)
        }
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
                .lineLimit(2)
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
        .padding(.horizontal, 16)
        .padding(.bottom, 8)
        .transition(.opacity.combined(with: .move(edge: .top)))
    }

    // MARK: - Actions & Helpers

    private func consumeSteerFocusIfNeeded() {
        guard uiState.steerFocusTaskId == taskId else { return }
        DispatchQueue.main.async {
            isSteerFocused = true
            if uiState.steerFocusTaskId == taskId {
                uiState.steerFocusTaskId = nil
            }
        }
    }

    private func focusAgent(for task: KnottyTask) {
        TaskPresentation.focusAgent(for: task, store: store, uiState: uiState) { msg, dur in
            windowState.showLocalToast(msg, duration: dur)
        }
    }

    private func dispatchTaskFromWindow(_ task: KnottyTask, freshSession: Bool = false) {
        let target = store.resolveDefaultAgentTarget(for: task)
        let willUseTmux = (target?.kind == "cli")
            && store.settings.executionMode == .tmux
            && (store.tmuxAvailable || store.connectionMode == .demo)
        let isResumingExisting = !freshSession && (shortSessionId(task.resumeSessionId) != nil)
        Task {
            let outcome = await store.dispatchTask(
                id: task.id,
                target: target,
                freshSession: freshSession ? true : nil
            )
            if outcome == .antigravityDesktopOffline {
                store.clearError()
                uiState.openAntigravityDesktopWithSlashCommand(
                    toast: L10n.localizedAntigravityOfflineToast(actionEn: "Dispatch", actionZh: "派发", lang: lang),
                    toastDuration: 4.5,
                    lang: lang
                )
                windowState.showLocalToast(
                    L10n.tr("Copied /knotty and opened Antigravity Desktop", "已复制 /knotty 并打开 Antigravity 桌面端", lang: lang),
                    duration: 3.5
                )
            } else if outcome == .dispatched {
                if willUseTmux {
                    uiState.setConsoleDisplayMode(.terminal, for: task.id)
                    if freshSession {
                        windowState.showLocalToast(
                            L10n.tr("Cleared previous session and dispatched fresh", "已清空旧会话并以全新对话派发", lang: lang),
                            duration: 2.6
                        )
                    } else if isResumingExisting {
                        windowState.showLocalToast(
                            L10n.tr("Silently resumed session · live terminal attached", "已静默续接原对话 · 已接入实时终端", lang: lang),
                            duration: 2.6
                        )
                    } else {
                        windowState.showLocalToast(
                            L10n.tr("Dispatched in tmux · live terminal attached", "已在 tmux 子窗口派发 · 已接入实时终端", lang: lang),
                            duration: 2.6
                        )
                    }
                } else {
                    windowState.showLocalToast(
                        freshSession
                            ? L10n.tr("Dispatched in a fresh session", "已以全新对话重新派发", lang: lang)
                            : (isResumingExisting
                                ? L10n.tr("Resumed previous session", "已续接原对话", lang: lang)
                                : L10n.tr("Task dispatched to agent", "已派发任务给 Agent", lang: lang)),
                        duration: 2.2
                    )
                }
            }
        }
    }

    private func submitSteer(for task: KnottyTask) {
        let trimmed = steerDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        steerDraft = ""
        Task {
            await store.steerTask(id: task.id, message: trimmed)
        }
    }

    private func sendFullTaskPromptToTmux(for task: KnottyTask) {
        let title = task.title.trimmingCharacters(in: .whitespacesAndNewlines)
        let desc = task.description.trimmingCharacters(in: .whitespacesAndNewlines)
        let isResumed = (task.resumeSessionId?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false)
        let basePrompt: String = {
            if desc.isEmpty { return title }
            return isResumed ? desc : "\(title)\n\n\(desc)"
        }()
        let fullPrompt = formatPromptWithWorkflow(basePrompt, workflow: task.agentOptions?.workflow)
        guard !fullPrompt.isEmpty else { return }
        Task {
            await store.steerTask(id: task.id, message: fullPrompt)
            windowState.showLocalToast(
                isResumed
                    ? L10n.tr("Sent task prompt to resumed session", "已向续接对话发送任务指令", lang: lang)
                    : L10n.tr("Sent full task prompt to tmux session", "已向 tmux 对话发送完整任务指令", lang: lang),
                duration: 2.2
            )
        }
    }

    private func streamPrefix(_ stream: AgentLogStream) -> String {
        switch stream {
        case .steer: return L10n.tr("↳ Steer:", "↳ 引导:", lang: lang)
        case .stderr: return "!"
        case .system: return "•"
        case .stdout: return "›"
        }
    }

    private func streamColor(_ stream: AgentLogStream) -> Color {
        switch stream {
        case .stdout: return Color(hex: "#E5EAF5")
        case .stderr: return Color(hex: "#FF7B7B")
        case .system: return Color(hex: "#8E9DBB")
        case .steer: return Color(hex: "#F5B952")
        }
    }
}
