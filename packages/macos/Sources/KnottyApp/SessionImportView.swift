import AppKit
import KnottyCore
import SwiftUI

/// Overlay drawer inside the expanded Knotty card for discovering local historical sessions
/// from Antigravity (`agy`), OpenAI Codex, and Claude Code and importing them into Knotty knots
/// (with optional 1-click resume in an embedded tmux terminal).
struct SessionImportView: View {
    @ObservedObject var store: KnottyStore
    @ObservedObject var uiState: KnottyUIState
    let palette: KnottyPalette

    @LocalState private var selectedProfile: String = "all"
    @LocalState private var searchQuery: String = ""
    @LocalState private var fallbackWorkingDir: String = ""
    @LocalState private var showFallbackDirPopover: Bool = false
    @LocalState private var perSessionWorkingDirs: [String: String] = [:]
    @LocalState private var instructionDrafts: [String: String] = [:]
    @LocalState private var expandedInstructionIds: Set<String> = []
    @LocalState private var importingSessionId: String? = nil
    @LocalState private var searchDebounceTask: Task<Void, Never>? = nil

    private struct ProfileFilterOption: Identifiable {
        let id: String
        let label: String
    }

    private var lang: AppLanguage {
        store.language
    }

    private var filterOptions: [ProfileFilterOption] {
        [
            ProfileFilterOption(id: "all", label: L10n.tr("All", "全部", lang: lang)),
            ProfileFilterOption(id: "antigravity", label: "Antigravity"),
            ProfileFilterOption(id: "codex", label: "Codex"),
            ProfileFilterOption(id: "claude", label: "Claude"),
        ]
    }

    private var effectiveFallbackDir: String? {
        let manual = fallbackWorkingDir.trimmingCharacters(in: .whitespacesAndNewlines)
        if !manual.isEmpty { return manual }
        let defaultDir = store.settings.defaultWorkingDir.trimmingCharacters(in: .whitespacesAndNewlines)
        if !defaultDir.isEmpty { return defaultDir }
        if let firstWs = store.workspaces.first?.path.trimmingCharacters(in: .whitespacesAndNewlines),
           !firstWs.isEmpty
        {
            return firstWs
        }
        return nil
    }

    private var filteredSessions: [ExternalAgentSession] {
        let profileFilter = selectedProfile.lowercased()
        let needle = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()

        return store.externalSessions.filter { session in
            if profileFilter != "all" && session.profileId.lowercased() != profileFilter {
                return false
            }
            guard !needle.isEmpty else { return true }
            return session.title.lowercased().contains(needle)
                || (session.preview?.lowercased().contains(needle) ?? false)
                || (session.workingDir?.lowercased().contains(needle) ?? false)
                || session.id.lowercased().contains(needle)
                || session.agentName.lowercased().contains(needle)
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            // Top Bar: Back + Title + Count + Refresh
            HStack(spacing: 8) {
                Button {
                    uiState.closeOverlay()
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(palette.textSecondary)
                        .frame(width: 26, height: 26)
                        .background(Circle().fill(palette.chipBackground))
                }
                .buttonStyle(.plain)
                .help(L10n.tr("Back to task list", "返回任务列表", lang: lang))

                HStack(spacing: 6) {
                    Image(systemName: "clock.arrow.circlepath")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(palette.indigo)

                    Text(L10n.tr("Import Sessions", "导入历史对话", lang: lang))
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(palette.textPrimary)

                    Text(
                        L10n.tr(
                            "\(filteredSessions.count)",
                            "\(filteredSessions.count) 条",
                            lang: lang
                        )
                    )
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(palette.textSecondary)
                    .monospacedDigit()
                    .padding(.horizontal, 6.5)
                    .padding(.vertical, 2)
                    .background(
                        Capsule(style: .continuous)
                            .fill(palette.chipBackground)
                    )
                }

                Spacer(minLength: 4)

                Button {
                    triggerRefresh()
                } label: {
                    HStack(spacing: 4) {
                        if store.isLoadingExternalSessions {
                            ProgressView()
                                .controlSize(.mini)
                                .scaleEffect(0.72)
                        } else {
                            Image(systemName: "arrow.clockwise")
                                .font(.system(size: 10.5, weight: .semibold))
                        }
                        Text(L10n.tr("Refresh", "刷新", lang: lang))
                            .font(.system(size: 10.5, weight: .semibold))
                    }
                    .foregroundStyle(palette.textSecondary)
                    .padding(.horizontal, 8.5)
                    .padding(.vertical, 4.5)
                    .background(
                        Capsule(style: .continuous)
                            .fill(palette.chipBackground)
                    )
                }
                .buttonStyle(.plain)
                .disabled(store.isLoadingExternalSessions)
                .help(L10n.tr("Rescan local Antigravity / Codex / Claude sessions", "重新扫描 Antigravity / Codex / Claude 本机历史对话", lang: lang))
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)

            Divider().overlay(palette.divider)

            // Filter Pills + Search Input + Fallback Working Directory Bar
            VStack(alignment: .leading, spacing: 7) {
                HStack(spacing: 6) {
                    HStack(spacing: 4) {
                        ForEach(filterOptions) { option in
                            let selected = (selectedProfile == option.id)
                            Button {
                                guard selectedProfile != option.id else { return }
                                selectedProfile = option.id
                                triggerRefresh()
                            } label: {
                                Text(option.label)
                                    .font(.system(size: 10.5, weight: selected ? .semibold : .medium))
                                    .foregroundStyle(selected ? Color.white : palette.textSecondary)
                                    .padding(.horizontal, 8.5)
                                    .padding(.vertical, 4)
                                    .background(
                                        Capsule(style: .continuous)
                                            .fill(selected ? filterTint(for: option.id) : palette.chipBackground)
                                    )
                            }
                            .buttonStyle(.plain)
                            .fixedSize()
                        }
                    }

                    Spacer(minLength: 4)

                    // Search Field
                    HStack(spacing: 5) {
                        Image(systemName: "magnifyingglass")
                            .font(.system(size: 10.5, weight: .medium))
                            .foregroundStyle(palette.textMuted)

                        TextField(
                            L10n.tr("Search title, folder, or ID...", "搜索对话标题、目录或 ID...", lang: lang),
                            text: $searchQuery
                        )
                        .textFieldStyle(.plain)
                        .font(.system(size: 11))
                        .foregroundStyle(palette.textPrimary)
                        .onSubmit {
                            triggerRefresh()
                        }

                        if !searchQuery.isEmpty {
                            Button {
                                searchQuery = ""
                                triggerRefresh()
                            } label: {
                                Image(systemName: "xmark.circle.fill")
                                    .font(.system(size: 10.5))
                                    .foregroundStyle(palette.textMuted)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4.5)
                    .frame(minWidth: 160)
                    .background(
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .fill(palette.inputBackground)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .strokeBorder(palette.inputBorder, lineWidth: 0.7)
                    )
                }

                // Fallback WorkingDir Chip Bar (especially helpful for Antigravity sessions whose cwd is nil)
                HStack(spacing: 6) {
                    Text(L10n.tr("Fallback Folder", "默认导入目录", lang: lang))
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(palette.textSecondary)

                    Button {
                        showFallbackDirPopover.toggle()
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "folder.fill")
                                .font(.system(size: 9))
                                .foregroundStyle(palette.indigo.opacity(0.85))
                            Text(effectiveFallbackDir.map { formatDirBasename($0) } ?? L10n.tr("Choose Folder", "选择目录", lang: lang))
                                .font(.system(size: 10, weight: .medium))
                                .foregroundStyle(palette.textPrimary)
                                .lineLimit(1)
                            Image(systemName: "chevron.down")
                                .font(.system(size: 8, weight: .semibold))
                                .foregroundStyle(palette.textMuted)
                        }
                        .padding(.horizontal, 7.5)
                        .padding(.vertical, 3)
                        .background(
                            Capsule(style: .continuous)
                                .fill(palette.chipBackground)
                        )
                        .overlay(
                            Capsule(style: .continuous)
                                .strokeBorder(palette.chipBorder, lineWidth: 0.6)
                        )
                    }
                    .buttonStyle(.plain)
                    .popover(isPresented: $showFallbackDirPopover, arrowEdge: .bottom) {
                        fallbackDirPopover
                    }
                    .help(
                        effectiveFallbackDir.map {
                            L10n.tr("Fallback directory for sessions without cwd: \($0)", "无目录会话默认使用: \($0)", lang: lang)
                        } ?? L10n.tr("Select fallback working directory", "选择默认工作目录", lang: lang)
                    )

                    Text(L10n.tr("Used for sessions without a saved folder", "Antigravity 等未记录目录的会话将沿用此目录", lang: lang))
                        .font(.system(size: 9.8))
                        .foregroundStyle(palette.textMuted)
                        .lineLimit(1)

                    Spacer(minLength: 0)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)

            Divider().overlay(palette.divider)

            // Session List
            if store.isLoadingExternalSessions && filteredSessions.isEmpty {
                VStack(spacing: 10) {
                    ProgressView()
                        .controlSize(.small)
                    Text(L10n.tr("Scanning local Antigravity / Codex / Claude sessions...", "正在扫描 Antigravity / Codex / Claude 本机历史对话...", lang: lang))
                        .font(.system(size: 11.5))
                        .foregroundStyle(palette.textSecondary)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .padding(.vertical, 48)
            } else if filteredSessions.isEmpty {
                VStack(spacing: 8) {
                    Image(systemName: "tray")
                        .font(.system(size: 22))
                        .foregroundStyle(palette.textMuted)
                    Text(L10n.tr("No matching sessions found", "未找到匹配的历史对话", lang: lang))
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(palette.textPrimary)
                    Text(L10n.tr("Try switching agent filters, clearing search, or rescanning local sessions.", "可尝试切换 Agent 筛选、清空搜索词，或点击重新扫描本地对话记录。", lang: lang))
                        .font(.system(size: 10.8))
                        .foregroundStyle(palette.textSecondary)
                        .multilineTextAlignment(.center)
                    Button(L10n.tr("Rescan", "重新扫描", lang: lang)) {
                        triggerRefresh()
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
                    .tint(palette.indigo)
                    .padding(.top, 2)
                }
                .frame(maxWidth: .infinity)
                .padding(.horizontal, 24)
                .padding(.vertical, 44)
            } else {
                ScrollView(.vertical, showsIndicators: true) {
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(filteredSessions) { session in
                            sessionCard(session)
                        }
                    }
                    .padding(12)
                }
            }
        }
        .onAppear {
            if fallbackWorkingDir.isEmpty {
                let defaultDir = store.settings.defaultWorkingDir.trimmingCharacters(in: .whitespacesAndNewlines)
                if !defaultDir.isEmpty {
                    fallbackWorkingDir = defaultDir
                } else if let wsPath = store.workspaces.first?.path {
                    fallbackWorkingDir = wsPath
                }
            }
            if !uiState.isSnapshotMode {
                triggerRefresh()
            }
        }
        .onChange(of: searchQuery) { _, _ in
            guard !uiState.isSnapshotMode else { return }
            searchDebounceTask?.cancel()
            searchDebounceTask = Task {
                try? await Task.sleep(nanoseconds: 220_000_000)
                guard !Task.isCancelled else { return }
                await store.refreshExternalSessions(
                    profileId: selectedProfile,
                    query: searchQuery,
                    limit: 50
                )
            }
        }
        .onDisappear {
            searchDebounceTask?.cancel()
            searchDebounceTask = nil
        }
    }

    // MARK: - Session Card

    private func sessionCard(_ session: ExternalAgentSession) -> some View {
        let importedTaskId = resolvedImportedTaskId(for: session)
        let isImporting = (importingSessionId == session.id)
        let isInstructionExpanded = expandedInstructionIds.contains(session.id)
        let resolvedDir = resolvedWorkingDir(for: session)
        let usesFallbackDir = (session.workingDir?.isEmpty != false)
            && (perSessionWorkingDirs[session.id]?.isEmpty != false)
            && (resolvedDir != nil)
        let badgeMeta = agentBadgeStyle(for: session)

        return VStack(alignment: .leading, spacing: 6.5) {
            // Top Metadata Row: Agent pill + Active dot + Size + Short ID + Relative Time
            HStack(spacing: 5) {
                HStack(spacing: 3.5) {
                    Circle()
                        .fill(badgeMeta.tint)
                        .frame(width: 5.5, height: 5.5)
                    Text(badgeMeta.label)
                        .font(.system(size: 9.8, weight: .semibold))
                }
                .foregroundStyle(badgeMeta.tint)
                .padding(.horizontal, 6.5)
                .padding(.vertical, 2)
                .background(
                    Capsule(style: .continuous)
                        .fill(badgeMeta.tint.opacity(0.12))
                )
                .overlay(
                    Capsule(style: .continuous)
                        .strokeBorder(badgeMeta.tint.opacity(0.24), lineWidth: 0.55)
                )
                .fixedSize()

                if session.isActive {
                    HStack(spacing: 3) {
                        Circle()
                            .fill(palette.emerald)
                            .frame(width: 5.5, height: 5.5)
                        Text("Active")
                            .font(.system(size: 9.2, weight: .bold))
                    }
                    .foregroundStyle(palette.emerald)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(
                        Capsule(style: .continuous)
                            .fill(palette.emerald.opacity(0.13))
                    )
                    .fixedSize()
                }

                Spacer(minLength: 4)

                if let sizeText = session.sizeText, !sizeText.isEmpty {
                    Text(sizeText)
                        .font(.system(size: 9.2, weight: .medium, design: .monospaced))
                        .foregroundStyle(palette.textMuted)
                        .padding(.horizontal, 5.5)
                        .padding(.vertical, 1.5)
                        .background(
                            Capsule(style: .continuous)
                                .fill(palette.chipBackground)
                        )
                        .fixedSize()
                }

                Text(session.shortId)
                    .font(.system(size: 9.2, weight: .medium, design: .monospaced))
                    .foregroundStyle(palette.textMuted)
                    .fixedSize()

                let relTime = formatRelativeTime(session.updatedAt, language: lang)
                if !relTime.isEmpty {
                    Text("· \(relTime)")
                        .font(.system(size: 9.5, weight: .medium))
                        .foregroundStyle(palette.textMuted)
                        .fixedSize()
                }
            }

            // Title
            Text(session.title)
                .font(.system(size: 12.4, weight: .semibold))
                .foregroundStyle(palette.textPrimary)
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)

            // Optional 1-line Preview
            if let preview = session.preview?.trimmingCharacters(in: .whitespacesAndNewlines),
               !preview.isEmpty
            {
                Text(preview)
                    .font(.system(size: 10.6))
                    .foregroundStyle(palette.textSecondary)
                    .lineLimit(1)
                    .truncationMode(.tail)
            }

            // Bottom Row: WorkingDir Chip + Optional Instruction Toggle + Action Buttons
            HStack(spacing: 6) {
                // Working Directory Chip / Picker
                Button {
                    let initial = resolvedDir
                    let sid = session.id
                    DirectoryPicker.pickDirectory(initialPath: initial, lang: lang) { picked in
                        guard let picked, !picked.isEmpty else { return }
                        perSessionWorkingDirs[sid] = picked
                    }
                } label: {
                    HStack(spacing: 3.5) {
                        Image(systemName: resolvedDir == nil ? "folder.badge.plus" : "folder.fill")
                            .font(.system(size: 8.8))
                            .foregroundStyle(resolvedDir == nil ? palette.indigo : palette.linenStone)
                        if let resolvedDir {
                            let label = formatDirBasename(resolvedDir)
                            Text(
                                usesFallbackDir
                                    ? "\(label) (\(L10n.tr("default", "默认", lang: lang)))"
                                    : label
                            )
                            .font(.system(size: 9.8, weight: .medium))
                            .foregroundStyle(palette.textSecondary)
                            .lineLimit(1)
                        } else {
                            Text(L10n.tr("Choose Folder", "选择目录", lang: lang))
                                .font(.system(size: 9.8, weight: .semibold))
                                .foregroundStyle(palette.indigo)
                        }
                    }
                    .padding(.horizontal, 6.5)
                    .padding(.vertical, 3)
                    .background(
                        Capsule(style: .continuous)
                            .fill(palette.chipBackground)
                    )
                    .overlay(
                        Capsule(style: .continuous)
                            .strokeBorder(palette.chipBorder, lineWidth: 0.6)
                    )
                }
                .buttonStyle(.plain)
                .help(
                    resolvedDir.map {
                        L10n.tr("Working Directory: \($0) (click to change)", "工作目录: \($0)（点击更换）", lang: lang)
                    } ?? L10n.tr("Choose a working directory for this session", "点击为该会话选择工作目录", lang: lang)
                )

                // Toggle Optional Follow-Up Instruction Input
                if importedTaskId == nil {
                    Button {
                        withAnimation(.easeOut(duration: 0.14)) {
                            if isInstructionExpanded {
                                expandedInstructionIds.remove(session.id)
                            } else {
                                expandedInstructionIds.insert(session.id)
                            }
                        }
                    } label: {
                        HStack(spacing: 3) {
                            Image(systemName: "text.bubble")
                                .font(.system(size: 8.8, weight: .semibold))
                            Text(
                                isInstructionExpanded
                                    ? L10n.tr("Hide Prompt", "收起指令", lang: lang)
                                    : L10n.tr("Follow-Up", "后续指令", lang: lang)
                            )
                            .font(.system(size: 9.6, weight: .medium))
                        }
                        .foregroundStyle(
                            isInstructionExpanded || !(instructionDrafts[session.id]?.isEmpty ?? true)
                                ? palette.indigo
                                : palette.textSecondary
                        )
                        .padding(.horizontal, 6.5)
                        .padding(.vertical, 3)
                        .background(
                            Capsule(style: .continuous)
                                .fill(
                                    isInstructionExpanded
                                        ? palette.indigo.opacity(0.11)
                                        : palette.chipBackground
                                )
                        )
                    }
                    .buttonStyle(.plain)
                    .fixedSize()
                    .help(L10n.tr("Optional: attach a follow-up prompt when resuming", "可选：在续接此历史对话时附带一条新的后续指令", lang: lang))
                }

                Spacer(minLength: 4)

                // Import / Import & Resume / Already Imported Controls
                if let importedTaskId {
                    HStack(spacing: 5) {
                        HStack(spacing: 3) {
                            Image(systemName: "checkmark.circle.fill")
                                .font(.system(size: 9.5))
                            Text(L10n.tr("Imported", "已导入", lang: lang))
                                .font(.system(size: 10, weight: .semibold))
                        }
                        .foregroundStyle(palette.emerald)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 3.5)
                        .background(
                            Capsule(style: .continuous)
                                .fill(palette.emerald.opacity(0.12))
                        )
                        .fixedSize()

                        Button {
                            locateImportedTask(taskId: importedTaskId)
                        } label: {
                            HStack(spacing: 3) {
                                Image(systemName: "scope")
                                    .font(.system(size: 9.2, weight: .semibold))
                                Text(L10n.tr("Open", "定位", lang: lang))
                                    .font(.system(size: 10.2, weight: .semibold))
                            }
                            .foregroundStyle(palette.indigo)
                            .padding(.horizontal, 8.5)
                            .padding(.vertical, 4)
                            .background(
                                RoundedRectangle(cornerRadius: 7, style: .continuous)
                                    .fill(palette.indigo.opacity(0.12))
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 7, style: .continuous)
                                    .strokeBorder(palette.indigo.opacity(0.24), lineWidth: 0.6)
                            )
                        }
                        .buttonStyle(.plain)
                        .fixedSize()
                        .help(L10n.tr("Open this task's independent window", "返回任务列表并展开该任务控制台", lang: lang))
                    }
                } else {
                    HStack(spacing: 5) {
                        Button {
                            performImport(session: session, autoDispatch: false)
                        } label: {
                            HStack(spacing: 3.5) {
                                Image(systemName: "square.and.arrow.down")
                                    .font(.system(size: 9.2, weight: .semibold))
                                Text(L10n.tr("Import", "导入", lang: lang))
                                    .font(.system(size: 10.2, weight: .semibold))
                            }
                            .foregroundStyle(palette.textPrimary)
                            .padding(.horizontal, 8.5)
                            .padding(.vertical, 4.5)
                            .background(
                                RoundedRectangle(cornerRadius: 7, style: .continuous)
                                    .fill(palette.chipBackground)
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 7, style: .continuous)
                                    .strokeBorder(palette.chipBorder, lineWidth: 0.65)
                            )
                        }
                        .buttonStyle(.plain)
                        .disabled(isImporting)
                        .fixedSize()
                        .help(L10n.tr("Import as a pending knot bound to this session ID", "导入为待办结绳（关联此历史会话 ID，稍后可手动派发）", lang: lang))

                        Button {
                            performImport(session: session, autoDispatch: true)
                        } label: {
                            HStack(spacing: 3.5) {
                                if isImporting {
                                    ProgressView()
                                        .controlSize(.mini)
                                        .scaleEffect(0.7)
                                } else {
                                    Image(systemName: "play.fill")
                                        .font(.system(size: 8.8, weight: .semibold))
                                }
                                Text(L10n.tr("Import & Resume", "导入并继续", lang: lang))
                                    .font(.system(size: 10.2, weight: .semibold))
                            }
                            .foregroundStyle(Color.white)
                            .padding(.horizontal, 9.5)
                            .padding(.vertical, 4.5)
                            .background(
                                RoundedRectangle(cornerRadius: 7, style: .continuous)
                                    .fill(palette.indigo)
                            )
                        }
                        .buttonStyle(.plain)
                        .disabled(isImporting)
                        .fixedSize()
                        .help(L10n.tr("Import and immediately resume in an embedded tmux terminal", "导入为任务并立即在嵌入式 tmux 终端中续接该历史对话", lang: lang))
                    }
                }
            }

            // Expandable 1-Line Optional Follow-up Instruction Input
            if isInstructionExpanded && importedTaskId == nil {
                TextField(
                    L10n.tr(
                        "Optional follow-up prompt (leave blank to resume directly)...",
                        "附带后续指令 (可选，留空则直接打开原对话继续交互)...",
                        lang: lang
                    ),
                    text: Binding(
                        get: { instructionDrafts[session.id] ?? "" },
                        set: { instructionDrafts[session.id] = $0 }
                    )
                )
                .textFieldStyle(.plain)
                .font(.system(size: 11))
                .foregroundStyle(palette.textPrimary)
                .padding(.horizontal, 8)
                .padding(.vertical, 5.5)
                .background(
                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                        .fill(palette.inputBackground)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                        .strokeBorder(palette.indigo.opacity(0.28), lineWidth: 0.75)
                )
                .onSubmit {
                    performImport(session: session, autoDispatch: true)
                }
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
        .padding(10.5)
        .background(subcardShape)
    }

    // MARK: - Fallback WorkingDir Popover

    private var fallbackDirPopover: some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(L10n.tr("Choose Fallback Working Directory", "选择默认导入工作目录", lang: lang))
                .font(.system(size: 11.5, weight: .semibold))

            ForEach(store.workspaces) { ws in
                let isSelected = (effectiveFallbackDir == ws.path)
                Button {
                    fallbackWorkingDir = ws.path
                    showFallbackDirPopover = false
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
                showFallbackDirPopover = false
                let initial = effectiveFallbackDir
                DirectoryPicker.pickDirectory(initialPath: initial, lang: lang) { picked in
                    guard let picked, !picked.isEmpty else { return }
                    fallbackWorkingDir = picked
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
        .frame(width: 224)
    }

    // MARK: - Actions & Helpers

    private func triggerRefresh() {
        Task {
            await store.refreshExternalSessions(
                profileId: selectedProfile,
                query: searchQuery,
                limit: 50
            )
        }
    }

    private func resolvedWorkingDir(for session: ExternalAgentSession) -> String? {
        if let custom = perSessionWorkingDirs[session.id]?.trimmingCharacters(in: .whitespacesAndNewlines),
           !custom.isEmpty
        {
            return custom
        }
        if let nativeDir = session.workingDir?.trimmingCharacters(in: .whitespacesAndNewlines),
           !nativeDir.isEmpty
        {
            return nativeDir
        }
        return effectiveFallbackDir
    }

    private func resolvedImportedTaskId(for session: ExternalAgentSession) -> String? {
        if let explicit = session.alreadyImportedTaskId, !explicit.isEmpty {
            return explicit
        }
        return store.tasks.first(where: { $0.resumeSessionId == session.id })?.id
    }

    private func performImport(session: ExternalAgentSession, autoDispatch: Bool) {
        guard importingSessionId == nil else { return }
        importingSessionId = session.id

        let followUp = (instructionDrafts[session.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let workingDir = resolvedWorkingDir(for: session)
        let input = ImportExternalSessionInput(
            sessionId: session.id,
            profileId: session.profileId,
            title: session.title,
            description: followUp.isEmpty ? nil : followUp,
            workingDir: workingDir,
            priority: .normal,
            agentOptions: nil,
            autoDispatch: autoDispatch
        )

        Task {
            let result = await store.importExternalSession(input)
            importingSessionId = nil

            guard let result else { return }
            instructionDrafts[session.id] = ""
            expandedInstructionIds.remove(session.id)

            if autoDispatch {
                uiState.filterMode = .all
                uiState.closeOverlay()
                uiState.setConsoleDisplayMode(.terminal, for: result.task.id)
                uiState.openTaskWindow(taskId: result.task.id)
                uiState.showToast(
                    L10n.tr(
                        "Imported & resumed \(agentBadgeStyle(for: session).label) session",
                        "已导入并续接 \(agentBadgeStyle(for: session).label) 对话",
                        lang: lang
                    ),
                    duration: 2.8
                )
            } else {
                uiState.showToast(
                    L10n.tr(
                        "Imported as pending knot · open its window anytime to resume",
                        "已导入为待办绳结 · 随时可点击打开独立窗口派发",
                        lang: lang
                    ),
                    duration: 2.4
                )
            }
        }
    }

    private func locateImportedTask(taskId: String) {
        uiState.filterMode = .all
        uiState.closeOverlay()
        uiState.scrollToTaskId = taskId
        uiState.openTaskWindow(taskId: taskId)
        uiState.showToast(L10n.tr("Opened task window", "已打开该任务的独立窗口", lang: lang), duration: 2.0)
    }

    private func filterTint(for profileId: String) -> Color {
        switch profileId.lowercased() {
        case "antigravity": return palette.indigo
        case "codex": return palette.emerald
        case "claude": return palette.amber
        default: return palette.navyKnot
        }
    }

    private func agentBadgeStyle(for session: ExternalAgentSession) -> (label: String, tint: Color) {
        switch session.profileId.lowercased() {
        case "antigravity":
            return ("Antigravity", palette.indigo)
        case "codex":
            return ("Codex", palette.emerald)
        case "claude":
            return ("Claude", palette.amber)
        default:
            return (session.agentName, palette.linenStone)
        }
    }

    private var subcardShape: some View {
        RoundedRectangle(cornerRadius: 11, style: .continuous)
            .fill(palette.subcardBackground)
            .overlay(
                RoundedRectangle(cornerRadius: 11, style: .continuous)
                    .strokeBorder(palette.divider, lineWidth: 0.75)
            )
    }
}
