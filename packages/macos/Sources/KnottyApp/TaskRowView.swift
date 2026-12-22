import AppKit
import KnottyCore
import SwiftUI

/// Surface 3 — Compact, ultra-scannable task row inside the Task Hub / Overview window.
/// Zero inline expanded details or terminals! Clicking any row immediately opens (or raises)
/// THAT task's own independent `TaskDetailPanel` window (Surface 2).
struct TaskRowView: View {
    let task: KnottyTask
    @ObservedObject var store: KnottyStore
    @ObservedObject var uiState: KnottyUIState
    let palette: KnottyPalette

    @LocalState private var isHovered: Bool = false

    private var meta: TaskVisualMeta {
        store.visualMeta(for: task)
    }

    private var isCompleted: Bool { task.status == .completed }
    private var isLiveRun: Bool { task.status == .inProgress || task.status == .paused }
    private var displayActivity: AgentActivityState { effectiveDisplayActivity(for: task) }
    private var isWindowOpen: Bool { uiState.openTaskWindowIds.contains(task.id) }
    private var hasTmuxWindow: Bool { store.latestRun(for: task.id)?.tmuxWindowId != nil }

    private var activityDetailPreview: String? {
        guard task.status == .inProgress,
              displayActivity == .needsInput || displayActivity == .turnCompleted,
              let trimmed = task.agentActivityDetail?.trimmingCharacters(in: .whitespacesAndNewlines),
              !trimmed.isEmpty
        else {
            return nil
        }
        return trimmed
    }

    private var lang: AppLanguage { store.language }

    private var inlineOptionsSummary: InlineAgentOptionsSummary {
        formatInlineAgentOptionsSummary(
            task.agentOptions,
            spec: store.capabilitySpec(for: task.agentTarget),
            language: lang
        )
    }

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            TaskStatusCircleButton(
                task: task,
                store: store,
                uiState: uiState,
                palette: palette,
                size: 19
            )

            // Main clickable area opens or raises THIS task's independent TaskDetailPanel window
            Button {
                uiState.openTaskWindow(taskId: task.id)
            } label: {
                VStack(alignment: .leading, spacing: 3.5) {
                    Text(task.title)
                        .font(.system(size: isCompleted ? 14 : 15, weight: isCompleted ? .medium : .semibold))
                        .tracking(isCompleted ? 0 : -0.15)
                        .foregroundStyle(isCompleted ? palette.textMuted : palette.textPrimary)
                        .strikethrough(isCompleted, color: palette.textMuted.opacity(0.75))
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)

                    metadataLine

                    if let preview = activityDetailPreview {
                        let isAsking = (displayActivity == .needsInput)
                        let previewColor = isAsking
                            ? TaskPresentation.amberAttentionColor(palette: palette)
                            : palette.textSecondary
                        HStack(spacing: 4) {
                            Image(systemName: isAsking ? "questionmark.circle.fill" : "checkmark.circle.fill")
                                .font(.system(size: 9.2, weight: .semibold))
                                .foregroundStyle(
                                    isAsking
                                        ? TaskPresentation.amberAttentionColor(palette: palette)
                                        : TaskPresentation.emeraldTextColor(palette: palette)
                                )
                            Text(preview)
                                .font(.system(size: 10.8, weight: isAsking ? .medium : .regular))
                                .foregroundStyle(previewColor)
                                .lineLimit(1)
                                .truncationMode(.tail)
                        }
                        .help(preview)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            // Right-side indicators: subtle "Open" pill + open independent window icon
            HStack(spacing: 5) {
                if isWindowOpen {
                    Button {
                        uiState.openTaskWindow(taskId: task.id)
                    } label: {
                        HStack(spacing: 3) {
                            Circle()
                                .fill(palette.indigo)
                                .frame(width: 5, height: 5)
                            Text(L10n.tr("Open", "已开窗", lang: lang))
                                .font(.system(size: 9.5, weight: .semibold))
                        }
                        .foregroundStyle(palette.indigo)
                        .padding(.horizontal, 6.5)
                        .padding(.vertical, 2.5)
                        .background(
                            Capsule(style: .continuous)
                                .fill(palette.indigo.opacity(palette.isDark ? 0.22 : 0.12))
                        )
                        .overlay(
                            Capsule(style: .continuous)
                                .strokeBorder(palette.indigo.opacity(0.28), lineWidth: 0.6)
                        )
                    }
                    .buttonStyle(.plain)
                    .fixedSize()
                    .help(L10n.tr("Bring this task's window to front", "点击置前显示此任务的独立窗口", lang: lang))
                }

                CalmIconButton(
                    icon: isWindowOpen ? "macwindow" : "arrow.up.forward.square",
                    hoverTint: palette.indigo,
                    palette: palette,
                    isActive: isWindowOpen
                ) {
                    uiState.openTaskWindow(taskId: task.id)
                }
                .help(
                    isWindowOpen
                        ? L10n.tr("Bring this task's window to front", "置前显示此任务的独立窗口", lang: lang)
                        : L10n.tr("Open in independent window", "在独立窗口中打开此任务", lang: lang)
                )
            }
        }
        .padding(.horizontal, 11.5)
        .padding(.vertical, isCompleted ? 8.5 : 10)
        .background(
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .fill(rowBackgroundFill)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .strokeBorder(rowBorderColor, lineWidth: isWindowOpen ? 0.95 : 0.7)
        )
        .onHover { hovering in
            withAnimation(.easeOut(duration: 0.14)) {
                isHovered = hovering
            }
        }
    }

    private var rowBackgroundFill: Color {
        if isWindowOpen {
            return palette.indigo.opacity(palette.isDark ? 0.14 : 0.075)
        }
        if task.status == .inProgress {
            switch displayActivity {
            case .needsInput:
                return TaskPresentation.amberAttentionColor(palette: palette)
                    .opacity(palette.isDark ? 0.13 : 0.068)
            case .turnCompleted:
                return palette.emerald.opacity(palette.isDark ? 0.11 : 0.055)
            case .working:
                return palette.activeRowTint
            case .idle:
                break
            }
        }
        if isLiveRun {
            return palette.activeRowTint
        }
        if isHovered {
            return palette.hoverRowTint
        }
        return palette.subcardBackground.opacity(isCompleted ? 0.42 : 0.64)
    }

    private var rowBorderColor: Color {
        if isWindowOpen {
            return palette.indigo.opacity(palette.isDark ? 0.42 : 0.30)
        }
        if task.status == .inProgress {
            switch displayActivity {
            case .needsInput:
                return TaskPresentation.amberAttentionColor(palette: palette)
                    .opacity(palette.isDark ? 0.38 : 0.28)
            case .turnCompleted:
                return palette.emerald.opacity(palette.isDark ? 0.32 : 0.22)
            case .working:
                return palette.indigo.opacity(palette.isDark ? 0.24 : 0.16)
            case .idle:
                break
            }
        }
        if isLiveRun {
            return palette.indigo.opacity(palette.isDark ? 0.24 : 0.16)
        }
        return palette.divider.opacity(isHovered ? 0.95 : 0.65)
    }

    // MARK: - Single Quiet 11pt Metadata Line

    private var metadataLine: some View {
        let opts = inlineOptionsSummary
        let resumeId = task.resumeSessionId?.trimmingCharacters(in: .whitespacesAndNewlines)
        let hasResume = (resumeId?.isEmpty == false)
        let statusText = TaskPresentation.conciseStatusText(for: task, meta: meta, lang: lang)
        let statusColor = TaskPresentation.statusForegroundColor(for: task, palette: palette)
        let statusWeight: Font.Weight = {
            if task.visualState == .activeWeave {
                return displayActivity == .idle ? .medium : .semibold
            }
            return (isLiveRun || task.visualState == .accentTie || task.visualState == .failedKnot)
                ? .semibold
                : .medium
        }()

        return HStack(spacing: 4.5) {
            Text(statusText)
                .font(.system(size: 11, weight: statusWeight))
                .foregroundStyle(statusColor)
                .lineLimit(1)
                .fixedSize(horizontal: true, vertical: false)
                .layoutPriority(3.0)

            if shouldShowInlineRedThreadBadge(for: task) {
                TaskPresentation.highPriorityMicroTag(palette: palette, lang: lang)
                    .layoutPriority(2.8)
            }

            TaskPresentation.metadataDot(palette: palette)

            HStack(spacing: 3) {
                Image(systemName: "folder")
                    .font(.system(size: 9, weight: .medium))
                    .foregroundStyle(palette.textMuted)
                Text(TaskPresentation.compactDirLabel(workingDir: task.workingDir, maxLength: 18, lang: lang))
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(palette.textSecondary)
                    .lineLimit(1)
            }
            .fixedSize(horizontal: true, vertical: false)
            .layoutPriority(2.4)

            if hasTmuxWindow {
                TaskPresentation.metadataDot(palette: palette)
                Text("tmux")
                    .font(.system(size: 9.4, weight: .semibold, design: .monospaced))
                    .foregroundStyle(TaskPresentation.emeraldTextColor(palette: palette))
                    .padding(.horizontal, 4.5)
                    .padding(.vertical, 1)
                    .background(
                        RoundedRectangle(cornerRadius: 4, style: .continuous)
                            .fill(palette.emerald.opacity(palette.isDark ? 0.16 : 0.09))
                    )
                    .fixedSize()
                    .layoutPriority(2.1)
            }

            if let resumeId, hasResume {
                TaskPresentation.metadataDot(palette: palette)
                TaskPresentation.resumeMicroTag(sessionId: resumeId, palette: palette, lang: lang)
                    .layoutPriority(1.9)
            }

            if let workflow = opts.workflow {
                TaskPresentation.metadataDot(palette: palette)
                TaskPresentation.workflowMicroTag(workflow, palette: palette)
                    .layoutPriority(1.5)
            }

            if let progress = task.progress, !isCompleted {
                let progressTint: Color = {
                    if task.status == .paused || displayActivity == .needsInput {
                        return TaskPresentation.amberAttentionColor(palette: palette)
                    }
                    if displayActivity == .turnCompleted {
                        return TaskPresentation.emeraldTextColor(palette: palette)
                    }
                    return palette.indigo
                }()
                TaskPresentation.metadataDot(palette: palette)
                Text("\(Int(progress.rounded()))%")
                    .font(.system(size: 10, weight: .semibold, design: .monospaced))
                    .foregroundStyle(progressTint)
                    .fixedSize()
                    .layoutPriority(1.7)
            }

            Spacer(minLength: 0)
        }
        .opacity(isCompleted ? 0.78 : 1.0)
    }
}
