import AppKit
import KnottyCore
import SwiftUI

struct KnotRenderSlot: Identifiable {
    let task: KnottyTask
    let y: CGFloat
    let state: KnotVisualState
    let isHighPriority: Bool
    let agentActivity: AgentActivityState
    var id: String { task.id }
}

/// High-craft Retina SwiftUI Canvas rendering Surface 1 — Knotty's standalone floating braided
/// linen cord, brushed silver pin, 6 tactile knot states, frayed tassel, Option+Scroll opacity HUD,
/// subtle quick-add button, and crisp hover micro-tooltip bubble.
struct KnotCordView: View {
    @ObservedObject var store: KnottyStore
    @ObservedObject var uiState: KnottyUIState
    let palette: KnottyPalette
    let tasks: [KnottyTask]
    let onPinDragBegan: () -> Void
    let onPinDragChanged: (CGPoint) -> Void
    let onPinDragEnded: () -> Void

    @LocalState private var isPinDraggingLocal = false
    @LocalState private var pinPressOriginScreen: CGPoint? = nil
    @LocalState private var isPinCursorPushed = false

    private var isLeftDock: Bool {
        store.settings.dockEdge == .left
    }

    private var cordX: CGFloat {
        KnottyMetrics.cordX(isLeftDock: isLeftDock)
    }

    private var hasActiveWeave: Bool {
        shouldAnimateCord(for: tasks)
    }

    private var knotSlots: [KnotRenderSlot] {
        let naturalHeight = computedCollapsedCordHeight(for: tasks)
        let maxCordHeight = max(
            320,
            uiState.availableScreenHeight - KnottyMetrics.outerPaddingTop - KnottyMetrics.outerPaddingBottom - 20
        )
        let spacingScale: CGFloat = {
            guard !uiState.isSnapshotMode, tasks.count > 1, naturalHeight > maxCordHeight else {
                return 1.0
            }
            let naturalSpan = max(1, naturalHeight - 76 - 100)
            let availableSpan = max(80, maxCordHeight - 76 - 100)
            return max(0.42, min(1.0, availableSpan / naturalSpan))
        }()

        var slots: [KnotRenderSlot] = []
        var cursorY: CGFloat = 76
        for task in tasks {
            let state = task.visualState
            slots.append(
                KnotRenderSlot(
                    task: task,
                    y: cursorY,
                    state: state,
                    isHighPriority: hasHighPriorityCordThread(for: task),
                    agentActivity: effectiveDisplayActivity(for: task)
                )
            )
            let baseStep: CGFloat = (state == .tightKnot) ? 33 : 48
            cursorY += baseStep * spacingScale
        }
        return slots
    }

    private var lastKnotY: CGFloat {
        knotSlots.last?.y ?? 136
    }

    private var tasselStartY: CGFloat {
        max(lastKnotY + 42, 184)
    }

    private var totalCordHeight: CGFloat {
        tasselStartY + 58
    }

    private var effectiveOpacity: Double {
        computeEffectiveCordOpacity(
            settings: store.settings,
            isHovering: uiState.isHoveringCord,
            isDragging: uiState.isDraggingPin
        )
    }

    private var hoveredSlot: KnotRenderSlot? {
        guard let id = uiState.hoveredTaskId else { return nil }
        return knotSlots.first(where: { $0.task.id == id })
    }

    private var bubbleOffsetX: CGFloat {
        // Right dock: cordX = 58, bubble right edge sits at 40 (18pt left of cordX) -> 40 - width
        // Left dock: cordX = 34 -> offset 54 places bubble left edge at 54 (20pt right of cordX)
        isLeftDock ? 54 : (40 - KnottyMetrics.collapsedBubbleWidth)
    }

    private var lang: AppLanguage {
        store.language
    }

    var body: some View {
        ZStack(alignment: .topLeading) {
            // 1. Visual Braided Cord + Knots + Tassel (purely visual so animations never disturb hit rects)
            Group {
                if hasActiveWeave && !uiState.isSnapshotMode {
                    TimelineView(.animation(minimumInterval: 1.0 / 24.0)) { timeline in
                        let t = timeline.date.timeIntervalSinceReferenceDate
                        let pulse = 0.5 + 0.5 * sin(t * 3.1)
                        cordCanvas(activePulse: pulse)
                    }
                } else {
                    cordCanvas(activePulse: 0.72)
                }
            }
            .frame(width: KnottyMetrics.cordColumnWidth, height: totalCordHeight)
            .rotationEffect(
                .degrees(uiState.swayAngle),
                anchor: UnitPoint(
                    x: cordX / KnottyMetrics.cordColumnWidth,
                    y: 20.0 / max(1, totalCordHeight)
                )
            )
            .animation(.spring(response: 0.32, dampingFraction: 0.44), value: uiState.swayAngle)
            .opacity(effectiveOpacity)
            .animation(.easeOut(duration: 0.18), value: effectiveOpacity)
            .allowsHitTesting(false)
            .background(
                GeometryReader { proxy in
                    Color.clear.preference(
                        key: CordFramePreferenceKey.self,
                        value: proxy.frame(in: .named(KnottyMetrics.stageCoordinateSpace))
                    )
                }
            )

            // 2. Rock-Steady Interactive Hit Layer (hittable even at 10% ghost cordOpacity)
            interactiveHitLayer
                .frame(width: KnottyMetrics.cordColumnWidth, height: totalCordHeight, alignment: .topLeading)

            // 3. Subtle Hover Quick-Add "+" Button beside the top silver pin
            if uiState.isHoveringCord && uiState.opacityHudPercent == nil && !uiState.isDraggingPin {
                cordQuickAddButton
                    .offset(
                        x: isLeftDock ? (cordX + 20) : (cordX - 44),
                        y: 8
                    )
                    .transition(.opacity.combined(with: .scale(scale: 0.90)))
                    .zIndex(32)
            }

            // 4. Option + Scroll Floating Opacity HUD Pill
            if let pct = uiState.opacityHudPercent {
                opacityHudPill(percent: pct)
                    .allowsHitTesting(false)
                    .offset(
                        x: isLeftDock ? (KnottyMetrics.cordColumnWidth - 6) : -124,
                        y: 12
                    )
                    .transition(.opacity.combined(with: .scale(scale: 0.94)))
                    .zIndex(40)
            }

            // 5. Crisp Frosted-Glass Hover Micro-Tooltip Bubble
            if let slot = hoveredSlot {
                hoverMicroTooltipBubble(for: slot)
                    .offset(
                        x: bubbleOffsetX,
                        y: max(42, min(slot.y - 46, max(42, totalCordHeight - 178)))
                    )
                    .transition(.opacity.combined(with: .scale(scale: 0.96)))
                    .zIndex(35)
            }
        }
        .frame(width: KnottyMetrics.cordColumnWidth, height: totalCordHeight, alignment: .topLeading)
    }

    // MARK: - Interactive Transparent Hit Layer

    /// Visually imperceptible alpha (> 1/255) that macOS WindowServer always treats as hittable,
    /// independent of `effectiveOpacity` (so even a 10% ghost cord stays 100% clickable).
    private static let windowServerHitAlpha: Double = 0.006

    private var interactiveHitLayer: some View {
        let shaftHeight = max(60, totalCordHeight - 42)
        return ZStack(alignment: .topLeading) {
            // Vertical cord shaft + tassel hit strip (click toggles the Independent Workspace Panel)
            Button {
                uiState.triggerSway(isLeftDock ? 2.6 : -2.6)
                uiState.toggleWorkspacePanel()
            } label: {
                RoundedRectangle(cornerRadius: 19, style: .continuous)
                    .fill(Color.white.opacity(Self.windowServerHitAlpha))
                    .frame(width: 38, height: shaftHeight)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .onHover { hovering in
                uiState.setCordHovering(hovering)
            }
            .help(
                uiState.isWorkspacePanelVisible
                    ? L10n.tr("Click cord to hide Task Hub", "点击绳身隐藏任务总览", lang: lang)
                    : L10n.tr("Click cord to open Task Hub", "点击绳身打开任务总览", lang: lang)
            )
            .offset(x: cordX - 19, y: 42)

            // Top Metallic Silver Pin Handle: Tap (< 4pt) toggles compact Task Hub; Drag (>= 4pt) snaps edge
            Circle()
                .fill(Color.white.opacity(Self.windowServerHitAlpha))
                .frame(width: 40, height: 40)
                .contentShape(Circle())
                .onHover { hovering in
                    uiState.setCordHovering(hovering)
                    if hovering {
                        if !isPinCursorPushed {
                            NSCursor.openHand.push()
                            isPinCursorPushed = true
                        }
                    } else if isPinCursorPushed {
                        NSCursor.pop()
                        isPinCursorPushed = false
                    }
                }
                .onDisappear {
                    if isPinCursorPushed {
                        NSCursor.pop()
                        isPinCursorPushed = false
                    }
                }
                .gesture(
                    DragGesture(minimumDistance: 0)
                        .onChanged { _ in
                            let screenMouse = NSEvent.mouseLocation
                            if pinPressOriginScreen == nil {
                                pinPressOriginScreen = screenMouse
                            }
                            if !isPinDraggingLocal {
                                let origin = pinPressOriginScreen ?? screenMouse
                                let dist = hypot(screenMouse.x - origin.x, screenMouse.y - origin.y)
                                if dist >= 4.0 {
                                    isPinDraggingLocal = true
                                    uiState.isDraggingPin = true
                                    uiState.hoveredTaskId = nil
                                    onPinDragBegan()
                                    onPinDragChanged(screenMouse)
                                }
                            } else {
                                onPinDragChanged(screenMouse)
                            }
                        }
                        .onEnded { _ in
                            let wasDragging = isPinDraggingLocal
                            pinPressOriginScreen = nil
                            isPinDraggingLocal = false
                            if wasDragging {
                                uiState.isDraggingPin = false
                                onPinDragEnded()
                            } else {
                                uiState.triggerSway(isLeftDock ? 2.4 : -2.4)
                                uiState.toggleWorkspacePanel()
                            }
                        }
                )
                .help(
                    L10n.tr(
                        "Click to toggle Task Hub · Drag pin to snap screen edge · Option + Scroll to adjust cord opacity",
                        "点击打开/隐藏任务总览 · 拖动图钉贴边停靠 · 按住 Option + 滚轮调节绳结透明度",
                        lang: lang
                    )
                )
                .offset(x: cordX - 20, y: 2)

            // Individual Interactive Knot Nodes:
            // Hover -> floats micro-tooltip bubble; Click -> directly opens THAT task's independent window!
            ForEach(knotSlots) { slot in
                let isCinching = (uiState.recentlyTiedTaskId == slot.task.id)
                Button {
                    uiState.triggerSway(isLeftDock ? 2.8 : -2.8)
                    uiState.clearCordHoverImmediately()
                    uiState.openTaskWindow(taskId: slot.task.id)
                } label: {
                    Circle()
                        .fill(Color.white.opacity(Self.windowServerHitAlpha))
                        .frame(width: 36, height: 36)
                        .scaleEffect(isCinching ? 0.86 : 1.0)
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .onHover { hovering in
                    if hovering {
                        uiState.setCordHovering(true, taskId: slot.task.id)
                    } else {
                        uiState.setCordHovering(false)
                    }
                }
                .help(
                    L10n.tr(
                        "\(slot.task.title) — Click to open task window · Hover to tie or dispatch",
                        "\(slot.task.title) — 点击打开独立任务窗口 · 悬停可一键打结/派发",
                        lang: lang
                    )
                )
                .offset(x: cordX - 18, y: slot.y - 18)
            }
        }
    }

    // MARK: - Subtle Cord Quick-Add Button

    private var cordQuickAddButton: some View {
        Button {
            uiState.clearCordHoverImmediately()
            uiState.openCreateTaskPanel(initialTarget: nil)
        } label: {
            Image(systemName: "plus")
                .font(.system(size: 10.5, weight: .bold))
                .foregroundStyle(palette.textPrimary)
                .frame(width: 24, height: 24)
                .background(
                    Circle()
                        .fill(palette.isDark ? Color(hex: "#232A3A").opacity(0.92) : Color.white.opacity(0.92))
                        .shadow(color: Color.black.opacity(palette.isDark ? 0.34 : 0.16), radius: 6, y: 2)
                )
                .overlay(
                    Circle()
                        .strokeBorder(palette.cardBorder, lineWidth: 0.8)
                )
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .onHover { hovering in
            uiState.setCordHovering(hovering)
        }
        .background(
            GeometryReader { proxy in
                Color.clear.preference(
                    key: CordQuickAddFramePreferenceKey.self,
                    value: proxy.frame(in: .named(KnottyMetrics.stageCoordinateSpace))
                )
            }
        )
        .help(L10n.tr("New Task (⌘⇧K)", "新建任务 (⌘⇧K)", lang: lang))
    }

    // MARK: - Opacity HUD Pill

    private func opacityHudPill(percent: Int) -> some View {
        HStack(spacing: 5) {
            Image(systemName: "drop.halffull")
                .font(.system(size: 10, weight: .semibold))
            Text(L10n.tr("Cord \(percent)%", "绳结 \(percent)%", lang: lang))
                .font(.system(size: 11, weight: .semibold))
                .monospacedDigit()
        }
        .foregroundStyle(Color.white)
        .padding(.horizontal, 10)
        .padding(.vertical, 5)
        .background(
            Capsule(style: .continuous)
                .fill(Color(hex: "#181E2B").opacity(0.88))
                .shadow(color: Color.black.opacity(0.22), radius: 8, y: 3)
        )
        .overlay(
            Capsule(style: .continuous)
                .strokeBorder(Color.white.opacity(0.18), lineWidth: 0.75)
        )
        .fixedSize()
    }

    // MARK: - Hover Micro-Tooltip Bubble

    private func hoverMicroTooltipBubble(for slot: KnotRenderSlot) -> some View {
        let task = slot.task
        let meta = store.visualMeta(for: task)
        let dirName = formatDirBasename(task.workingDir)
        let isCompleted = (task.status == .completed)
        let activity = effectiveDisplayActivity(for: task)
        let activityColor = TaskPresentation.activityForegroundColor(for: activity, palette: palette)
        let accent = (task.visualState == .activeWeave) ? activityColor : Color(hex: meta.accentHex)
        let optsSummary = formatInlineAgentOptionsSummary(
            task.agentOptions,
            spec: store.capabilitySpec(for: task.agentTarget),
            language: lang
        )
        let activityDetail: String? = {
            guard !isCompleted,
                  let trimmed = task.agentActivityDetail?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !trimmed.isEmpty
            else {
                return nil
            }
            return trimmed
        }()
        let substantiveNote: String? = {
            let note = substantiveProgressNote(task.progressNote, status: task.status)
            if note == activityDetail { return nil }
            return note
        }()
        let hasTmux = (store.latestRun(for: task.id)?.tmuxWindowId != nil)
        let shortAgent = compactAgentDisplayLabel(meta.agentLabel)
        let shortSid = shortSessionId(task.resumeSessionId)
        let statusText: String = {
            switch task.visualState {
            case .tightKnot:
                return L10n.tr("Tied", "已打结", lang: lang)
            case .activeWeave:
                return shortAgent ?? agentActivityLabel(activity, language: lang)
            case .pausedLoop:
                let base = L10n.tr("Paused", "已暂停", lang: lang)
                return shortAgent.map { "\(base) · \($0)" } ?? base
            case .failedKnot:
                let base = L10n.tr("Failed", "失败", lang: lang)
                return shortAgent.map { "\(base) · \($0)" } ?? base
            case .accentTie:
                let base = L10n.tr("Red Thread", "红绳高优", lang: lang)
                return shortAgent.map { "\(base) · \($0)" } ?? base
            case .openLoop:
                let base = L10n.tr("Pending", "待办", lang: lang)
                return shortAgent.map { "\(base) · \($0)" } ?? base
            }
        }()

        return VStack(alignment: .leading, spacing: 7) {
            // Row 1: Inner-activity status pill (for active tasks) or status dot + priority pill + dir pill
            HStack(spacing: 4.5) {
                if task.visualState == .activeWeave {
                    Text(agentActivityPillLabel(activity, language: lang))
                        .font(.system(size: 9.8, weight: .semibold))
                        .foregroundStyle(activityColor)
                        .lineLimit(1)
                        .padding(.horizontal, 5.5)
                        .padding(.vertical, 2)
                        .background(
                            Capsule(style: .continuous)
                                .fill(activityColor.opacity(palette.isDark ? 0.22 : 0.13))
                        )
                        .overlay(
                            Capsule(style: .continuous)
                                .strokeBorder(activityColor.opacity(palette.isDark ? 0.42 : 0.30), lineWidth: 0.65)
                        )
                        .fixedSize()
                        .layoutPriority(3)

                    if let shortAgent {
                        Text(shortAgent)
                            .font(.system(size: 10, weight: .medium))
                            .foregroundStyle(palette.textSecondary)
                            .lineLimit(1)
                            .truncationMode(.tail)
                            .fixedSize(horizontal: true, vertical: false)
                            .layoutPriority(2.6)
                    }
                } else {
                    Circle()
                        .fill(accent)
                        .frame(width: 6.5, height: 6.5)
                    Text(statusText)
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundStyle(accent)
                        .lineLimit(1)
                        .layoutPriority(2)
                }

                if shouldShowInlineRedThreadBadge(for: task) {
                    TaskPresentation.highPriorityMicroTag(palette: palette, lang: lang)
                        .layoutPriority(2)
                }

                Spacer(minLength: 2)

                if !dirName.isEmpty {
                    HStack(spacing: 2.5) {
                        Image(systemName: "folder.fill")
                            .font(.system(size: 8.2))
                        Text(TaskPresentation.compactDirLabel(workingDir: task.workingDir, maxLength: 12, lang: lang))
                            .font(.system(size: 9.8, weight: .medium))
                            .lineLimit(1)
                    }
                    .foregroundStyle(palette.textSecondary)
                    .padding(.horizontal, 5.5)
                    .padding(.vertical, 2)
                    .background(
                        Capsule(style: .continuous)
                            .fill(palette.chipBackground)
                    )
                    .fixedSize(horizontal: true, vertical: false)
                    .layoutPriority(2.5)
                }
            }

            // Row 2: Crisp Task Title
            Text(task.title)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(isCompleted ? palette.textMuted : palette.textPrimary)
                .strikethrough(isCompleted, color: palette.textMuted)
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)

            // Row 2.5: Live Inner-Agent Activity Summary Preview (exact question / conclusion / current step)
            if let detail = activityDetail {
                let detailIcon: String = {
                    switch activity {
                    case .needsInput: return "questionmark.circle.fill"
                    case .turnCompleted: return "checkmark.circle.fill"
                    case .working: return "sparkle"
                    case .idle: return "info.circle"
                    }
                }()
                let detailBgOpacity: Double = {
                    switch activity {
                    case .needsInput: return palette.isDark ? 0.19 : 0.11
                    case .turnCompleted: return palette.isDark ? 0.16 : 0.09
                    case .working: return palette.isDark ? 0.14 : 0.075
                    case .idle: return palette.isDark ? 0.10 : 0.05
                    }
                }()
                HStack(alignment: .top, spacing: 5) {
                    Image(systemName: detailIcon)
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(activityColor)
                        .padding(.top, 1.5)
                    Text(detail)
                        .font(.system(size: 10.8, weight: activity == .needsInput ? .medium : .regular))
                        .foregroundStyle(activity == .needsInput ? palette.textPrimary : palette.textSecondary)
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 5.5)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .fill(activityColor.opacity(detailBgOpacity))
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .strokeBorder(
                            activityColor.opacity(activity == .needsInput ? 0.38 : 0.22),
                            lineWidth: 0.7
                        )
                )
            }

            // Row 3: Remembered session micro-tag (🔗 d723c71b), tmux badge, workflow & options
            if shortSid != nil || !optsSummary.isEmpty || hasTmux {
                HStack(spacing: 5) {
                    if let sid = shortSid, let fullId = task.resumeSessionId {
                        TaskPresentation.resumeMicroTag(sessionId: fullId, palette: palette, lang: lang)
                            .help(L10n.tr("Bound session ID: \(fullId) (\(sid))", "已记忆会话 ID: \(fullId) (\(sid))", lang: lang))
                    }
                    if hasTmux {
                        Text("tmux")
                            .font(.system(size: 9.2, weight: .semibold, design: .monospaced))
                            .foregroundStyle(TaskPresentation.emeraldTextColor(palette: palette))
                            .padding(.horizontal, 5)
                            .padding(.vertical, 1.5)
                            .background(
                                RoundedRectangle(cornerRadius: 4, style: .continuous)
                                    .fill(palette.emerald.opacity(palette.isDark ? 0.16 : 0.10))
                            )
                            .fixedSize()
                    }
                    if let workflow = optsSummary.workflow {
                        let isSignature = (workflow == "/swarm" || workflow == "/goal")
                        let tint = isSignature ? palette.coralRed : palette.indigo
                        Text(workflow)
                            .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                            .foregroundStyle(tint)
                            .padding(.horizontal, 5)
                            .padding(.vertical, 1.5)
                            .background(
                                RoundedRectangle(cornerRadius: 4, style: .continuous)
                                    .fill(tint.opacity(palette.isDark ? 0.16 : 0.10))
                            )
                            .fixedSize()
                    }
                    if !optsSummary.details.isEmpty {
                        Text(optsSummary.details.joined(separator: " · "))
                            .font(.system(size: 10))
                            .foregroundStyle(palette.textMuted)
                            .lineLimit(1)
                            .truncationMode(.tail)
                    }
                }
            }

            if let note = substantiveNote {
                Text(note)
                    .font(.system(size: 10.5))
                    .foregroundStyle(task.status == .failed ? palette.crimson : palette.textSecondary)
                    .lineLimit(2)
            }

            // Row 4: 1-Click Actions (Tie Knot / Resume or Dispatch / Open Window)
            HStack(spacing: 5.5) {
                Button {
                    uiState.triggerTieCinch(taskId: task.id)
                    Task {
                        await store.toggleTaskCompleted(task)
                    }
                } label: {
                    HStack(spacing: 3.5) {
                        Image(systemName: isCompleted ? "arrow.uturn.backward" : "checkmark")
                            .font(.system(size: 9.5, weight: .bold))
                        Text(
                            isCompleted
                                ? L10n.tr("Untie", "解开活结", lang: lang)
                                : L10n.tr("Tie Knot", "一键打结", lang: lang)
                        )
                        .font(.system(size: 10.5, weight: .semibold))
                    }
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, 8.5)
                    .padding(.vertical, 4.5)
                    .background(
                        Capsule(style: .continuous)
                            .fill(isCompleted ? palette.linenStone : palette.navyKnot)
                    )
                }
                .buttonStyle(.plain)
                .fixedSize()

                if task.status != .inProgress && shortSid != nil {
                    Button {
                        Task {
                            let outcome = await store.dispatchTask(id: task.id)
                            if outcome == .antigravityDesktopOffline {
                                store.clearError()
                                uiState.openAntigravityDesktopWithSlashCommand(
                                    toast: L10n.localizedAntigravityOfflineToast(actionEn: "Resume", actionZh: "续接", lang: lang),
                                    toastDuration: 4.5,
                                    lang: lang
                                )
                            } else if outcome == .dispatched {
                                uiState.clearCordHoverImmediately()
                                uiState.openTaskWindow(taskId: task.id)
                            }
                        }
                    } label: {
                        HStack(spacing: 3) {
                            Image(systemName: "arrow.uturn.right")
                                .font(.system(size: 8.5, weight: .semibold))
                            Text(L10n.tr("Resume", "续接", lang: lang))
                                .font(.system(size: 10.5, weight: .semibold))
                        }
                        .foregroundStyle(palette.indigo)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4.5)
                        .background(
                            Capsule(style: .continuous)
                                .fill(palette.indigo.opacity(0.12))
                        )
                    }
                    .buttonStyle(.plain)
                    .fixedSize()
                    .help(
                        L10n.tr(
                            "Silently resume remembered session (\(shortSid ?? ""))",
                            "静默续接已记忆会话 (\(shortSid ?? ""))",
                            lang: lang
                        )
                    )
                } else if task.status == .pending || task.status == .failed {
                    Button {
                        Task {
                            let outcome = await store.dispatchTask(id: task.id)
                            if outcome == .antigravityDesktopOffline {
                                store.clearError()
                                uiState.openAntigravityDesktopWithSlashCommand(
                                    toast: L10n.localizedAntigravityOfflineToast(actionEn: "Dispatch", actionZh: "派发", lang: lang),
                                    toastDuration: 4.5,
                                    lang: lang
                                )
                            } else if outcome == .dispatched {
                                uiState.clearCordHoverImmediately()
                                uiState.openTaskWindow(taskId: task.id)
                            }
                        }
                    } label: {
                        HStack(spacing: 3) {
                            Image(systemName: "play.fill")
                                .font(.system(size: 8.5))
                            Text(L10n.tr("Dispatch", "派发", lang: lang))
                                .font(.system(size: 10.5, weight: .semibold))
                        }
                        .foregroundStyle(palette.indigo)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4.5)
                        .background(
                            Capsule(style: .continuous)
                                .fill(palette.indigo.opacity(0.12))
                        )
                    }
                    .buttonStyle(.plain)
                    .fixedSize()
                }

                Spacer(minLength: 0)

                let isWindowOpen = uiState.isTaskWindowOpen(task.id)
                Button {
                    uiState.clearCordHoverImmediately()
                    uiState.openTaskWindow(taskId: task.id)
                } label: {
                    HStack(spacing: 3.5) {
                        Image(systemName: "macwindow")
                            .font(.system(size: 9, weight: .semibold))
                        Text(L10n.tr("Open Window", "打开窗口", lang: lang))
                            .font(.system(size: 10.5, weight: isWindowOpen ? .semibold : .medium))
                    }
                    .foregroundStyle(isWindowOpen ? palette.indigo : palette.textSecondary)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4.5)
                    .background(
                        Capsule(style: .continuous)
                            .fill(isWindowOpen ? palette.indigo.opacity(0.13) : palette.chipBackground)
                    )
                    .overlay(
                        Capsule(style: .continuous)
                            .strokeBorder(
                                isWindowOpen ? palette.indigo.opacity(0.30) : palette.chipBorder,
                                lineWidth: 0.6
                            )
                    )
                }
                .buttonStyle(.plain)
                .fixedSize()
                .help(
                    isWindowOpen
                        ? L10n.tr("Bring this task's independent window to front", "置前显示此任务的独立窗口", lang: lang)
                        : L10n.tr("Open an independent window for this task", "为此任务打开独立窗口", lang: lang)
                )
            }
        }
        .padding(12)
        .frame(width: KnottyMetrics.collapsedBubbleWidth, alignment: .leading)
        .background(
            VisualEffectBackdrop(
                isDark: palette.isDark,
                panelOpacity: max(0.86, store.settings.panelOpacity),
                cornerRadius: 14,
                isSnapshotMode: uiState.isSnapshotMode
            )
            .shadow(color: Color.black.opacity(palette.isDark ? 0.38 : 0.16), radius: 14, y: 6)
        )
        .onHover { hovering in
            if hovering {
                uiState.setCordHovering(true, taskId: task.id)
            } else {
                uiState.setCordHovering(false)
            }
        }
        .background(
            GeometryReader { proxy in
                Color.clear.preference(
                    key: HoverBubbleFramePreferenceKey.self,
                    value: proxy.frame(in: .named(KnottyMetrics.stageCoordinateSpace))
                )
            }
        )
    }

    // MARK: - High-Craft Retina Canvas Drawing

    private func cordCanvas(activePulse: Double) -> some View {
        Canvas { context, _ in
            // 1. Hanging loop + brushed silver top pin
            drawHangingPin(in: &context, cx: cordX)

            // 2. Main vertical braided linen rope spine
            drawVerticalRope(in: &context, x: cordX, y1: 46, y2: tasselStartY, thickness: 7.8)

            // 3. All 6 signature tactile knot glyphs along the cord
            for slot in knotSlots {
                let isCinching = (uiState.recentlyTiedTaskId == slot.task.id)
                let hasOpenTaskWindow = uiState.openTaskWindowIds.contains(slot.task.id)
                let isHoveredKnot = (uiState.hoveredTaskId == slot.task.id)

                if hasOpenTaskWindow || isHoveredKnot {
                    let ringRadius: CGFloat = isHoveredKnot ? 18.5 : 17.0
                    let ringRect = CGRect(
                        x: cordX - ringRadius,
                        y: slot.y - ringRadius,
                        width: ringRadius * 2,
                        height: ringRadius * 2
                    )
                    let baseRingHex: String = {
                        if slot.state == .activeWeave {
                            switch slot.agentActivity {
                            case .needsInput: return "#E08B1A"
                            case .turnCompleted: return "#168447"
                            case .working, .idle: return "#4F6BF0"
                            }
                        }
                        return "#4F6BF0"
                    }()
                    if hasOpenTaskWindow {
                        // Crisp subtle active halo + ring indicating an open independent task window
                        context.fill(
                            Path(ellipseIn: ringRect),
                            with: .color(Color(hex: baseRingHex).opacity(isHoveredKnot ? 0.14 : 0.09))
                        )
                    }
                    let ringColor = isHoveredKnot
                        ? Color(hex: baseRingHex).opacity(0.72)
                        : Color(hex: baseRingHex).opacity(0.56)
                    context.stroke(
                        Path(ellipseIn: ringRect),
                        with: .color(ringColor),
                        style: StrokeStyle(lineWidth: isHoveredKnot ? 1.85 : 1.55)
                    )
                }

                drawKnotGlyph(
                    in: &context,
                    cx: cordX,
                    cy: slot.y,
                    state: slot.state,
                    isHighPriority: slot.isHighPriority,
                    agentActivity: slot.agentActivity,
                    activePulse: activePulse,
                    scale: isCinching ? 0.90 : (isHoveredKnot ? 1.06 : 1.0)
                )
            }

            // 4. Bound whip-wrap collar & multi-strand frayed natural linen tassel
            drawTassel(in: &context, cx: cordX, startY: tasselStartY)
        }
    }

    // MARK: - Canvas Primitives

    private func drawHangingPin(in context: inout GraphicsContext, cx: CGFloat) {
        var loop = Path()
        loop.move(to: CGPoint(x: cx - 3.6, y: 46))
        loop.addCurve(
            to: CGPoint(x: cx, y: 11),
            control1: CGPoint(x: cx - 10.6, y: 30),
            control2: CGPoint(x: cx - 8.6, y: 11)
        )
        loop.addCurve(
            to: CGPoint(x: cx + 3.6, y: 46),
            control1: CGPoint(x: cx + 8.6, y: 11),
            control2: CGPoint(x: cx + 10.6, y: 30)
        )

        context.drawLayer { layer in
            layer.addFilter(.shadow(color: Color(hex: "#141925").opacity(0.24), radius: 2.6, x: 1, y: 2))
            layer.stroke(loop, with: .color(Color(hex: "#7E6749")), style: StrokeStyle(lineWidth: 6.4, lineCap: .round))
            layer.stroke(
                loop,
                with: linenRopeGradient(x: cx, halfWidth: 10),
                style: StrokeStyle(lineWidth: 4.5, lineCap: .round)
            )
        }

        let collarRect = CGRect(x: cx - 5.6, y: 42.5, width: 11.2, height: 5.4)
        let collarPath = Path(roundedRect: collarRect, cornerRadius: 2.5)
        context.fill(collarPath, with: .color(Color(hex: "#D4BE9A")))
        context.stroke(collarPath, with: .color(Color(hex: "#7F684A")), lineWidth: 1.2)

        let shadowRect = CGRect(x: cx - 8.6, y: 20.5 - 8.6, width: 17.2, height: 17.2)
        context.fill(Path(ellipseIn: shadowRect), with: .color(Color(hex: "#10141E").opacity(0.26)))

        let pinRect = CGRect(x: cx - 8.2, y: 19.5 - 8.2, width: 16.4, height: 16.4)
        let pinPath = Path(ellipseIn: pinRect)
        let pinGrad = GraphicsContext.Shading.radialGradient(
            Gradient(colors: [
                Color(hex: "#FFFFFF"),
                Color(hex: "#E4E7EC"),
                Color(hex: "#A3AAB6"),
                Color(hex: "#656D7B"),
            ]),
            center: CGPoint(x: cx - 2.6, y: 16.4),
            startRadius: 0.5,
            endRadius: 11.5
        )
        context.fill(pinPath, with: pinGrad)
        context.stroke(pinPath, with: .color(Color(hex: "#68707E")), lineWidth: 0.9)

        let glintRect = CGRect(x: cx - 4.6, y: 14.4, width: 4.8, height: 4.8)
        context.fill(Path(ellipseIn: glintRect), with: .color(Color.white.opacity(0.72)))
    }

    private func linenRopeGradient(x: CGFloat, halfWidth: CGFloat) -> GraphicsContext.Shading {
        GraphicsContext.Shading.linearGradient(
            Gradient(stops: [
                .init(color: Color(hex: "#A9906C"), location: 0.0),
                .init(color: Color(hex: "#EFE4CE"), location: 0.28),
                .init(color: Color(hex: "#DECAA6"), location: 0.56),
                .init(color: Color(hex: "#B89F7A"), location: 0.86),
                .init(color: Color(hex: "#8C7352"), location: 1.0),
            ]),
            startPoint: CGPoint(x: x - halfWidth, y: 0),
            endPoint: CGPoint(x: x + halfWidth, y: 0)
        )
    }

    private func drawVerticalRope(
        in context: inout GraphicsContext,
        x: CGFloat,
        y1: CGFloat,
        y2: CGFloat,
        thickness: CGFloat
    ) {
        guard y2 > y1 + 1 else { return }
        let half = thickness / 2.0

        var shadowLine = Path()
        shadowLine.move(to: CGPoint(x: x + 1.3, y: y1))
        shadowLine.addLine(to: CGPoint(x: x + 1.3, y: y2))
        context.stroke(
            shadowLine,
            with: .color(Color(hex: "#161A23").opacity(0.22)),
            style: StrokeStyle(lineWidth: thickness + 1.5, lineCap: .round)
        )

        var spine = Path()
        spine.move(to: CGPoint(x: x, y: y1))
        spine.addLine(to: CGPoint(x: x, y: y2))
        context.stroke(
            spine,
            with: linenRopeGradient(x: x, halfWidth: half),
            style: StrokeStyle(lineWidth: thickness, lineCap: .round)
        )

        var darkRibs = Path()
        var lightRibs = Path()
        var y = y1 + 2.0
        while y < y2 - 2.0 {
            darkRibs.move(to: CGPoint(x: x - half + 0.6, y: y))
            darkRibs.addCurve(
                to: CGPoint(x: x + half - 0.6, y: y + 4.4),
                control1: CGPoint(x: x - 1.0, y: y + 2.2),
                control2: CGPoint(x: x + 1.0, y: y + 2.8)
            )

            lightRibs.move(to: CGPoint(x: x - half + 1.2, y: y - 0.8))
            lightRibs.addCurve(
                to: CGPoint(x: x + half - 1.4, y: y + 3.1),
                control1: CGPoint(x: x - 0.5, y: y + 1.1),
                control2: CGPoint(x: x + 0.8, y: y + 1.8)
            )
            y += 6.2
        }

        context.stroke(
            darkRibs,
            with: .color(Color(hex: "#8C7352").opacity(0.62)),
            style: StrokeStyle(lineWidth: 1.25, lineCap: .round)
        )
        context.stroke(
            lightRibs,
            with: .color(Color(hex: "#FAF3E4").opacity(0.58)),
            style: StrokeStyle(lineWidth: 0.9, lineCap: .round)
        )
    }

    private func drawKnotGlyph(
        in context: inout GraphicsContext,
        cx: CGFloat,
        cy: CGFloat,
        state: KnotVisualState,
        isHighPriority: Bool,
        agentActivity: AgentActivityState,
        activePulse: Double,
        scale: CGFloat
    ) {
        let p = StrandPalette.forState(state)
        let linen = StrandPalette.linen
        let coral = StrandPalette.coral

        if state == .activeWeave {
            switch agentActivity {
            case .working:
                let auraRadius = 17.5 + CGFloat(activePulse) * 4.5
                let auraRect = CGRect(x: cx - auraRadius, y: cy - auraRadius, width: auraRadius * 2, height: auraRadius * 2)
                let auraStops: [Gradient.Stop] = isHighPriority
                    ? [
                        .init(color: Color(hex: "#E05A47").opacity(0.56 + activePulse * 0.20), location: 0.0),
                        .init(color: Color(hex: "#5874FF").opacity(0.36 + activePulse * 0.14), location: 0.56),
                        .init(color: Color(hex: "#E05A47").opacity(0.0), location: 1.0),
                    ]
                    : [
                        .init(color: Color(hex: "#5874FF").opacity(0.52 + activePulse * 0.18), location: 0.0),
                        .init(color: Color(hex: "#F5A63B").opacity(0.26 + activePulse * 0.12), location: 0.56),
                        .init(color: Color(hex: "#4F6BF0").opacity(0.0), location: 1.0),
                    ]
                let auraGrad = GraphicsContext.Shading.radialGradient(
                    Gradient(stops: auraStops),
                    center: CGPoint(x: cx, y: cy),
                    startRadius: 2,
                    endRadius: auraRadius
                )
                context.fill(Path(ellipseIn: auraRect), with: auraGrad)

            case .needsInput:
                // Warm amber pulsing attention halo so the user immediately notices on screen edge
                let auraRadius = 18.5 + CGFloat(activePulse) * 5.0
                let auraRect = CGRect(x: cx - auraRadius, y: cy - auraRadius, width: auraRadius * 2, height: auraRadius * 2)
                let auraStops: [Gradient.Stop] = [
                    .init(color: Color(hex: "#F6B64E").opacity(0.64 + activePulse * 0.22), location: 0.0),
                    .init(color: Color(hex: "#E08B1A").opacity(0.38 + activePulse * 0.16), location: 0.54),
                    .init(color: Color(hex: "#E08B1A").opacity(0.0), location: 1.0),
                ]
                let auraGrad = GraphicsContext.Shading.radialGradient(
                    Gradient(stops: auraStops),
                    center: CGPoint(x: cx, y: cy),
                    startRadius: 2,
                    endRadius: auraRadius
                )
                context.fill(Path(ellipseIn: auraRect), with: auraGrad)

                let attentionRingR = 16.5 + CGFloat(activePulse) * 3.8
                let attentionRingRect = CGRect(
                    x: cx - attentionRingR,
                    y: cy - attentionRingR,
                    width: attentionRingR * 2,
                    height: attentionRingR * 2
                )
                context.stroke(
                    Path(ellipseIn: attentionRingRect),
                    with: .color(Color(hex: "#F59E0B").opacity(0.52 - activePulse * 0.24)),
                    style: StrokeStyle(lineWidth: 1.35)
                )

            case .turnCompleted, .idle:
                // Calm settled weave — NO pulsing aura!
                break
            }
        }

        context.drawLayer { layer in
            if scale != 1.0 {
                layer.translateBy(x: cx, y: cy)
                layer.scaleBy(x: scale, y: scale)
                layer.translateBy(x: -cx, y: -cy)
            }
            layer.addFilter(.shadow(color: Color(hex: "#141925").opacity(0.26), radius: 2.3, x: 1, y: 2.2))

            switch state {
            case .tightKnot:
                var upperCoil = Path()
                upperCoil.move(to: CGPoint(x: cx - 10.5, y: cy - 4.2))
                upperCoil.addCurve(
                    to: CGPoint(x: cx + 10.5, y: cy - 3.6),
                    control1: CGPoint(x: cx - 9, y: cy - 10.5),
                    control2: CGPoint(x: cx + 9, y: cy - 10.5)
                )
                upperCoil.addCurve(
                    to: CGPoint(x: cx - 10.5, y: cy - 4.2),
                    control1: CGPoint(x: cx + 11.5, y: cy + 1),
                    control2: CGPoint(x: cx - 11.5, y: cy + 1)
                )
                upperCoil.closeSubpath()
                layer.fill(upperCoil, with: .color(p.mid))
                layer.stroke(upperCoil, with: .color(p.outline), lineWidth: 1.5)

                var lowerCoil = Path()
                lowerCoil.move(to: CGPoint(x: cx - 10.5, y: cy + 4.2))
                lowerCoil.addCurve(
                    to: CGPoint(x: cx + 10.5, y: cy + 3.6),
                    control1: CGPoint(x: cx - 9, y: cy + 10.5),
                    control2: CGPoint(x: cx + 9, y: cy + 10.5)
                )
                lowerCoil.addCurve(
                    to: CGPoint(x: cx - 10.5, y: cy + 4.2),
                    control1: CGPoint(x: cx + 11.5, y: cy - 1),
                    control2: CGPoint(x: cx - 11.5, y: cy - 1)
                )
                lowerCoil.closeSubpath()
                layer.fill(lowerCoil, with: .color(p.dark))
                layer.stroke(lowerCoil, with: .color(p.outline), lineWidth: 1.5)

                var diag1 = Path()
                diag1.move(to: CGPoint(x: cx - 8, y: cy - 6.5))
                diag1.addCurve(
                    to: CGPoint(x: cx + 8.5, y: cy + 6),
                    control1: CGPoint(x: cx - 2, y: cy - 2),
                    control2: CGPoint(x: cx + 2, y: cy + 2)
                )
                layer.stroke(diag1, with: .color(p.light), style: StrokeStyle(lineWidth: 4.6, lineCap: .round))

                var diag2 = Path()
                diag2.move(to: CGPoint(x: cx - 8, y: cy + 6))
                diag2.addCurve(
                    to: CGPoint(x: cx + 8, y: cy - 6.5),
                    control1: CGPoint(x: cx - 1.5, y: cy + 1.5),
                    control2: CGPoint(x: cx + 2, y: cy - 2)
                )
                layer.stroke(diag2, with: .color(p.mid), style: StrokeStyle(lineWidth: 4.2, lineCap: .round))

                var glint1 = Path()
                glint1.move(to: CGPoint(x: cx - 6.5, y: cy - 5))
                glint1.addLine(to: CGPoint(x: cx + 6.5, y: cy + 4.5))
                layer.stroke(
                    glint1,
                    with: .color(Color(hex: "#909DB8").opacity(0.55)),
                    style: StrokeStyle(lineWidth: 1.2, lineCap: .round, dash: [2.2, 2.4])
                )

                var glint2 = Path()
                glint2.move(to: CGPoint(x: cx - 6, y: cy + 4.5))
                glint2.addLine(to: CGPoint(x: cx + 6, y: cy - 4.5))
                layer.stroke(
                    glint2,
                    with: .color(Color(hex: "#7A86A2").opacity(0.45)),
                    style: StrokeStyle(lineWidth: 1.1, lineCap: .round, dash: [2.0, 2.5])
                )

                if isHighPriority {
                    // Refined coral-red diagonal accent wrap woven across completed high-priority tight knot
                    var coralWrap = Path()
                    coralWrap.move(to: CGPoint(x: cx - 8.8, y: cy + 5.2))
                    coralWrap.addCurve(
                        to: CGPoint(x: cx + 8.8, y: cy - 5.2),
                        control1: CGPoint(x: cx - 2.2, y: cy + 1.8),
                        control2: CGPoint(x: cx + 2.2, y: cy - 1.8)
                    )
                    layer.stroke(coralWrap, with: .color(coral.outline), style: StrokeStyle(lineWidth: 4.2, lineCap: .round))
                    layer.stroke(coralWrap, with: .color(coral.mid), style: StrokeStyle(lineWidth: 2.7, lineCap: .round))
                    layer.stroke(
                        coralWrap,
                        with: .color(coral.light.opacity(0.9)),
                        style: StrokeStyle(lineWidth: 1.05, lineCap: .round, dash: [2.2, 2.6])
                    )
                }

            case .accentTie:
                let leftArc = openLoopArc(cx: cx, cy: cy, dx: -13, dy: 15)
                let rightArc = openLoopArc(cx: cx, cy: cy, dx: 13, dy: 15)

                layer.stroke(leftArc, with: .color(linen.outline), style: StrokeStyle(lineWidth: 7.4, lineCap: .round))
                layer.stroke(leftArc, with: .color(linen.mid), style: StrokeStyle(lineWidth: 5.4, lineCap: .round))

                layer.stroke(rightArc, with: .color(p.outline), style: StrokeStyle(lineWidth: 7.6, lineCap: .round))
                layer.stroke(rightArc, with: .color(p.mid), style: StrokeStyle(lineWidth: 5.6, lineCap: .round))

                var crossCoral = Path()
                crossCoral.move(to: CGPoint(x: cx - 9, y: cy - 4.5))
                crossCoral.addCurve(
                    to: CGPoint(x: cx + 9.5, y: cy + 4.5),
                    control1: CGPoint(x: cx - 2, y: cy - 1),
                    control2: CGPoint(x: cx + 2, y: cy + 1)
                )
                layer.stroke(crossCoral, with: .color(p.mid), style: StrokeStyle(lineWidth: 4.6, lineCap: .round))

                var crossLinen = Path()
                crossLinen.move(to: CGPoint(x: cx - 8, y: cy + 5))
                crossLinen.addCurve(
                    to: CGPoint(x: cx + 8, y: cy - 5),
                    control1: CGPoint(x: cx - 1, y: cy + 1),
                    control2: CGPoint(x: cx + 2, y: cy - 1.5)
                )
                layer.stroke(crossLinen, with: .color(linen.light), style: StrokeStyle(lineWidth: 3.6, lineCap: .round))

                var rightGlint = Path()
                rightGlint.move(to: CGPoint(x: cx + 2, y: cy - 12))
                rightGlint.addCurve(
                    to: CGPoint(x: cx + 2, y: cy + 12),
                    control1: CGPoint(x: cx + 11, y: cy - 7),
                    control2: CGPoint(x: cx + 11, y: cy + 7)
                )
                layer.stroke(rightGlint, with: .color(p.light), style: StrokeStyle(lineWidth: 1.5, lineCap: .round, dash: [2.5, 3]))

            case .activeWeave:
                let leftArc = openLoopArc(cx: cx, cy: cy, dx: -13.5, dy: 15)
                let rightArc = openLoopArc(cx: cx, cy: cy, dx: 13.5, dy: 15)

                layer.stroke(leftArc, with: .color(p.outline), style: StrokeStyle(lineWidth: 7.4, lineCap: .round))
                layer.stroke(leftArc, with: .color(p.mid), style: StrokeStyle(lineWidth: 5.4, lineCap: .round))

                if isHighPriority {
                    layer.stroke(rightArc, with: .color(coral.outline), style: StrokeStyle(lineWidth: 7.6, lineCap: .round))
                    layer.stroke(rightArc, with: .color(coral.mid), style: StrokeStyle(lineWidth: 5.6, lineCap: .round))

                    var coralGlint = Path()
                    coralGlint.move(to: CGPoint(x: cx + 2, y: cy - 12))
                    coralGlint.addCurve(
                        to: CGPoint(x: cx + 2, y: cy + 12),
                        control1: CGPoint(x: cx + 11.5, y: cy - 7),
                        control2: CGPoint(x: cx + 11.5, y: cy + 7)
                    )
                    layer.stroke(
                        coralGlint,
                        with: .color(coral.light),
                        style: StrokeStyle(lineWidth: 1.5, lineCap: .round, dash: [2.4, 2.8])
                    )
                } else if agentActivity == .turnCompleted {
                    // Calm settled emerald-jade right strand (clearly distinct from dark navy tightKnot!)
                    layer.stroke(rightArc, with: .color(Color(hex: "#125E34")), style: StrokeStyle(lineWidth: 7.4, lineCap: .round))
                    layer.stroke(rightArc, with: .color(Color(hex: "#28B367")), style: StrokeStyle(lineWidth: 5.2, lineCap: .round))
                } else if agentActivity == .idle {
                    layer.stroke(rightArc, with: .color(linen.outline), style: StrokeStyle(lineWidth: 7.4, lineCap: .round))
                    layer.stroke(rightArc, with: .color(linen.mid), style: StrokeStyle(lineWidth: 5.2, lineCap: .round))
                } else {
                    layer.stroke(rightArc, with: .color(Color(hex: "#8F5A12")), style: StrokeStyle(lineWidth: 7.4, lineCap: .round))
                    layer.stroke(rightArc, with: .color(Color(hex: "#F2A33C")), style: StrokeStyle(lineWidth: 5.2, lineCap: .round))
                }

                var weave1 = Path()
                weave1.move(to: CGPoint(x: cx - 9, y: cy - 3.5))
                weave1.addCurve(
                    to: CGPoint(x: cx + 9, y: cy + 3.5),
                    control1: CGPoint(x: cx - 2, y: cy - 0.5),
                    control2: CGPoint(x: cx + 2, y: cy + 0.5)
                )
                layer.stroke(weave1, with: .color(p.light), style: StrokeStyle(lineWidth: 4.0, lineCap: .round))

                var weave2 = Path()
                weave2.move(to: CGPoint(x: cx - 8.5, y: cy + 4.2))
                weave2.addCurve(
                    to: CGPoint(x: cx + 8.5, y: cy - 4.2),
                    control1: CGPoint(x: cx - 1, y: cy + 0.5),
                    control2: CGPoint(x: cx + 2, y: cy - 0.5)
                )
                if isHighPriority {
                    layer.stroke(weave2, with: .color(coral.outline), style: StrokeStyle(lineWidth: 4.8, lineCap: .round))
                    layer.stroke(weave2, with: .color(coral.mid), style: StrokeStyle(lineWidth: 3.4, lineCap: .round))
                    layer.stroke(
                        weave2,
                        with: .color(coral.light.opacity(0.9)),
                        style: StrokeStyle(lineWidth: 1.1, lineCap: .round, dash: [2.2, 2.6])
                    )
                } else {
                    layer.stroke(weave2, with: .color(linen.light), style: StrokeStyle(lineWidth: 3.2, lineCap: .round))
                }

                let beadColor: Color = {
                    switch agentActivity {
                    case .needsInput: return Color(hex: "#E08B1A")
                    case .turnCompleted: return Color(hex: "#168447")
                    case .idle: return Color(hex: "#7A8499")
                    case .working: return isHighPriority ? Color(hex: "#E05A47") : Color(hex: "#4F6BF0")
                    }
                }()
                let outerBead = CGRect(x: cx - 3.3, y: cy - 3.3, width: 6.6, height: 6.6)
                let innerBead = CGRect(x: cx - 1.8, y: cy - 1.8, width: 3.6, height: 3.6)
                layer.fill(Path(ellipseIn: outerBead), with: .color(Color.white.opacity(0.95)))
                layer.fill(Path(ellipseIn: innerBead), with: .color(beadColor))

            case .pausedLoop:
                let leftArc = openLoopArc(cx: cx, cy: cy, dx: -12.5, dy: 14)
                let rightArc = openLoopArc(cx: cx, cy: cy, dx: 12.5, dy: 14)

                layer.stroke(leftArc, with: .color(p.outline), style: StrokeStyle(lineWidth: 7.2, lineCap: .round))
                layer.stroke(leftArc, with: .color(p.mid), style: StrokeStyle(lineWidth: 5.2, lineCap: .round))
                if isHighPriority {
                    layer.stroke(rightArc, with: .color(coral.outline), style: StrokeStyle(lineWidth: 7.4, lineCap: .round))
                    layer.stroke(rightArc, with: .color(coral.mid), style: StrokeStyle(lineWidth: 5.4, lineCap: .round))

                    var coralGlint = Path()
                    coralGlint.move(to: CGPoint(x: cx + 2, y: cy - 11))
                    coralGlint.addCurve(
                        to: CGPoint(x: cx + 2, y: cy + 11),
                        control1: CGPoint(x: cx + 10.5, y: cy - 6.5),
                        control2: CGPoint(x: cx + 10.5, y: cy + 6.5)
                    )
                    layer.stroke(
                        coralGlint,
                        with: .color(coral.light),
                        style: StrokeStyle(lineWidth: 1.4, lineCap: .round, dash: [2.4, 2.8])
                    )
                } else {
                    layer.stroke(rightArc, with: .color(linen.outline), style: StrokeStyle(lineWidth: 7.2, lineCap: .round))
                    layer.stroke(rightArc, with: .color(linen.mid), style: StrokeStyle(lineWidth: 5.2, lineCap: .round))
                }

                let bar1 = Path(roundedRect: CGRect(x: cx - 3.6, y: cy - 4.2, width: 2.5, height: 8.4), cornerRadius: 1.1)
                let bar2 = Path(roundedRect: CGRect(x: cx + 1.1, y: cy - 4.2, width: 2.5, height: 8.4), cornerRadius: 1.1)
                layer.fill(bar1, with: .color(p.mid))
                layer.stroke(bar1, with: .color(Color.white.opacity(0.8)), lineWidth: 0.65)
                layer.fill(bar2, with: .color(p.mid))
                layer.stroke(bar2, with: .color(Color.white.opacity(0.8)), lineWidth: 0.65)

            case .failedKnot:
                var topMass = Path()
                topMass.move(to: CGPoint(x: cx - 10, y: cy - 5))
                topMass.addCurve(
                    to: CGPoint(x: cx + 10, y: cy - 4),
                    control1: CGPoint(x: cx - 5, y: cy - 11),
                    control2: CGPoint(x: cx + 5, y: cy - 11)
                )
                topMass.addCurve(
                    to: CGPoint(x: cx - 10, y: cy - 5),
                    control1: CGPoint(x: cx + 12, y: cy + 3),
                    control2: CGPoint(x: cx - 12, y: cy + 3)
                )
                topMass.closeSubpath()
                layer.fill(topMass, with: .color(p.mid))
                layer.stroke(topMass, with: .color(p.outline), lineWidth: 1.6)

                var lowerArc = Path()
                lowerArc.move(to: CGPoint(x: cx - 9, y: cy + 5))
                lowerArc.addCurve(
                    to: CGPoint(x: cx + 9, y: cy + 4),
                    control1: CGPoint(x: cx - 4, y: cy + 10),
                    control2: CGPoint(x: cx + 4, y: cy + 10)
                )
                layer.stroke(lowerArc, with: .color(p.dark), style: StrokeStyle(lineWidth: 4.6, lineCap: .round))

                if isHighPriority {
                    var coralSideTie = Path()
                    coralSideTie.move(to: CGPoint(x: cx + 4.5, y: cy - 9.5))
                    coralSideTie.addCurve(
                        to: CGPoint(x: cx + 5.0, y: cy + 9.2),
                        control1: CGPoint(x: cx + 13.0, y: cy - 5.5),
                        control2: CGPoint(x: cx + 13.0, y: cy + 5.5)
                    )
                    layer.stroke(coralSideTie, with: .color(coral.outline), style: StrokeStyle(lineWidth: 5.0, lineCap: .round))
                    layer.stroke(coralSideTie, with: .color(coral.mid), style: StrokeStyle(lineWidth: 3.3, lineCap: .round))
                    layer.stroke(
                        coralSideTie,
                        with: .color(coral.light),
                        style: StrokeStyle(lineWidth: 1.2, lineCap: .round, dash: [2.2, 2.6])
                    )
                }

                var whiskers = Path()
                whiskers.move(to: CGPoint(x: cx + 9, y: cy - 4))
                whiskers.addLine(to: CGPoint(x: cx + 14, y: cy - 7))
                whiskers.move(to: CGPoint(x: cx + 10, y: cy + 2))
                whiskers.addLine(to: CGPoint(x: cx + 15, y: cy + 4))
                whiskers.move(to: CGPoint(x: cx - 9, y: cy + 3))
                whiskers.addLine(to: CGPoint(x: cx - 14, y: cy + 6))
                layer.stroke(whiskers, with: .color(p.light), style: StrokeStyle(lineWidth: 1.4, lineCap: .round))

            case .openLoop:
                let leftArc = openLoopArc(cx: cx, cy: cy, dx: -12.5, dy: 14.5)
                let rightArc = openLoopArc(cx: cx, cy: cy, dx: 12.5, dy: 14.5)

                layer.stroke(leftArc, with: .color(p.outline), style: StrokeStyle(lineWidth: 7.4, lineCap: .round))
                layer.stroke(leftArc, with: .color(p.mid), style: StrokeStyle(lineWidth: 5.4, lineCap: .round))
                layer.stroke(rightArc, with: .color(p.outline), style: StrokeStyle(lineWidth: 7.4, lineCap: .round))
                layer.stroke(rightArc, with: .color(p.mid), style: StrokeStyle(lineWidth: 5.4, lineCap: .round))

                var cross = Path()
                cross.move(to: CGPoint(x: cx - 8, y: cy - 4.5))
                cross.addCurve(
                    to: CGPoint(x: cx + 8, y: cy + 4.5),
                    control1: CGPoint(x: cx - 2, y: cy - 1),
                    control2: CGPoint(x: cx + 2, y: cy + 1)
                )
                layer.stroke(cross, with: .color(p.outline), style: StrokeStyle(lineWidth: 6.2, lineCap: .round))
                layer.stroke(cross, with: .color(p.light), style: StrokeStyle(lineWidth: 4.2, lineCap: .round))

                var leftGlint = Path()
                leftGlint.move(to: CGPoint(x: cx - 9, y: cy - 7))
                leftGlint.addCurve(
                    to: CGPoint(x: cx - 7, y: cy + 9),
                    control1: CGPoint(x: cx - 11, y: cy),
                    control2: CGPoint(x: cx - 11, y: cy + 5)
                )
                var rightGlint = Path()
                rightGlint.move(to: CGPoint(x: cx + 9, y: cy - 7))
                rightGlint.addCurve(
                    to: CGPoint(x: cx + 7, y: cy + 9),
                    control1: CGPoint(x: cx + 11, y: cy),
                    control2: CGPoint(x: cx + 11, y: cy + 5)
                )
                let dashStyle = StrokeStyle(lineWidth: 1.4, lineCap: .round, dash: [2.5, 3.0])
                layer.stroke(leftGlint, with: .color(p.light), style: dashStyle)
                layer.stroke(rightGlint, with: .color(p.light), style: dashStyle)
            }
        }

        // Crisp top-right activity badge pill for `needsInput` (amber `?`) and `turnCompleted` (emerald `✓`)
        if state == .activeWeave && (agentActivity == .needsInput || agentActivity == .turnCompleted) {
            drawActivityCornerBadge(
                in: &context,
                cx: cx,
                cy: cy,
                activity: agentActivity,
                scale: scale
            )
        }
    }

    private func drawActivityCornerBadge(
        in context: inout GraphicsContext,
        cx: CGFloat,
        cy: CGFloat,
        activity: AgentActivityState,
        scale: CGFloat
    ) {
        let bx = cx + 11.4
        let by = cy - 10.6
        let radius: CGFloat = 6.5
        let badgeRect = CGRect(x: bx - radius, y: by - radius, width: radius * 2, height: radius * 2)
        let badgePath = Path(ellipseIn: badgeRect)

        context.drawLayer { layer in
            if scale != 1.0 {
                layer.translateBy(x: cx, y: cy)
                layer.scaleBy(x: scale, y: scale)
                layer.translateBy(x: -cx, y: -cy)
            }
            layer.addFilter(.shadow(color: Color(hex: "#10141E").opacity(0.32), radius: 2.2, x: 0, y: 1.2))

            switch activity {
            case .needsInput:
                let amberGrad = GraphicsContext.Shading.linearGradient(
                    Gradient(colors: [Color(hex: "#F8BD56"), Color(hex: "#D97706")]),
                    startPoint: CGPoint(x: bx, y: by - radius),
                    endPoint: CGPoint(x: bx, y: by + radius)
                )
                layer.fill(badgePath, with: amberGrad)
                layer.stroke(badgePath, with: .color(Color.white.opacity(0.96)), lineWidth: 1.45)

                let questionMark = Text("?")
                    .font(.system(size: 8.8, weight: .heavy, design: .rounded))
                    .foregroundColor(.white)
                layer.draw(questionMark, at: CGPoint(x: bx, y: by - 0.1), anchor: .center)

            case .turnCompleted:
                let emeraldGrad = GraphicsContext.Shading.linearGradient(
                    Gradient(colors: [Color(hex: "#34D399"), Color(hex: "#168447")]),
                    startPoint: CGPoint(x: bx, y: by - radius),
                    endPoint: CGPoint(x: bx, y: by + radius)
                )
                layer.fill(badgePath, with: emeraldGrad)
                layer.stroke(badgePath, with: .color(Color.white.opacity(0.96)), lineWidth: 1.45)

                var check = Path()
                check.move(to: CGPoint(x: bx - 2.8, y: by + 0.1))
                check.addLine(to: CGPoint(x: bx - 0.7, y: by + 2.3))
                check.addLine(to: CGPoint(x: bx + 3.0, y: by - 2.1))
                layer.stroke(
                    check,
                    with: .color(Color.white),
                    style: StrokeStyle(lineWidth: 1.75, lineCap: .round, lineJoin: .round)
                )

            case .working, .idle:
                break
            }
        }
    }

    private func openLoopArc(cx: CGFloat, cy: CGFloat, dx: CGFloat, dy: CGFloat) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: cx, y: cy - dy))
        p.addCurve(
            to: CGPoint(x: cx, y: cy + dy),
            control1: CGPoint(x: cx + dx, y: cy - dy * 0.74),
            control2: CGPoint(x: cx + dx, y: cy + dy * 0.74)
        )
        return p
    }

    private func drawTassel(in context: inout GraphicsContext, cx: CGFloat, startY: CGFloat) {
        let strands: [(dx: CGFloat, dy: CGFloat, ctrl: CGFloat, hex: String, w: CGFloat)] = [
            (-11.5, 38, -6.0, "#BFA681", 2.1),
            (-8.5, 43, -4.5, "#E8DAC0", 2.3),
            (-5.5, 45, -2.5, "#CBB38D", 2.2),
            (-2.6, 47, -1.2, "#F1E6D2", 2.4),
            (0.4, 48, 0.2, "#D6C09D", 2.5),
            (3.4, 46, 1.5, "#EFE4CE", 2.3),
            (6.4, 44, 3.1, "#C2A983", 2.2),
            (9.2, 41, 4.8, "#E6D6BA", 2.1),
            (11.8, 36, 6.2, "#B69D77", 1.9),
        ]

        context.drawLayer { layer in
            layer.addFilter(.shadow(color: Color(hex: "#141925").opacity(0.24), radius: 2.2, x: 1, y: 2))

            for s in strands {
                var path = Path()
                path.move(to: CGPoint(x: cx + s.ctrl * 0.45, y: startY + 5))
                path.addQuadCurve(
                    to: CGPoint(x: cx + s.dx, y: startY + s.dy),
                    control: CGPoint(x: cx + s.ctrl, y: startY + 23)
                )
                layer.stroke(
                    path,
                    with: .color(Color(hex: s.hex)),
                    style: StrokeStyle(lineWidth: s.w, lineCap: .round)
                )
            }

            let neckRect = CGRect(x: cx - 5.8, y: startY - 2, width: 11.6, height: 7.5)
            let neckPath = Path(roundedRect: neckRect, cornerRadius: 2.8)
            layer.fill(neckPath, with: .color(Color(hex: "#CEB792")))
            layer.stroke(neckPath, with: .color(Color(hex: "#7C6547")), lineWidth: 1.2)

            var seam = Path()
            seam.move(to: CGPoint(x: cx - 5.2, y: startY + 1.8))
            seam.addLine(to: CGPoint(x: cx + 5.2, y: startY + 1.8))
            layer.stroke(seam, with: .color(Color(hex: "#8C7352")), lineWidth: 1.0)
        }
    }
}
