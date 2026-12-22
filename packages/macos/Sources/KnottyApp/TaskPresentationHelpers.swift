import AppKit
import KnottyCore
import SwiftUI

// MARK: - Shared Task Presentation Helpers

enum TaskPresentation {
    static func emeraldTextColor(palette: KnottyPalette) -> Color {
        palette.isDark ? Color(hex: "#5CE099") : Color(hex: "#168447")
    }

    static func amberAttentionColor(palette: KnottyPalette) -> Color {
        palette.isDark ? Color(hex: "#F6B64E") : Color(hex: "#E08B1A")
    }

    static func tealTextColor(palette: KnottyPalette) -> Color {
        palette.isDark ? Color(hex: "#5EEAD4") : Color(hex: "#0F766E")
    }

    static func activityForegroundColor(for activity: AgentActivityState, palette: KnottyPalette) -> Color {
        switch activity {
        case .working: return palette.indigo
        case .needsInput: return amberAttentionColor(palette: palette)
        case .turnCompleted: return emeraldTextColor(palette: palette)
        case .idle: return palette.textSecondary
        }
    }

    static func compactDirLabel(workingDir: String?, maxLength: Int = 22, lang: AppLanguage = .en) -> String {
        let base = formatDirBasename(workingDir)
        if base.isEmpty { return L10n.tr("No folder", "未设目录", lang: lang) }
        if base.count <= maxLength {
            return base
        }
        let head = max(6, (maxLength - 1) / 2)
        let tail = max(5, maxLength - 1 - head)
        return "\(base.prefix(head))…\(base.suffix(tail))"
    }

    static func conciseStatusText(for task: KnottyTask, meta: TaskVisualMeta, lang: AppLanguage = .en) -> String {
        let shortAgent = compactAgentDisplayLabel(meta.agentLabel)
        switch task.visualState {
        case .tightKnot:
            return L10n.tr("Done", "已完成", lang: lang)
        case .activeWeave:
            let activity = effectiveDisplayActivity(for: task)
            let prefix: String
            switch activity {
            case .working: prefix = L10n.tr("Working", "执行中", lang: lang)
            case .needsInput: prefix = L10n.tr("? Needs Input", "? 待你回答", lang: lang)
            case .turnCompleted: prefix = L10n.tr("✓ Done", "✓ 已跑完", lang: lang)
            case .idle: prefix = L10n.tr("Idle", "待命", lang: lang)
            }
            return shortAgent.map { "\(prefix) · \($0)" } ?? prefix
        case .pausedLoop:
            let base = L10n.tr("Paused", "已暂停", lang: lang)
            return shortAgent.map { "\(base) · \($0)" } ?? base
        case .failedKnot:
            let base = L10n.tr("Failed", "失败", lang: lang)
            return shortAgent.map { "\(base) · \($0)" } ?? base
        case .accentTie:
            let base = L10n.tr("Red Thread", "高优", lang: lang)
            return shortAgent.map { "\(base) · \($0)" } ?? base
        case .openLoop:
            let base = L10n.tr("Pending", "待办", lang: lang)
            return shortAgent.map { "\(base) · \($0)" } ?? base
        }
    }

    static func detailHeaderStatusText(for task: KnottyTask, meta: TaskVisualMeta, lang: AppLanguage = .en) -> String {
        let shortAgent = compactAgentDisplayLabel(meta.agentLabel)
        if task.visualState == .activeWeave {
            let activity = effectiveDisplayActivity(for: task)
            let prefix = agentActivityPillLabel(activity, language: lang)
            return shortAgent.map { "\(prefix) · \($0)" } ?? prefix
        }
        return conciseStatusText(for: task, meta: meta, lang: lang)
    }

    static func statusForegroundColor(for task: KnottyTask, palette: KnottyPalette) -> Color {
        switch task.visualState {
        case .tightKnot: return palette.textMuted
        case .activeWeave: return activityForegroundColor(for: effectiveDisplayActivity(for: task), palette: palette)
        case .pausedLoop: return palette.amber
        case .failedKnot: return palette.crimson
        case .accentTie: return palette.coralRed
        case .openLoop: return palette.textSecondary
        }
    }

    static func metadataDot(palette: KnottyPalette) -> some View {
        Text("·")
            .font(.system(size: 11, weight: .medium))
            .foregroundStyle(palette.textMuted.opacity(0.65))
            .fixedSize()
    }

    static func workflowMicroTag(_ workflow: String, palette: KnottyPalette) -> some View {
        let isSignature = (workflow == "/swarm" || workflow == "/goal")
        let tint = isSignature ? palette.coralRed : palette.indigo
        return Text(workflow)
            .font(.system(size: 10, weight: .semibold, design: .monospaced))
            .foregroundStyle(tint)
            .lineLimit(1)
            .padding(.horizontal, 4.5)
            .padding(.vertical, 1)
            .background(
                RoundedRectangle(cornerRadius: 4, style: .continuous)
                    .fill(tint.opacity(palette.isDark ? 0.16 : 0.09))
            )
            .fixedSize()
    }

    static func highPriorityMicroTag(palette: KnottyPalette, lang: AppLanguage = .en) -> some View {
        HStack(spacing: 2.5) {
            Image(systemName: "flame.fill")
                .font(.system(size: 8.2, weight: .semibold))
            Text(L10n.tr("Red Thread", "红绳", lang: lang))
                .font(.system(size: 9.6, weight: .semibold))
                .lineLimit(1)
        }
        .foregroundStyle(palette.coralRed)
        .padding(.horizontal, 5)
        .padding(.vertical, 1)
        .background(
            RoundedRectangle(cornerRadius: 4, style: .continuous)
                .fill(palette.coralRed.opacity(palette.isDark ? 0.20 : 0.12))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 4, style: .continuous)
                .strokeBorder(palette.coralRed.opacity(palette.isDark ? 0.34 : 0.24), lineWidth: 0.55)
        )
        .fixedSize()
        .help(L10n.tr("Marked as Red Thread high priority", "已标记为红绳高优任务", lang: lang))
    }

    static func resumeMicroTag(sessionId: String, palette: KnottyPalette, lang: AppLanguage = .en) -> some View {
        let short = shortSessionId(sessionId) ?? String(sessionId.prefix(8))
        return HStack(spacing: 2.5) {
            Image(systemName: "link")
                .font(.system(size: 8.2, weight: .semibold))
            Text(short)
                .font(.system(size: 9.6, weight: .medium, design: .monospaced))
                .lineLimit(1)
        }
        .foregroundStyle(tealTextColor(palette: palette))
        .padding(.horizontal, 4.5)
        .padding(.vertical, 1)
        .background(
            RoundedRectangle(cornerRadius: 4, style: .continuous)
                .fill(Color(hex: "#14B8A6").opacity(palette.isDark ? 0.16 : 0.09))
        )
        .fixedSize()
        .help(L10n.tr("Bound session ID: \(sessionId)", "已记忆会话 ID: \(sessionId)", lang: lang))
    }

    @MainActor
    static func focusAgent(
        for task: KnottyTask,
        store: KnottyStore,
        uiState: KnottyUIState,
        onToast: ((String, TimeInterval) -> Void)? = nil
    ) {
        let lang = store.language
        let latestRun = store.latestRun(for: task.id)
        let hasTmuxWindow = latestRun?.tmuxWindowId != nil
        let isAntigravityMcp = isAntigravityMcpTask(task, connectedAgents: store.connectedAgents)
        let emitToast: (String, TimeInterval) -> Void = onToast ?? { msg, dur in
            uiState.showToast(msg, duration: dur)
        }

        if hasTmuxWindow || isAntigravityMcp {
            Task {
                if let res = await store.focusTask(task) {
                    let fallbackMsg: String = {
                        if res.mechanism == TaskFocusMechanism.antigravity.rawValue {
                            return L10n.tr("Focused Antigravity Desktop", "已聚焦 Antigravity 桌面端", lang: lang)
                        }
                        let winLabel = latestRun?.tmuxWindowName ?? res.windowId ?? "tmux"
                        let appLabel: String = {
                            switch res.parsedMechanism {
                            case .iterm2: return "iTerm2"
                            case .terminal: return "Terminal"
                            case .antigravity: return "Antigravity"
                            case .tmux, .none: return "tmux"
                            }
                        }()
                        return L10n.tr(
                            "Opened tmux window in \(appLabel) · \(winLabel)",
                            "已在 \(appLabel) 切入窗口 · \(winLabel)",
                            lang: lang
                        )
                    }()
                    let toastText = (res.message?.isEmpty == false) ? res.message! : fallbackMsg
                    emitToast(toastText, 2.5)
                }
            }
            return
        }

        if task.status == .completed {
            emitToast(
                L10n.tr(
                    "This task is completed with no open agent window",
                    "该任务已完成，暂无打开的 Agent 窗口",
                    lang: lang
                ),
                2.1
            )
        } else {
            emitToast(
                L10n.tr(
                    "Task not started yet — click Dispatch to run in a tmux window",
                    "该任务尚未启动，点击「派发」即可在 tmux 子窗口运行",
                    lang: lang
                ),
                2.8
            )
        }
    }
}

// MARK: - Shared Knot Status Toggle Circle

struct TaskStatusCircleButton: View {
    let task: KnottyTask
    @ObservedObject var store: KnottyStore
    @ObservedObject var uiState: KnottyUIState
    let palette: KnottyPalette
    var size: CGFloat = 19

    private var isCompleted: Bool { task.status == .completed }

    var body: some View {
        let iconScale = size / 19.0
        Button {
            uiState.triggerTieCinch(taskId: task.id)
            Task {
                await store.toggleTaskCompleted(task)
            }
        } label: {
            ZStack {
                switch task.visualState {
                case .tightKnot:
                    Circle()
                        .fill(palette.navyKnot)
                        .frame(width: size, height: size)
                    Image(systemName: "checkmark")
                        .font(.system(size: 9.5 * iconScale, weight: .bold))
                        .foregroundStyle(Color.white)

                case .activeWeave:
                    let activity = effectiveDisplayActivity(for: task)
                    let tint = TaskPresentation.activityForegroundColor(for: activity, palette: palette)
                    Circle()
                        .fill(tint.opacity(activity == .idle ? 0.09 : 0.15))
                        .frame(width: size, height: size)
                    Circle()
                        .strokeBorder(tint, lineWidth: 1.6)
                        .frame(width: size, height: size)
                    switch activity {
                    case .working:
                        Image(systemName: "sparkle")
                            .font(.system(size: 9 * iconScale, weight: .bold))
                            .foregroundStyle(tint)
                    case .needsInput:
                        Image(systemName: "questionmark")
                            .font(.system(size: 9.2 * iconScale, weight: .heavy))
                            .foregroundStyle(tint)
                    case .turnCompleted:
                        Image(systemName: "checkmark")
                            .font(.system(size: 9.0 * iconScale, weight: .bold))
                            .foregroundStyle(tint)
                    case .idle:
                        Circle()
                            .fill(tint.opacity(0.65))
                            .frame(width: 4.5 * iconScale, height: 4.5 * iconScale)
                    }

                case .pausedLoop:
                    Circle()
                        .fill(palette.amber.opacity(0.15))
                        .frame(width: size, height: size)
                    Circle()
                        .strokeBorder(palette.amber, lineWidth: 1.5)
                        .frame(width: size, height: size)
                    Image(systemName: "pause.fill")
                        .font(.system(size: 8.5 * iconScale, weight: .bold))
                        .foregroundStyle(palette.amber)

                case .failedKnot:
                    Circle()
                        .fill(palette.crimson.opacity(0.14))
                        .frame(width: size, height: size)
                    Circle()
                        .strokeBorder(palette.crimson, lineWidth: 1.5)
                        .frame(width: size, height: size)
                    Image(systemName: "exclamationmark")
                        .font(.system(size: 9.5 * iconScale, weight: .bold))
                        .foregroundStyle(palette.crimson)

                case .accentTie:
                    Circle()
                        .fill(palette.coralRed.opacity(0.08))
                        .frame(width: size, height: size)
                    Circle()
                        .strokeBorder(palette.coralRed, lineWidth: 1.6)
                        .frame(width: size, height: size)

                case .openLoop:
                    Circle()
                        .strokeBorder(palette.textMuted.opacity(0.55), lineWidth: 1.4)
                        .frame(width: size, height: size)
                }
            }
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .help(
            isCompleted
                ? L10n.tr("Untie knot and return to active", "解开死结，恢复待办", lang: store.language)
                : L10n.tr("Complete task and tie tight knot", "完成任务并收紧死结", lang: store.language)
        )
    }
}

// MARK: - Calm Action Controls (Unified Neutral Ghost + Soft Primary Tint)

enum CalmActionTone {
    case primaryTint(Color)
    case activeToggle(Color)
    case neutral(hoverTint: Color)
}

struct CalmActionPill: View {
    let title: String
    let icon: String
    let tone: CalmActionTone
    var compact: Bool = false
    let palette: KnottyPalette
    let action: () -> Void

    @LocalState private var isHovered: Bool = false

    private var foregroundColor: Color {
        switch tone {
        case .primaryTint(let tint), .activeToggle(let tint):
            return tint
        case .neutral(let hoverTint):
            return isHovered ? hoverTint : palette.textSecondary
        }
    }

    private var fillColor: Color {
        switch tone {
        case .primaryTint(let tint):
            return tint.opacity(isHovered ? (palette.isDark ? 0.28 : 0.19) : (palette.isDark ? 0.18 : 0.12))
        case .activeToggle(let tint):
            return tint.opacity(isHovered ? (palette.isDark ? 0.24 : 0.16) : (palette.isDark ? 0.16 : 0.10))
        case .neutral(let hoverTint):
            if isHovered {
                return hoverTint.opacity(palette.isDark ? 0.16 : 0.10)
            }
            return palette.isDark
                ? Color.white.opacity(0.055)
                : Color(hex: "#1F2636").opacity(0.04)
        }
    }

    private var borderColor: Color {
        switch tone {
        case .primaryTint(let tint):
            return tint.opacity(isHovered ? 0.42 : 0.26)
        case .activeToggle(let tint):
            return tint.opacity(isHovered ? 0.38 : 0.22)
        case .neutral(let hoverTint):
            if isHovered {
                return hoverTint.opacity(0.26)
            }
            return palette.isDark
                ? Color.white.opacity(0.09)
                : Color(hex: "#1F2636").opacity(0.075)
        }
    }

    var body: some View {
        Button(action: action) {
            HStack(spacing: compact ? 2.5 : 3.5) {
                Image(systemName: icon)
                    .font(.system(size: compact ? 8 : 8.5, weight: .semibold))
                Text(title)
                    .font(.system(size: compact ? 9.8 : 10.4, weight: .medium))
            }
            .foregroundStyle(foregroundColor)
            .padding(.horizontal, compact ? 6.5 : 8.5)
            .padding(.vertical, compact ? 2.5 : 4.5)
            .background(
                RoundedRectangle(cornerRadius: 6.5, style: .continuous)
                    .fill(fillColor)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 6.5, style: .continuous)
                    .strokeBorder(borderColor, lineWidth: 0.6)
            )
            .contentShape(RoundedRectangle(cornerRadius: 6.5, style: .continuous))
        }
        .buttonStyle(.plain)
        .fixedSize()
        .onHover { hovering in
            withAnimation(.easeOut(duration: 0.12)) {
                isHovered = hovering
            }
        }
    }
}

struct CalmIconButton: View {
    let icon: String
    let hoverTint: Color
    let palette: KnottyPalette
    var isActive: Bool = false
    let action: () -> Void

    @LocalState private var isHovered: Bool = false

    var body: some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 10.8, weight: .medium))
                .foregroundStyle((isHovered || isActive) ? hoverTint : palette.textMuted)
                .frame(width: 24, height: 22)
                .background(
                    RoundedRectangle(cornerRadius: 6, style: .continuous)
                        .fill(
                            (isHovered || isActive)
                                ? hoverTint.opacity(palette.isDark ? 0.18 : 0.10)
                                : Color.clear
                        )
                )
                .contentShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
        }
        .buttonStyle(.plain)
        .onHover { hovering in
            withAnimation(.easeOut(duration: 0.12)) {
                isHovered = hovering
            }
        }
    }
}
