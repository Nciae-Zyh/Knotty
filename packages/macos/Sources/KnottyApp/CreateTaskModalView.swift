import AppKit
import KnottyCore
import SwiftUI

/// Surface 3 — Dedicated Standalone New Task Composer Window (`580pt` wide).
/// Spacious, distraction-free task creation with auto-focused Title, always-visible Description /
/// AI Prompt editor, Workspace Directory picker (presets + `NSOpenPanel` + custom path), Red-Thread
/// priority toggle, Agent Target picker, full per-target Agent Launch Options, and `↵` / `⌘↵` shortcuts.
struct CreateTaskModalView: View {
    @ObservedObject var store: KnottyStore
    @ObservedObject var uiState: KnottyUIState
    let palette: KnottyPalette

    var initialTitle: String = ""
    var initialDescription: String = ""
    var initialWorkingDir: String = ""
    var initialHighPriority: Bool = false
    var initialAgentTarget: AgentTarget? = nil
    var initialAgentOptions: AgentLaunchOptions? = nil

    @LocalState private var title: String = ""
    @LocalState private var descriptionText: String = ""
    @LocalState private var isHighPriority: Bool = false
    @LocalState private var selectedWorkingDir: String = ""
    @LocalState private var selectedTarget: AgentTarget = .none
    @LocalState private var currentOptions: AgentLaunchOptions = AgentLaunchOptions()
    @LocalState private var didInitializeState: Bool = false
    @LocalState private var showDirPopover: Bool = false
    @LocalState private var customPathDraft: String = ""
    @FocusState private var isTitleFocused: Bool
    @FocusState private var isDescriptionFocused: Bool

    private var lang: AppLanguage {
        store.language
    }

    private var effectiveDir: String {
        let trimmed = selectedWorkingDir.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty { return trimmed }
        return store.settings.defaultWorkingDir
    }

    private var dirDisplayName: String {
        let base = formatDirBasename(effectiveDir)
        return base.isEmpty ? L10n.tr("Default Folder", "默认目录", lang: lang) : base
    }

    private var selectedTargetLabel: String {
        resolveAgentTargetLabel(
            for: selectedTarget,
            profiles: store.agentProfiles,
            connectedAgents: store.connectedAgents,
            language: lang
        ) ?? L10n.tr("Note Only", "仅记事", lang: lang)
    }

    private var canSubmit: Bool {
        !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var activeCapabilitySpec: AgentCapabilitySpec? {
        store.capabilitySpec(for: selectedTarget)
    }

    private func availableEfforts(in spec: AgentCapabilitySpec) -> [AgentOptionChoice] {
        KnottyCore.availableEfforts(for: currentOptions.model, in: spec)
    }

    private func isFixedEffortModel(in spec: AgentCapabilitySpec) -> Bool {
        KnottyCore.isFixedEffortModel(currentOptions.model, in: spec)
    }

    private func loadOptionsForTarget(_ target: AgentTarget) {
        guard let key = agentTargetPersistenceKey(target) else {
            currentOptions = AgentLaunchOptions()
            return
        }
        var restored = uiState.lastAgentOptionsByTarget[key] ?? AgentLaunchOptions()
        if let spec = store.capabilitySpec(for: target) {
            if let rawModel = restored.model,
               !spec.models.contains(where: { $0.value == rawModel }),
               let split = splitLegacyEffortSuffix(rawModel),
               spec.models.contains(where: { $0.value == split.base })
            {
                restored.model = split.base
                if restored.effort == nil {
                    restored.effort = split.effort
                }
            }
            if spec.efforts.isEmpty {
                restored.effort = nil
            } else {
                restored.effort = sanitizedEffort(restored.effort, for: restored.model, in: spec)
            }
            if let mode = restored.permissionMode,
               !spec.modes.contains(where: { $0.value == mode })
            {
                restored.permissionMode = nil
            }
            if let wf = restored.workflow,
               !spec.workflows.contains(where: { $0.value == wf })
            {
                restored.workflow = nil
            }
            if let flags = restored.extraFlags {
                let allowed = Set(spec.toggles.map(\.value))
                let valid = flags.filter { allowed.contains($0) }
                restored.extraFlags = valid.isEmpty ? nil : valid
            }
        }
        currentOptions = restored
    }

    private func mutateOptions(_ transform: (inout AgentLaunchOptions) -> Void) {
        var next = currentOptions
        transform(&next)
        currentOptions = next
        if let key = agentTargetPersistenceKey(selectedTarget) {
            uiState.lastAgentOptionsByTarget[key] = next
        }
    }

    private func selectModel(_ modelValue: String?, in spec: AgentCapabilitySpec) {
        mutateOptions { opts in
            opts.model = modelValue
            opts.effort = sanitizedEffort(opts.effort, for: modelValue, in: spec)
        }
    }

    private func toggleExtraFlag(_ flag: String) {
        mutateOptions { opts in
            var flags = opts.extraFlags ?? []
            if let idx = flags.firstIndex(of: flag) {
                flags.remove(at: idx)
            } else {
                flags.append(flag)
            }
            opts.extraFlags = flags.isEmpty ? nil : flags
        }
    }

    private func resetCurrentOptions() {
        currentOptions = AgentLaunchOptions()
        if let key = agentTargetPersistenceKey(selectedTarget) {
            uiState.lastAgentOptionsByTarget.removeValue(forKey: key)
        }
    }

    private func shortToggleLabel(for choice: AgentOptionChoice) -> String {
        L10n.localizedToggleShortLabel(for: choice, lang: lang)
    }

    private func toggleIconName(for flag: String) -> String {
        switch flag {
        case "--search": return "globe"
        case "--worktree": return "arrow.triangle.branch"
        case "--sandbox": return "lock.shield"
        default: return "slider.horizontal.3"
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // Header
            composerHeader

            Divider().overlay(palette.divider)

            // Spacious Form Body
            VStack(alignment: .leading, spacing: 14) {
                // 1. Task Title Input (16pt, auto-focused)
                VStack(alignment: .leading, spacing: 5) {
                    Text(L10n.tr("Title", "任务标题", lang: lang))
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(palette.textSecondary)

                    HStack(spacing: 8) {
                        Image(systemName: isHighPriority ? "flame.fill" : "circle.dashed")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(isHighPriority ? palette.coralRed : palette.indigo.opacity(0.85))

                        TextField(
                            L10n.tr(
                                "Task title, e.g. Harden JWT refresh lock & unit tests",
                                "输入任务标题，例如：优化 API 鉴权重试与单测",
                                lang: lang
                            ),
                            text: $title
                        )
                        .textFieldStyle(.plain)
                        .font(.system(size: 16, weight: .medium))
                        .foregroundStyle(palette.textPrimary)
                        .focused($isTitleFocused)
                        .onSubmit {
                            let cmdPressed = NSEvent.modifierFlags.contains(.command)
                            submit(autoDispatch: cmdPressed)
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .background(
                        RoundedRectangle(cornerRadius: 11, style: .continuous)
                            .fill(palette.inputBackground)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 11, style: .continuous)
                            .strokeBorder(
                                isTitleFocused ? palette.indigo.opacity(0.6) : palette.inputBorder,
                                lineWidth: isTitleFocused ? 1.25 : 0.9
                            )
                    )
                }

                // 2. Always-Visible Spacious Task Description / AI Prompt Editor
                VStack(alignment: .leading, spacing: 5) {
                    HStack(spacing: 6) {
                        Image(systemName: "text.alignleft")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(palette.indigo)
                        Text(L10n.tr("Description / AI Prompt", "任务描述 / 给 AI 的具体指令", lang: lang))
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(palette.textSecondary)
                        Text(L10n.tr("Optional", "可选", lang: lang))
                            .font(.system(size: 9.5, weight: .medium))
                            .foregroundStyle(palette.textMuted)
                            .padding(.horizontal, 5.5)
                            .padding(.vertical, 1.5)
                            .background(Capsule(style: .continuous).fill(palette.chipBackground))
                        Spacer(minLength: 0)
                    }

                    TextField(
                        L10n.tr(
                            "Add context, target files, constraints, or acceptance criteria (dispatched alongside the title)...",
                            "补充背景上下文、目标文件路径、约束条件或验收标准（AI 会结合标题与描述执行）...",
                            lang: lang
                        ),
                        text: $descriptionText,
                        axis: .vertical
                    )
                    .textFieldStyle(.plain)
                    .font(.system(size: 12.5))
                    .foregroundStyle(palette.textPrimary)
                    .lineSpacing(3)
                    .lineLimit(4...6)
                    .frame(minHeight: 74, alignment: .topLeading)
                    .focused($isDescriptionFocused)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 9)
                    .background(
                        RoundedRectangle(cornerRadius: 11, style: .continuous)
                            .fill(palette.inputBackground)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 11, style: .continuous)
                            .strokeBorder(
                                isDescriptionFocused ? palette.indigo.opacity(0.55) : palette.inputBorder,
                                lineWidth: isDescriptionFocused ? 1.15 : 0.9
                            )
                    )
                }

                // 3. Workspace Directory + Red-Thread Priority + Agent Target Strip
                VStack(alignment: .leading, spacing: 6) {
                    Text(L10n.tr("Working Directory & Agent", "工作目录与执行 Agent", lang: lang))
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(palette.textSecondary)

                    HStack(spacing: 8) {
                        // Working Directory Picker
                        Button {
                            customPathDraft = effectiveDir
                            showDirPopover.toggle()
                        } label: {
                            HStack(spacing: 5) {
                                Image(systemName: "folder.fill")
                                    .font(.system(size: 10.5))
                                    .foregroundStyle(palette.linenStone)
                                Text(dirDisplayName)
                                    .font(.system(size: 11.5, weight: .medium))
                                    .foregroundStyle(palette.textPrimary)
                                    .lineLimit(1)
                                    .truncationMode(.middle)
                                Image(systemName: "chevron.down")
                                    .font(.system(size: 8.5, weight: .semibold))
                                    .foregroundStyle(palette.textMuted)
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(
                                RoundedRectangle(cornerRadius: 9, style: .continuous)
                                    .fill(palette.chipBackground)
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 9, style: .continuous)
                                    .strokeBorder(palette.chipBorder, lineWidth: 0.75)
                            )
                        }
                        .buttonStyle(.plain)
                        .fixedSize(horizontal: true, vertical: false)
                        .popover(isPresented: $showDirPopover, arrowEdge: .bottom) {
                            workingDirPopover
                        }
                        .help(
                            effectiveDir.isEmpty
                                ? L10n.tr("Select task working directory", "选择任务工作目录", lang: lang)
                                : L10n.tr("Working Directory: \(effectiveDir)", "工作目录: \(effectiveDir)", lang: lang)
                        )

                        // Red-Thread High Priority Toggle
                        Button {
                            withAnimation(.easeOut(duration: 0.14)) {
                                isHighPriority.toggle()
                            }
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "flame.fill")
                                    .font(.system(size: 10))
                                Text(L10n.tr("Red Thread", "红绳高优", lang: lang))
                                    .font(.system(size: 11.5, weight: .medium))
                            }
                            .foregroundStyle(isHighPriority ? Color.white : palette.textSecondary)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(
                                RoundedRectangle(cornerRadius: 9, style: .continuous)
                                    .fill(isHighPriority ? palette.coralRed : palette.chipBackground)
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 9, style: .continuous)
                                    .strokeBorder(
                                        isHighPriority ? palette.coralRed : palette.chipBorder,
                                        lineWidth: 0.75
                                    )
                            )
                        }
                        .buttonStyle(.plain)
                        .fixedSize()
                        .help(L10n.tr("Weave coral-red priority thread into this knot", "标记为高优先级红绳重点", lang: lang))

                        // Agent Target Selector Menu
                        Menu {
                            Button {
                                selectedTarget = .none
                            } label: {
                                Label(
                                    L10n.tr("Note Only (no bound agent)", "仅记事 (不自动绑定 Agent)", lang: lang),
                                    systemImage: selectedTarget == .none ? "checkmark" : "note.text"
                                )
                            }

                            Section(L10n.tr("Desktop MCP", "桌面端 MCP", lang: lang)) {
                                let isAgySelected = isAntigravityDesktopMcpTarget(selectedTarget)
                                let agyStatus = store.hasOnlineAntigravityAgent
                                    ? L10n.tr("● Online", "● 在线", lang: lang)
                                    : L10n.tr("○ Offline (/knotty)", "○ 待连接 (/knotty)", lang: lang)
                                Button {
                                    selectedTarget = .mcp(agentId: KnottyConstants.antigravityDesktopMcpTargetId)
                                } label: {
                                    Text("\(KnottyConstants.antigravityDesktopMcpLabel(for: lang)) · \(agyStatus)\(isAgySelected ? "  ✓" : "")")
                                }

                                ForEach(store.onlineConnectedAgents) { agent in
                                    let isSelected = (selectedTarget == .mcp(agentId: agent.id))
                                    Button {
                                        selectedTarget = .mcp(agentId: agent.id)
                                    } label: {
                                        Text("● \(agent.name) (\(agent.clientType))\(isSelected ? "  ✓" : "")")
                                    }
                                }
                            }

                            Section(L10n.tr("Local CLI Agents", "本地 CLI Agents", lang: lang)) {
                                ForEach(store.agentProfiles) { profile in
                                    let isSelected = (selectedTarget == .cli(profileId: profile.id))
                                    Button {
                                        selectedTarget = .cli(profileId: profile.id)
                                    } label: {
                                        let badge = profile.isDetected ? "●" : "○"
                                        Text("\(badge) \(profile.name)\(isSelected ? "  ✓" : "")")
                                    }
                                }
                            }
                        } label: {
                            HStack(spacing: 5.5) {
                                Circle()
                                    .fill(selectedTargetDotColor)
                                    .frame(width: 6.5, height: 6.5)
                                Text(selectedTargetLabel)
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .foregroundStyle(selectedTarget.isAssigned ? palette.textPrimary : palette.textSecondary)
                                    .lineLimit(1)
                            }
                        }
                        .menuStyle(.borderlessButton)
                        .menuIndicator(.hidden)
                        .padding(.horizontal, 10.5)
                        .padding(.vertical, 6)
                        .background(
                            RoundedRectangle(cornerRadius: 9, style: .continuous)
                                .fill(selectedTarget.isAssigned ? palette.indigo.opacity(0.11) : palette.chipBackground)
                        )
                        .overlay(
                            RoundedRectangle(cornerRadius: 9, style: .continuous)
                                .strokeBorder(
                                    selectedTarget.isAssigned ? palette.indigo.opacity(0.32) : palette.chipBorder,
                                    lineWidth: 0.75
                                )
                        )
                        .fixedSize()
                        .help(L10n.tr("Choose a local CLI or MCP agent for this task", "选择任务绑定的本地 CLI 或 MCP Agent", lang: lang))

                        Spacer(minLength: 0)
                    }
                }

                // 4. Dedicated Agent Launch Options Section (auto-shown when Agent has capabilities)
                if let spec = activeCapabilitySpec {
                    agentOptionsSection(for: spec)
                        .transition(.opacity.combined(with: .move(edge: .top)))
                }
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 16)

            Divider().overlay(palette.divider)

            // Footer Actions Bar
            composerFooter

            // Hidden Command+Return shortcut for instant create & dispatch from either text field
            Button("") {
                if canSubmit {
                    submit(autoDispatch: true)
                }
            }
            .keyboardShortcut(.return, modifiers: .command)
            .frame(width: 0, height: 0)
            .opacity(0)
            .accessibilityHidden(true)
        }
        .frame(width: KnottyMetrics.createTaskModalWidth)
        .background(
            VisualEffectBackdrop(
                isDark: palette.isDark,
                panelOpacity: max(0.88, store.settings.panelOpacity),
                cornerRadius: KnottyMetrics.createTaskModalCornerRadius,
                isSnapshotMode: uiState.isSnapshotMode
            )
        )
        .clipShape(RoundedRectangle(cornerRadius: KnottyMetrics.createTaskModalCornerRadius, style: .continuous))
        .animation(.easeOut(duration: 0.16), value: activeCapabilitySpec?.targetId)
        .onAppear {
            if !didInitializeState {
                didInitializeState = true
                if !initialTitle.isEmpty { title = initialTitle }
                if !initialDescription.isEmpty { descriptionText = initialDescription }
                if !initialWorkingDir.isEmpty {
                    selectedWorkingDir = initialWorkingDir
                } else if selectedWorkingDir.isEmpty {
                    selectedWorkingDir = store.settings.defaultWorkingDir
                }
                isHighPriority = initialHighPriority
                if let explicitTarget = initialAgentTarget {
                    if let explicitOptions = initialAgentOptions,
                       let key = agentTargetPersistenceKey(explicitTarget)
                    {
                        uiState.lastAgentOptionsByTarget[key] = explicitOptions
                    }
                    selectedTarget = explicitTarget
                    if let explicitOptions = initialAgentOptions {
                        currentOptions = explicitOptions
                    } else {
                        loadOptionsForTarget(explicitTarget)
                    }
                } else if let preset = uiState.createTaskInitialTarget {
                    selectedTarget = preset
                    loadOptionsForTarget(preset)
                } else {
                    loadOptionsForTarget(selectedTarget)
                }
            }
            consumePendingFocus()
        }
        .onChange(of: selectedTarget) { _, nextTarget in
            loadOptionsForTarget(nextTarget)
        }
        .onChange(of: uiState.createTaskInitialTarget) { _, preset in
            if let preset {
                selectedTarget = preset
                loadOptionsForTarget(preset)
            }
        }
        .onChange(of: uiState.createTaskFocusTrigger) { _, _ in
            if selectedWorkingDir.isEmpty {
                selectedWorkingDir = store.settings.defaultWorkingDir
            }
            consumePendingFocus()
        }
    }

    // MARK: - Header & Footer

    private var composerHeader: some View {
        HStack(spacing: 10) {
            KnotEmblemView(size: 20, showTile: true, isDark: palette.isDark)

            Text(L10n.tr("New Task", "新建任务", lang: lang))
                .font(.system(size: 15.5, weight: .bold))
                .foregroundStyle(palette.textPrimary)

            if store.settings.executionMode == .tmux && (store.tmuxAvailable || uiState.isSnapshotMode) {
                HStack(spacing: 4) {
                    Circle()
                        .fill(palette.emerald)
                        .frame(width: 5.5, height: 5.5)
                    Text("tmux")
                        .font(.system(size: 10, weight: .semibold, design: .monospaced))
                }
                .foregroundStyle(palette.emerald)
                .padding(.horizontal, 7)
                .padding(.vertical, 2.5)
                .background(
                    Capsule(style: .continuous)
                        .fill(palette.emerald.opacity(0.12))
                )
            }

            Spacer(minLength: 8)

            HStack(spacing: 5) {
                Button {
                    uiState.toggleCreateTaskPinnedOnTop()
                } label: {
                    Image(systemName: uiState.isCreateTaskPinnedOnTop ? "pin.fill" : "pin")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(uiState.isCreateTaskPinnedOnTop ? Color.white : palette.textSecondary)
                        .frame(width: 26, height: 26)
                        .background(
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .fill(uiState.isCreateTaskPinnedOnTop ? palette.indigo : palette.chipBackground)
                        )
                        .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
                .buttonStyle(.plain)
                .help(
                    uiState.isCreateTaskPinnedOnTop
                        ? L10n.tr("Unpin New Task window", "取消新建任务窗口置顶", lang: lang)
                        : L10n.tr("Pin New Task window on top", "将新建任务窗口置顶悬浮", lang: lang)
                )

                Button {
                    uiState.closeCreateTaskPanel()
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(palette.textSecondary)
                        .frame(width: 26, height: 26)
                        .background(
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .fill(palette.chipBackground)
                        )
                        .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
                .buttonStyle(.plain)
                .help(L10n.tr("Close window (⌘W / Esc)", "关闭新建窗口 (⌘W / Esc)", lang: lang))
            }
            .nonDraggableHeaderControl()
        }
        .padding(.horizontal, 18)
        .padding(.top, 14)
        .padding(.bottom, 12)
        .windowDraggableHeader()
    }

    private var composerFooter: some View {
        HStack(spacing: 8) {
            Text(
                L10n.tr(
                    "↵ Tie · ⌘↵ Dispatch · Esc Cancel",
                    "↵ 仅打结 · ⌘↵ 打结并派发 · Esc 取消",
                    lang: lang
                )
            )
            .font(.system(size: 10.5))
            .foregroundStyle(palette.textMuted)
            .lineLimit(1)
            .fixedSize(horizontal: true, vertical: false)

            Spacer(minLength: 8)

            Button {
                uiState.closeCreateTaskPanel()
            } label: {
                Text(L10n.tr("Cancel", "取消", lang: lang))
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(palette.textSecondary)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6.5)
                    .background(
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .fill(palette.chipBackground)
                    )
                    .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            }
            .buttonStyle(.plain)
            .fixedSize()

            Button {
                submit(autoDispatch: false)
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: "checkmark")
                        .font(.system(size: 10, weight: .bold))
                    Text(L10n.tr("Tie Only", "仅打结", lang: lang))
                        .font(.system(size: 11.5, weight: .semibold))
                }
                .foregroundStyle(canSubmit ? Color.white : palette.textMuted)
                .padding(.horizontal, 13)
                .padding(.vertical, 6.5)
                .background(
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .fill(
                            canSubmit
                                ? (isHighPriority ? palette.coralRed : palette.navyKnot)
                                : palette.chipBackground
                        )
                )
                .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            }
            .buttonStyle(.plain)
            .disabled(!canSubmit)
            .fixedSize()
            .help(L10n.tr("Create a pending knot and dispatch later", "仅创建待办绳结，稍后再派发", lang: lang))

            Button {
                submit(autoDispatch: true)
            } label: {
                HStack(spacing: 5) {
                    Image(systemName: "paperplane.fill")
                        .font(.system(size: 10))
                    Text(L10n.tr("Tie & Dispatch", "打结并派发", lang: lang))
                        .font(.system(size: 11.5, weight: .semibold))
                    Text("⌘↵")
                        .font(.system(size: 9.5, weight: .medium, design: .monospaced))
                        .opacity(0.8)
                }
                .foregroundStyle(canSubmit ? Color.white : palette.textMuted)
                .padding(.horizontal, 14)
                .padding(.vertical, 6.5)
                .background(
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .fill(canSubmit ? palette.indigo : palette.chipBackground)
                )
                .shadow(color: canSubmit ? palette.indigo.opacity(0.28) : Color.clear, radius: 6, y: 2)
                .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            }
            .buttonStyle(.plain)
            .disabled(!canSubmit)
            .fixedSize()
            .help(L10n.tr("Create task and immediately dispatch to agent (⌘↵)", "创建任务并立即派发给 Agent 执行 (⌘↵)", lang: lang))
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 12)
    }

    // MARK: - Spacious Agent Launch Options Card

    private func agentOptionsSection(for spec: AgentCapabilitySpec) -> some View {
        let efforts = availableEfforts(in: spec)
        let fixedEffort = isFixedEffortModel(in: spec) && !spec.efforts.isEmpty
        let hasSecondRow = !spec.workflows.isEmpty || !spec.toggles.isEmpty

        return VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 6) {
                Image(systemName: "slider.horizontal.3")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(palette.indigo)
                Text(L10n.tr("Agent Launch Options", "Agent 启动参数", lang: lang))
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(palette.textPrimary)
                Text(selectedTargetLabel)
                    .font(.system(size: 9.8, weight: .medium))
                    .foregroundStyle(palette.indigo)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 1.5)
                    .background(Capsule(style: .continuous).fill(palette.indigo.opacity(0.11)))

                Spacer(minLength: 4)

                if !currentOptions.isEmpty {
                    Button {
                        withAnimation(.easeOut(duration: 0.12)) {
                            resetCurrentOptions()
                        }
                    } label: {
                        HStack(spacing: 3) {
                            Image(systemName: "arrow.counterclockwise")
                                .font(.system(size: 9, weight: .semibold))
                            Text(L10n.tr("Reset Defaults", "重置默认", lang: lang))
                                .font(.system(size: 10, weight: .medium))
                        }
                        .foregroundStyle(palette.textMuted)
                    }
                    .buttonStyle(.plain)
                }
            }

            // Row 1: Model + Effort + Execution Mode
            HStack(spacing: 7) {
                if !spec.models.isEmpty {
                    modelMenu(for: spec)
                }
                if !efforts.isEmpty {
                    effortMenu(for: spec, efforts: efforts)
                } else if fixedEffort {
                    fixedEffortChip
                }
                if !spec.modes.isEmpty {
                    modeMenu(for: spec)
                }
                Spacer(minLength: 0)
            }

            // Row 2: Workflow + Capability Toggles
            if hasSecondRow {
                HStack(spacing: 7) {
                    if !spec.workflows.isEmpty {
                        workflowMenu(for: spec)
                    }
                    ForEach(spec.toggles) { toggle in
                        extraFlagTogglePill(toggle)
                    }
                    Spacer(minLength: 0)
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .fill(palette.subcardBackground)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .strokeBorder(palette.indigo.opacity(0.20), lineWidth: 0.75)
        )
    }

    private func modelMenu(for spec: AgentCapabilitySpec) -> some View {
        let defaultLabel = spec.models.first(where: { $0.value == spec.defaultModel })?.label
            ?? spec.defaultModel
            ?? L10n.tr("Auto", "自动", lang: lang)
        let activeLabel: String = {
            if let model = currentOptions.model {
                return spec.models.first(where: { $0.value == model })?.label ?? model
            }
            return L10n.tr("Model: Default", "模型: 默认", lang: lang)
        }()
        let isCustom = (currentOptions.model != nil)

        return Menu {
            Button {
                selectModel(nil, in: spec)
            } label: {
                Text("\(L10n.tr("Default", "默认", lang: lang)) (\(defaultLabel))\(currentOptions.model == nil ? "  ✓" : "")")
            }

            Divider()

            ForEach(spec.models) { model in
                let isSelected = (currentOptions.model == model.value)
                Button {
                    selectModel(model.value, in: spec)
                } label: {
                    Text("\(model.label)\(isSelected ? "  ✓" : "")")
                }
            }
        } label: {
            optionMenuLabel(icon: "cpu", text: activeLabel, tint: palette.indigo, isActive: isCustom)
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .modifier(ComposerOptionPillChrome(tint: palette.indigo, isActive: isCustom, palette: palette))
        .fixedSize()
        .help(L10n.tr("Choose model (Default: \(defaultLabel))", "选择任务模型（默认：\(defaultLabel)）", lang: lang))
    }

    private var fixedEffortChip: some View {
        HStack(spacing: 4) {
            Image(systemName: "brain")
                .font(.system(size: 9.5, weight: .semibold))
                .foregroundStyle(palette.textMuted.opacity(0.65))
            Text(L10n.tr("Effort: Fixed", "思考: 固定", lang: lang))
                .font(.system(size: 10.5, weight: .medium))
                .foregroundStyle(palette.textMuted.opacity(0.78))
                .lineLimit(1)
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 4.5)
        .background(
            Capsule(style: .continuous)
                .fill(palette.inputBackground.opacity(0.6))
        )
        .overlay(
            Capsule(style: .continuous)
                .strokeBorder(palette.chipBorder.opacity(0.65), lineWidth: 0.7)
        )
        .fixedSize()
        .help(L10n.tr("This model uses a fixed reasoning effort level", "当前模型使用固定思考等级，无需手动调整", lang: lang))
    }

    private func effortMenu(for spec: AgentCapabilitySpec, efforts: [AgentOptionChoice]) -> some View {
        let matchedDefaultEffort = efforts.first(where: { $0.value == spec.defaultEffort })
        let defaultOptionText = matchedDefaultEffort.map {
            "\(L10n.tr("Default", "默认", lang: lang)) (\($0.label))"
        } ?? L10n.tr("Default (Model Default)", "默认 (模型默认)", lang: lang)
        let defaultHelpText = matchedDefaultEffort?.label ?? L10n.tr("Model Default", "模型默认", lang: lang)
        let activeLabel: String = {
            if let eff = currentOptions.effort {
                return efforts.first(where: { $0.value == eff })?.label ?? eff.capitalized
            }
            return L10n.tr("Effort: Default", "思考: 默认", lang: lang)
        }()
        let isCustom = (currentOptions.effort != nil)
        let effortTint = Color(hex: "#7A5AF8")

        return Menu {
            Button {
                mutateOptions { $0.effort = nil }
            } label: {
                Text("\(defaultOptionText)\(currentOptions.effort == nil ? "  ✓" : "")")
            }

            Divider()

            ForEach(efforts) { choice in
                let isSelected = (currentOptions.effort == choice.value)
                let suffix = L10n.localizedEffortDescription(choice, lang: lang).map { " · \($0)" } ?? ""
                let badge = choice.badge.map { " [\($0)]" } ?? ""
                Button {
                    mutateOptions { $0.effort = choice.value }
                } label: {
                    Text("\(choice.label)\(badge)\(suffix)\(isSelected ? "  ✓" : "")")
                }
            }
        } label: {
            optionMenuLabel(icon: "brain", text: activeLabel, tint: effortTint, isActive: isCustom)
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .modifier(ComposerOptionPillChrome(tint: effortTint, isActive: isCustom, palette: palette))
        .fixedSize()
        .help(L10n.tr("Choose reasoning effort (Default: \(defaultHelpText))", "选择推理思考等级（默认：\(defaultHelpText)）", lang: lang))
    }

    private func modeMenu(for spec: AgentCapabilitySpec) -> some View {
        let defaultModeChoice = spec.modes.first(where: { $0.value == spec.defaultMode })
        let defaultModeLabel = defaultModeChoice.map { L10n.localizedModeLabel($0, lang: lang) }
            ?? spec.defaultMode
            ?? L10n.tr("Default", "默认", lang: lang)
        let selectedMode = currentOptions.permissionMode.flatMap { val in
            spec.modes.first(where: { $0.value == val })
        }
        let isTurbo = (currentOptions.permissionMode?.lowercased() == "turbo")
        let activeLabel: String = {
            if let mode = selectedMode {
                return L10n.localizedModeShortLabel(mode, lang: lang)
            }
            if let raw = currentOptions.permissionMode {
                return raw
            }
            return L10n.tr("Mode: Default", "模式: 默认", lang: lang)
        }()
        let isCustom = (currentOptions.permissionMode != nil)
        let modeTint = isTurbo ? palette.amber : palette.emerald

        return Menu {
            Button {
                mutateOptions { $0.permissionMode = nil }
            } label: {
                Text("\(L10n.tr("Default", "默认", lang: lang)) (\(defaultModeLabel))\(currentOptions.permissionMode == nil ? "  ✓" : "")")
            }

            Divider()

            ForEach(spec.modes) { mode in
                let isSelected = (currentOptions.permissionMode == mode.value)
                let badge = mode.badge.map { " [\($0)]" } ?? ""
                let desc = mode.description.map { " · \($0)" } ?? ""
                Button {
                    mutateOptions { $0.permissionMode = mode.value }
                } label: {
                    Text("\(L10n.localizedModeLabel(mode, lang: lang))\(badge)\(desc)\(isSelected ? "  ✓" : "")")
                }
            }
        } label: {
            optionMenuLabel(icon: "bolt.fill", text: activeLabel, tint: modeTint, isActive: isCustom)
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .modifier(ComposerOptionPillChrome(tint: modeTint, isActive: isCustom, palette: palette))
        .fixedSize()
        .help(L10n.tr("Choose permission & execution mode (Default: \(defaultModeLabel))", "选择权限与执行模式（默认：\(defaultModeLabel)）", lang: lang))
    }

    private func workflowMenu(for spec: AgentCapabilitySpec) -> some View {
        let selectedWorkflow = currentOptions.workflow.flatMap { val in
            spec.workflows.first(where: { $0.value == val })
        }
        let activeLabel: String = {
            if let wf = selectedWorkflow {
                return wf.label
            }
            if let raw = currentOptions.workflow {
                return raw
            }
            return L10n.tr("Workflow: Standard", "工作流: 普通", lang: lang)
        }()
        let isCustom = (currentOptions.workflow != nil)
        let isSignatureWorkflow = (currentOptions.workflow == "/swarm" || currentOptions.workflow == "/goal")
        let wfTint = isSignatureWorkflow ? palette.coralRed : palette.indigo

        return Menu {
            Button {
                mutateOptions { $0.workflow = nil }
            } label: {
                Text("\(L10n.tr("Standard (no workflow prefix)", "普通 (无工作流前缀)", lang: lang))\(currentOptions.workflow == nil ? "  ✓" : "")")
            }

            Divider()

            ForEach(spec.workflows) { wf in
                let isSelected = (currentOptions.workflow == wf.value)
                let badge = wf.badge.map { " [\($0)]" } ?? ""
                let desc = L10n.localizedWorkflowDescription(wf, lang: lang).map { " · \($0)" } ?? ""
                Button {
                    mutateOptions { $0.workflow = wf.value }
                } label: {
                    Text("\(wf.label)\(badge)\(desc)\(isSelected ? "  ✓" : "")")
                }
            }
        } label: {
            optionMenuLabel(
                icon: "sparkles",
                text: activeLabel,
                tint: wfTint,
                isActive: isCustom,
                monospaced: isCustom
            )
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .modifier(ComposerOptionPillChrome(tint: wfTint, isActive: isCustom, palette: palette))
        .fixedSize()
        .help(L10n.tr("Choose workflow prefix (e.g. /swarm, /goal, /plan)", "选择功能工作流前缀（如 /swarm、/goal、/plan）", lang: lang))
    }

    private func optionMenuLabel(
        icon: String,
        text: String,
        tint: Color,
        isActive: Bool,
        monospaced: Bool = false
    ) -> some View {
        HStack(spacing: 4) {
            Image(systemName: icon)
                .font(.system(size: 9.5, weight: .semibold))
                .foregroundStyle(isActive ? tint : palette.textMuted)
            Text(text)
                .font(
                    monospaced
                        ? .system(size: 10.5, weight: .semibold, design: .monospaced)
                        : .system(size: 10.5, weight: isActive ? .semibold : .medium)
                )
                .foregroundStyle(isActive ? tint : palette.textSecondary)
                .lineLimit(1)
        }
    }

    private func extraFlagTogglePill(_ choice: AgentOptionChoice) -> some View {
        let isOn = currentOptions.extraFlags?.contains(choice.value) == true
        return Button {
            withAnimation(.easeOut(duration: 0.12)) {
                toggleExtraFlag(choice.value)
            }
        } label: {
            HStack(spacing: 4) {
                Image(systemName: toggleIconName(for: choice.value))
                    .font(.system(size: 9.5, weight: .semibold))
                Text(shortToggleLabel(for: choice))
                    .font(.system(size: 10.5, weight: isOn ? .semibold : .medium))
                    .lineLimit(1)
            }
            .foregroundStyle(isOn ? Color.white : palette.textSecondary)
            .padding(.horizontal, 9)
            .padding(.vertical, 4.5)
            .background(
                Capsule(style: .continuous)
                    .fill(isOn ? palette.emerald : palette.inputBackground)
            )
            .overlay(
                Capsule(style: .continuous)
                    .strokeBorder(isOn ? palette.emerald : palette.chipBorder, lineWidth: 0.7)
            )
        }
        .buttonStyle(.plain)
        .fixedSize()
        .help(L10n.localizedToggleDescription(for: choice, lang: lang))
    }

    private var selectedTargetDotColor: Color {
        if isAntigravityDesktopMcpTarget(selectedTarget) {
            return store.hasOnlineAntigravityAgent ? palette.emerald : palette.amber
        }
        return selectedTarget.isAssigned ? palette.emerald : palette.textMuted.opacity(0.6)
    }

    private func consumePendingFocus() {
        guard uiState.pendingCreateTaskFocus && !uiState.isSnapshotMode else { return }
        DispatchQueue.main.async {
            isTitleFocused = true
            uiState.pendingCreateTaskFocus = false
        }
    }

    // MARK: - Working Directory Popover

    private var workingDirPopover: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(L10n.tr("Task Working Directory", "任务工作目录", lang: lang))
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(.primary)

            if !store.workspaces.isEmpty {
                VStack(spacing: 3) {
                    ForEach(store.workspaces) { ws in
                        let isSelected = (effectiveDir == ws.path)
                        let defaultAgentLabel: String? = {
                            if ws.defaultAgentProfileId == KnottyConstants.antigravityDesktopMcpTargetId {
                                return KnottyConstants.antigravityDesktopMcpShortLabel(for: lang)
                            }
                            return formatWorkspaceDefaultAgentLabel(
                                ws.defaultAgentProfileId,
                                profiles: store.agentProfiles,
                                connectedAgents: store.connectedAgents,
                                language: lang
                            )
                        }()
                        Button {
                            selectedWorkingDir = ws.path
                            let parsedDefault = parseWorkspaceDefaultAgent(ws.defaultAgentProfileId)
                            if parsedDefault.isAssigned {
                                selectedTarget = parsedDefault
                            }
                            showDirPopover = false
                        } label: {
                            HStack(spacing: 7) {
                                Circle()
                                    .fill(Color(hex: ws.color))
                                    .frame(width: 7, height: 7)
                                VStack(alignment: .leading, spacing: 1) {
                                    HStack(spacing: 5) {
                                        Text(ws.name)
                                            .font(.system(size: 11.5, weight: .medium))
                                            .foregroundStyle(.primary)
                                        if let defaultAgentLabel {
                                            Text(defaultAgentLabel)
                                                .font(.system(size: 9, weight: .medium))
                                                .foregroundStyle(
                                                    parseWorkspaceDefaultAgent(ws.defaultAgentProfileId).kind == "mcp"
                                                        ? palette.indigo
                                                        : .secondary
                                                )
                                                .lineLimit(1)
                                        }
                                    }
                                    Text(ws.path)
                                        .font(.system(size: 9.5, design: .monospaced))
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                        .truncationMode(.middle)
                                }
                                Spacer(minLength: 4)
                                if isSelected {
                                    Image(systemName: "checkmark")
                                        .font(.system(size: 10, weight: .bold))
                                        .foregroundStyle(palette.indigo)
                                }
                            }
                            .padding(.horizontal, 7)
                            .padding(.vertical, 5)
                            .background(
                                RoundedRectangle(cornerRadius: 7, style: .continuous)
                                    .fill(isSelected ? palette.indigo.opacity(0.11) : Color.clear)
                            )
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            Divider()

            Button {
                showDirPopover = false
                let initial = effectiveDir
                DirectoryPicker.pickDirectory(initialPath: initial, lang: lang) { picked in
                    if let picked {
                        selectedWorkingDir = picked
                    }
                }
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "folder.badge.plus")
                        .font(.system(size: 11.5))
                    Text(L10n.tr("Browse Folder...", "浏览本地目录...", lang: lang))
                        .font(.system(size: 11.5, weight: .semibold))
                }
                .foregroundStyle(palette.indigo)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.vertical, 3)
            }
            .buttonStyle(.plain)

            HStack(spacing: 5) {
                TextField("/path/to/project", text: $customPathDraft)
                    .textFieldStyle(.roundedBorder)
                    .font(.system(size: 11, design: .monospaced))
                    .onSubmit {
                        applyCustomPath()
                    }
                Button(L10n.tr("Apply", "应用", lang: lang)) {
                    applyCustomPath()
                }
                .controlSize(.small)
            }
        }
        .padding(11)
        .frame(width: 274)
    }

    private func applyCustomPath() {
        let trimmed = customPathDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        selectedWorkingDir = trimmed
        showDirPopover = false
    }

    // MARK: - Submit Action

    private func submit(autoDispatch: Bool) {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let trimmedDescription = descriptionText.trimmingCharacters(in: .whitespacesAndNewlines)

        let dir = effectiveDir.isEmpty ? nil : effectiveDir
        var target = selectedTarget

        if autoDispatch && !target.isAssigned {
            let probeTask = KnottyTask(
                id: "probe",
                title: trimmed,
                description: trimmedDescription,
                workingDir: dir,
                agentTarget: .none,
                createdAt: "",
                updatedAt: ""
            )
            if let resolved = store.resolveDefaultAgentTarget(for: probeTask) {
                target = resolved
            }
        }

        let isOfflineAgyDesktop = autoDispatch
            && isAntigravityDesktopMcpTarget(target)
            && !store.hasOnlineAntigravityAgent
        let willRunInTmux = autoDispatch
            && !isOfflineAgyDesktop
            && target.kind == "cli"
            && store.settings.executionMode == .tmux
            && (store.tmuxAvailable || store.connectionMode == .demo)

        let optionsToSend: AgentLaunchOptions? = {
            guard activeCapabilitySpec != nil else { return nil }
            return currentOptions.normalizedOrNil()
        }()

        let input = CreateTaskInput(
            title: trimmed,
            description: trimmedDescription,
            priority: isHighPriority ? .high : .normal,
            workingDir: dir,
            agentTarget: target,
            agentOptions: optionsToSend,
            autoDispatch: (autoDispatch && !isOfflineAgyDesktop) ? true : nil
        )

        // Reset composer draft & dismiss Surface 3 cleanly right away
        title = ""
        descriptionText = ""
        isHighPriority = false
        uiState.closeCreateTaskPanel()
        uiState.triggerSway(-2.8)

        Task {
            if let created = await store.createTask(input) {
                uiState.triggerTieCinch(taskId: created.id)
                // Immediately open THAT newly created task's OWN independent TaskDetailPanel window!
                // Never forces the all-tasks Hub open.
                uiState.openTaskWindow(taskId: created.id)

                if isOfflineAgyDesktop {
                    uiState.openAntigravityDesktopWithSlashCommand(
                        toast: L10n.tr(
                            "Task tied! Antigravity Desktop is offline — copied /knotty. Paste it in Desktop, then click Dispatch.",
                            "任务已打结！Antigravity 桌面端未上线，已复制 /knotty，请粘贴到桌面端对话上线后点击派发",
                            lang: lang
                        ),
                        toastDuration: 4.5,
                        lang: lang
                    )
                } else if willRunInTmux {
                    uiState.showToast(
                        L10n.tr(
                            "Dispatched in tmux · opened independent task window",
                            "已在 tmux 子窗口派发 · 已打开独立任务窗口",
                            lang: lang
                        ),
                        duration: 3.0
                    )
                } else if autoDispatch {
                    uiState.showToast(
                        L10n.tr(
                            "Tied & dispatched · opened task window",
                            "已结绳并派发 · 已打开独立任务窗口",
                            lang: lang
                        )
                    )
                } else {
                    uiState.showToast(
                        L10n.tr(
                            "Knot created · opened task window",
                            "已结绳创建 · 已打开独立任务窗口",
                            lang: lang
                        )
                    )
                }
            }
        }
    }
}

private struct ComposerOptionPillChrome: ViewModifier {
    let tint: Color
    let isActive: Bool
    let palette: KnottyPalette

    func body(content: Content) -> some View {
        content
            .padding(.horizontal, 9)
            .padding(.vertical, 4.5)
            .background(
                Capsule(style: .continuous)
                    .fill(isActive ? tint.opacity(0.13) : palette.inputBackground)
            )
            .overlay(
                Capsule(style: .continuous)
                    .strokeBorder(isActive ? tint.opacity(0.34) : palette.chipBorder, lineWidth: 0.7)
            )
    }
}
