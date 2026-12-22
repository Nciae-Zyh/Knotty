import KnottyCore
import SwiftUI

/// Settings overlay inside the expanded panel: Workspace Presets (NSOpenPanel),
/// Local CLI Agent Profiles, and Appearance / Behavior / Daemon controls.
struct SettingsView: View {
    @ObservedObject var store: KnottyStore
    @ObservedObject var uiState: KnottyUIState
    let palette: KnottyPalette

    // New Workspace Preset draft
    @LocalState private var wsName: String = ""
    @LocalState private var wsPath: String = ""
    @LocalState private var wsColor: String = KnottyConstants.defaultWorkspaceColor
    @LocalState private var wsDefaultAgentId: String = ""

    // New CLI Agent Profile draft
    @LocalState private var profName: String = ""
    @LocalState private var profCommand: String = ""
    @LocalState private var profArgs: String = "-p \"{{prompt}}\""
    @LocalState private var profSupportsStdin: Bool = true

    private var lang: AppLanguage {
        store.language
    }

    var body: some View {
        VStack(spacing: 0) {
            // Top bar with Back + 3 tabs
            HStack(spacing: 6) {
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

                tabButton(L10n.tr("Workspaces", "工作目录", lang: lang), tab: .workspaces)
                tabButton("CLI Agents", tab: .agents)
                tabButton(L10n.tr("Appearance", "外观与交互", lang: lang), tab: .appearance)

                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)

            Divider().overlay(palette.divider)

            // Prominent Bilingual Language Selector pinned right at the top of Settings
            languageSelectorBar
                .padding(.horizontal, 12)
                .padding(.top, 9)
                .padding(.bottom, 7)

            Divider().overlay(palette.divider)

            ScrollView(.vertical, showsIndicators: true) {
                VStack(alignment: .leading, spacing: 10) {
                    switch uiState.settingsTab {
                    case .workspaces:
                        workspacesTab
                    case .agents:
                        agentsTab
                    case .appearance:
                        appearanceTab
                    }
                }
                .padding(12)
            }
        }
    }

    private var languageSelectorBar: some View {
        HStack(spacing: 8) {
            HStack(spacing: 5.5) {
                Image(systemName: "globe")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(palette.indigo)
                Text("Language / 语言")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(palette.textPrimary)
            }

            Spacer(minLength: 8)

            Picker(
                "",
                selection: Binding(
                    get: { store.settings.language },
                    set: { next in
                        store.updateSettings(UpdateAppearanceSettingsInput(language: next), immediate: true)
                    }
                )
            ) {
                Text("English").tag(AppLanguage.en)
                Text("中文").tag(AppLanguage.zhCN)
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .frame(width: 148)
            .controlSize(.small)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(subcardShape)
    }

    private func tabButton(_ title: String, tab: SettingsTab) -> some View {
        let selected = (uiState.settingsTab == tab)
        return Button {
            uiState.settingsTab = tab
        } label: {
            Text(title)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(selected ? Color.white : palette.textSecondary)
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(
                    Capsule(style: .continuous)
                        .fill(selected ? palette.navyKnot : palette.chipBackground)
                )
        }
        .buttonStyle(.plain)
        .fixedSize()
    }

    // MARK: - Tab 1: Workspace Presets

    private var workspacesTab: some View {
        VStack(alignment: .leading, spacing: 9) {
            VStack(alignment: .leading, spacing: 8) {
                Text(L10n.tr("Add Workspace Preset", "添加常用工作目录预设", lang: lang))
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(palette.textPrimary)

                styledField(
                    L10n.tr("Name (e.g. acme-api)", "名称 (例如: acme-api)", lang: lang),
                    text: $wsName
                )

                HStack(spacing: 6) {
                    styledField(
                        L10n.tr("Directory path (e.g. /Users/demo/workspace/acme-api)", "目录路径 (例如: /Users/demo/workspace/acme-api)", lang: lang),
                        text: $wsPath,
                        monospace: true
                    )

                    Button {
                        let initial = wsPath.isEmpty ? store.settings.defaultWorkingDir : wsPath
                        DirectoryPicker.pickDirectory(initialPath: initial, lang: lang) { picked in
                            guard let picked else { return }
                            wsPath = picked
                            if wsName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                                wsName = formatDirBasename(picked)
                            }
                        }
                    } label: {
                        Image(systemName: "folder.badge.plus")
                            .font(.system(size: 12))
                            .foregroundStyle(palette.indigo)
                            .frame(width: 30, height: 26)
                            .background(
                                RoundedRectangle(cornerRadius: 7, style: .continuous)
                                    .fill(palette.indigo.opacity(0.12))
                            )
                    }
                    .buttonStyle(.plain)
                    .help(L10n.tr("Browse local folder (Finder)", "浏览本地目录 (Finder)", lang: lang))
                }

                HStack(spacing: 8) {
                    HStack(spacing: 5) {
                        ForEach(KnottyConstants.workspacePresetColors, id: \.self) { hex in
                            Button {
                                wsColor = hex
                            } label: {
                                Circle()
                                    .fill(Color(hex: hex))
                                    .frame(width: 15, height: 15)
                                    .overlay(
                                        Circle()
                                            .strokeBorder(
                                                wsColor == hex ? palette.textPrimary : Color.clear,
                                                lineWidth: 2
                                            )
                                    )
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    Spacer()

                    Picker("", selection: $wsDefaultAgentId) {
                        Text(L10n.tr("Default Agent: None", "默认 Agent: 无", lang: lang)).tag("")

                        Divider()

                        Section(L10n.tr("Desktop MCP", "桌面端 MCP", lang: lang)) {
                            Text(
                                "\(store.hasOnlineAntigravityAgent ? "●" : "○") \(KnottyConstants.antigravityDesktopMcpLabel(for: lang))"
                            )
                            .tag(KnottyConstants.antigravityDesktopMcpTargetId)

                            ForEach(store.onlineConnectedAgents) { agent in
                                Text("● \(agent.name) (\(agent.clientType))")
                                    .tag("\(KnottyConstants.mcpAgentTargetPrefix)\(agent.id)")
                            }
                        }

                        Divider()

                        Section(L10n.tr("Local CLI Agents", "本地 CLI Agents", lang: lang)) {
                            ForEach(store.agentProfiles) { profile in
                                Text(profile.name).tag(profile.id)
                            }
                        }
                    }
                    .labelsHidden()
                    .controlSize(.small)
                    .frame(maxWidth: 175)
                }

                Button {
                    addWorkspace()
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "plus")
                            .font(.system(size: 10, weight: .bold))
                        Text(L10n.tr("Save Workspace Preset", "保存工作目录预设", lang: lang))
                            .font(.system(size: 11, weight: .semibold))
                    }
                    .foregroundStyle(Color.white)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 6)
                    .background(
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .fill(canAddWorkspace ? palette.indigo : palette.textMuted.opacity(0.4))
                    )
                }
                .buttonStyle(.plain)
                .disabled(!canAddWorkspace)
            }
            .padding(11)
            .background(subcardShape)

            // Existing Presets List
            ForEach(store.workspaces) { ws in
                let fullDefaultLabel = formatWorkspaceDefaultAgentLabel(
                    ws.defaultAgentProfileId,
                    profiles: store.agentProfiles,
                    connectedAgents: store.connectedAgents,
                    language: lang
                )
                let compactBadgeLabel: String? = {
                    guard let fullDefaultLabel else { return nil }
                    if ws.defaultAgentProfileId == KnottyConstants.antigravityDesktopMcpTargetId {
                        return KnottyConstants.antigravityDesktopMcpShortLabel(for: lang)
                    }
                    return fullDefaultLabel
                }()
                let isMcpDefault = (parseWorkspaceDefaultAgent(ws.defaultAgentProfileId).kind == "mcp")

                HStack(spacing: 8) {
                    Circle()
                        .fill(Color(hex: ws.color))
                        .frame(width: 8, height: 8)

                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 5) {
                            Text(ws.name)
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(palette.textPrimary)
                                .lineLimit(1)

                            workspaceDefaultAgentMenu(
                                for: ws,
                                compactBadgeLabel: compactBadgeLabel,
                                fullDefaultLabel: fullDefaultLabel,
                                isMcpDefault: isMcpDefault
                            )
                        }
                        Text(ws.path)
                            .font(.system(size: 10, design: .monospaced))
                            .foregroundStyle(palette.textMuted)
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }

                    Spacer(minLength: 4)

                    Button {
                        Task { await store.deleteWorkspace(id: ws.id) }
                    } label: {
                        Image(systemName: "trash")
                            .font(.system(size: 10.5))
                            .foregroundStyle(palette.crimson)
                            .frame(width: 24, height: 24)
                            .background(RoundedRectangle(cornerRadius: 6).fill(palette.crimson.opacity(0.11)))
                    }
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .background(subcardShape)
            }
        }
    }

    private func workspaceDefaultAgentMenu(
        for ws: WorkspacePreset,
        compactBadgeLabel: String?,
        fullDefaultLabel: String?,
        isMcpDefault: Bool
    ) -> some View {
        let currentValue = ws.defaultAgentProfileId ?? ""
        return Menu {
            Button {
                updateWorkspaceDefaultAgent(ws, to: nil, label: L10n.tr("None", "无", lang: lang))
            } label: {
                Text("\(L10n.tr("Default Agent: None", "默认 Agent: 无", lang: lang))\(currentValue.isEmpty ? "  ✓" : "")")
            }

            Section(L10n.tr("Desktop MCP", "桌面端 MCP", lang: lang)) {
                let agySelected = (currentValue == KnottyConstants.antigravityDesktopMcpTargetId)
                let agyBadge = store.hasOnlineAntigravityAgent ? "●" : "○"
                Button {
                    updateWorkspaceDefaultAgent(
                        ws,
                        to: KnottyConstants.antigravityDesktopMcpTargetId,
                        label: KnottyConstants.antigravityDesktopMcpShortLabel(for: lang)
                    )
                } label: {
                    Text("\(agyBadge) \(KnottyConstants.antigravityDesktopMcpLabel(for: lang))\(agySelected ? "  ✓" : "")")
                }

                ForEach(store.onlineConnectedAgents) { agent in
                    let value = "\(KnottyConstants.mcpAgentTargetPrefix)\(agent.id)"
                    let isSelected = (currentValue == value)
                    Button {
                        updateWorkspaceDefaultAgent(ws, to: value, label: agent.name)
                    } label: {
                        Text("● \(agent.name) (\(agent.clientType))\(isSelected ? "  ✓" : "")")
                    }
                }
            }

            Section(L10n.tr("Local CLI Agents", "本地 CLI Agents", lang: lang)) {
                ForEach(store.agentProfiles) { profile in
                    let isSelected = (currentValue == profile.id)
                    let badge = profile.isDetected ? "●" : "○"
                    Button {
                        updateWorkspaceDefaultAgent(ws, to: profile.id, label: profile.name)
                    } label: {
                        Text("\(badge) \(profile.name)\(isSelected ? "  ✓" : "")")
                    }
                }
            }
        } label: {
            HStack(spacing: 3) {
                if isMcpDefault {
                    Circle()
                        .fill(
                            ws.defaultAgentProfileId == KnottyConstants.antigravityDesktopMcpTargetId
                                ? (store.hasOnlineAntigravityAgent ? palette.emerald : palette.indigo)
                                : palette.indigo
                        )
                        .frame(width: 5, height: 5)
                }
                Text(compactBadgeLabel ?? L10n.tr("Set Default Agent", "设默认 Agent", lang: lang))
                    .font(.system(size: 9.5, weight: isMcpDefault ? .semibold : .medium))
                    .foregroundStyle(
                        isMcpDefault
                            ? palette.indigo
                            : (compactBadgeLabel != nil ? palette.textSecondary : palette.textMuted)
                    )
                    .lineLimit(1)
                Image(systemName: "chevron.down")
                    .font(.system(size: 6.5, weight: .semibold))
                    .foregroundStyle(isMcpDefault ? palette.indigo.opacity(0.8) : palette.textMuted)
            }
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(
                Capsule(style: .continuous)
                    .fill(isMcpDefault ? palette.indigo.opacity(0.13) : palette.chipBackground)
            )
            .overlay(
                Capsule(style: .continuous)
                    .strokeBorder(
                        isMcpDefault ? palette.indigo.opacity(0.28) : palette.chipBorder.opacity(0.6),
                        lineWidth: 0.6
                    )
            )
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .fixedSize()
        .help(
            fullDefaultLabel.map {
                L10n.tr("Default Agent: \($0) (click to change)", "默认 Agent: \($0)（点击修改）", lang: lang)
            } ?? L10n.tr("Click to set a default agent for this workspace", "点击为该目录设置默认 Agent", lang: lang)
        )
    }

    private func updateWorkspaceDefaultAgent(_ ws: WorkspacePreset, to agentId: String?, label: String) {
        Task {
            await store.updateWorkspace(
                id: ws.id,
                UpdateWorkspacePresetInput(defaultAgentProfileId: .fromOptional(agentId))
            )
            uiState.showToast(
                L10n.tr(
                    "Set default agent for \"\(ws.name)\" to \(label)",
                    "已将「\(ws.name)」默认 Agent 设为 \(label)",
                    lang: lang
                )
            )
        }
    }

    private var canAddWorkspace: Bool {
        !wsName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !wsPath.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private func addWorkspace() {
        let name = wsName.trimmingCharacters(in: .whitespacesAndNewlines)
        let path = wsPath.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, !path.isEmpty else { return }
        let defaultId = wsDefaultAgentId.isEmpty ? nil : wsDefaultAgentId
        wsName = ""
        wsPath = ""
        Task {
            await store.createWorkspace(
                CreateWorkspacePresetInput(
                    name: name,
                    path: path,
                    defaultAgentProfileId: defaultId,
                    color: wsColor
                )
            )
            uiState.showToast(
                L10n.tr("Saved workspace preset \"\(name)\"", "已保存工作目录「\(name)」", lang: lang)
            )
        }
    }

    // MARK: - Tab 2: Local CLI Agent Profiles

    private var agentsTab: some View {
        VStack(alignment: .leading, spacing: 9) {
            // Brief execution mode banner at top of CLI Agents tab
            HStack(spacing: 8) {
                Circle()
                    .fill(
                        store.settings.executionMode == .tmux
                            ? (store.tmuxAvailable ? palette.emerald : palette.amber)
                            : palette.textMuted
                    )
                    .frame(width: 7.5, height: 7.5)

                VStack(alignment: .leading, spacing: 1.5) {
                    Text(
                        store.settings.executionMode == .tmux
                            ? L10n.tr(
                                "Execution Mode: tmux Windows (\(store.tmuxSessionName))",
                                "当前执行模式：tmux 子窗口 (\(store.tmuxSessionName))",
                                lang: lang
                            )
                            : L10n.tr("Execution Mode: Background Pipe", "当前执行模式：后台管道", lang: lang)
                    )
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(palette.textPrimary)
                    Text(
                        store.settings.executionMode == .tmux
                            ? (store.tmuxAvailable
                                ? L10n.tr(
                                    "tmux detected · click any task prompt to jump straight into iTerm2",
                                    "已检测到 tmux · 点击任务描述即可直接切入 iTerm2 查看",
                                    lang: lang
                                )
                                : L10n.tr(
                                    "tmux not found — automatically falls back to background execution",
                                    "未检测到 tmux，将自动回退为后台管道执行",
                                    lang: lang
                                ))
                            : L10n.tr(
                                "Silent background execution; inspect live logs inside each task window",
                                "静默后台执行，仅在独立任务窗口查看实时日志",
                                lang: lang
                            )
                    )
                    .font(.system(size: 9.8))
                    .foregroundStyle(palette.textMuted)
                }

                Spacer(minLength: 4)

                Button {
                    let next: ExecutionMode = (store.settings.executionMode == .tmux) ? .background : .tmux
                    store.setExecutionMode(next, immediate: true)
                    uiState.showToast(
                        next == .tmux
                            ? L10n.tr("Switched to tmux window execution mode", "已切换为 tmux 子窗口执行模式", lang: lang)
                            : L10n.tr("Switched to background pipe execution mode", "已切换为后台管道执行模式", lang: lang)
                    )
                } label: {
                    Text(
                        store.settings.executionMode == .tmux
                            ? L10n.tr("Background", "切后台", lang: lang)
                            : L10n.tr("Use tmux", "用 tmux", lang: lang)
                    )
                    .font(.system(size: 9.8, weight: .semibold))
                    .foregroundStyle(palette.indigo)
                    .padding(.horizontal, 7.5)
                    .padding(.vertical, 3.5)
                    .background(
                        Capsule(style: .continuous)
                            .fill(palette.indigo.opacity(0.12))
                    )
                }
                .buttonStyle(.plain)
                .fixedSize()
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(subcardShape)

            ForEach(store.agentProfiles) { profile in
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(profile.isDetected ? palette.emerald : palette.textMuted.opacity(0.55))
                            .frame(width: 7, height: 7)
                        Text(profile.name)
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(palette.textPrimary)
                        Text(
                            profile.isDetected
                                ? L10n.tr("Installed", "已安装", lang: lang)
                                : L10n.tr("Not Found", "未检测到", lang: lang)
                        )
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(profile.isDetected ? palette.emerald : palette.textMuted)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 1.5)
                        .background(
                            Capsule().fill(
                                (profile.isDetected ? palette.emerald : palette.textMuted).opacity(0.12)
                            )
                        )
                        Spacer()
                        if !profile.builtIn {
                            Button {
                                Task { await store.deleteAgentProfile(id: profile.id) }
                            } label: {
                                Image(systemName: "trash")
                                    .font(.system(size: 10))
                                    .foregroundStyle(palette.crimson)
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    if let interactive = profile.interactiveArgsTemplate {
                        let argsDisplay = interactive.isEmpty
                            ? L10n.tr("(interactive launch · injects prompt when ready)", "(空参启动对话 · 就绪后注入任务)", lang: lang)
                            : interactive.joined(separator: " ")
                        Text("tmux: \(profile.command) \(argsDisplay)")
                            .font(.system(size: 9.8, design: .monospaced))
                            .foregroundStyle(palette.emerald)
                            .lineLimit(1)
                            .truncationMode(.tail)
                    }

                    Text("\(profile.interactiveArgsTemplate != nil ? "bg: " : "")\(profile.command) \(profile.argsTemplate.joined(separator: " "))")
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(palette.textSecondary)
                        .lineLimit(1)
                        .truncationMode(.tail)

                    if !profile.description.isEmpty {
                        Text(profile.description)
                            .font(.system(size: 10))
                            .foregroundStyle(palette.textMuted)
                            .lineLimit(2)
                    }
                }
                .padding(10)
                .background(subcardShape)
            }

            // Add Custom CLI Agent Profile Form
            VStack(alignment: .leading, spacing: 7) {
                Text(L10n.tr("Add Custom CLI Agent", "添加自定义 CLI Agent", lang: lang))
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(palette.textPrimary)

                styledField(L10n.tr("Name (e.g. Goose / Aider Local)", "名称 (例如: Goose / Aider Local)", lang: lang), text: $profName)
                styledField(L10n.tr("Executable (e.g. goose)", "可执行命令 (例如: goose)", lang: lang), text: $profCommand, monospace: true)
                styledField(L10n.tr("Args template (supports {{prompt}})", "参数模板 (支持 {{prompt}})", lang: lang), text: $profArgs, monospace: true)

                Toggle(L10n.tr("Supports live stdin steering", "支持 stdin 实时引导 (Steer)", lang: lang), isOn: $profSupportsStdin)
                    .font(.system(size: 11))
                    .toggleStyle(.checkbox)

                Button {
                    addProfile()
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "plus")
                            .font(.system(size: 10, weight: .bold))
                        Text(L10n.tr("Add CLI Agent", "添加 CLI Agent", lang: lang))
                            .font(.system(size: 11, weight: .semibold))
                    }
                    .foregroundStyle(Color.white)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 6)
                    .background(
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .fill(canAddProfile ? palette.indigo : palette.textMuted.opacity(0.4))
                    )
                }
                .buttonStyle(.plain)
                .disabled(!canAddProfile)
            }
            .padding(11)
            .background(subcardShape)
        }
    }

    private var canAddProfile: Bool {
        !profName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !profCommand.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private func addProfile() {
        let name = profName.trimmingCharacters(in: .whitespacesAndNewlines)
        let cmd = profCommand.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, !cmd.isEmpty else { return }
        let args = parseCommandLineArgs(profArgs)
        profName = ""
        profCommand = ""
        Task {
            await store.createAgentProfile(
                CreateAgentProfileInput(
                    name: name,
                    command: cmd,
                    argsTemplate: args.isEmpty ? ["{{prompt}}"] : args,
                    description: "Custom CLI (\(cmd))",
                    supportsStdin: profSupportsStdin
                )
            )
            uiState.showToast(
                L10n.tr("Added custom CLI agent \"\(name)\"", "已添加自定义 CLI Agent「\(name)」", lang: lang)
            )
        }
    }

    private func parseCommandLineArgs(_ raw: String) -> [String] {
        var result: [String] = []
        var current = ""
        var inQuotes = false
        for ch in raw {
            if ch == "\"" {
                inQuotes.toggle()
            } else if ch.isWhitespace && !inQuotes {
                if !current.isEmpty {
                    result.append(current)
                    current = ""
                }
            } else {
                current.append(ch)
            }
        }
        if !current.isEmpty { result.append(current) }
        return result
    }

    // MARK: - Tab 3: Appearance, Behavior & Daemon Status

    private var appearanceTab: some View {
        VStack(alignment: .leading, spacing: 10) {
            // Opacity Controls
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text(L10n.tr("Cord Opacity", "绳结透明度", lang: lang))
                        .font(.system(size: 11.5, weight: .medium))
                    Spacer()
                    Text("\(Int((store.settings.cordOpacity * 100).rounded()))%")
                        .font(.system(size: 11, weight: .semibold, design: .monospaced))
                }
                Slider(
                    value: Binding(
                        get: { store.settings.cordOpacity },
                        set: { store.setCordOpacity($0, immediate: false) }
                    ),
                    in: KnottyConstants.cordOpacityMin...KnottyConstants.cordOpacityMax
                )

                HStack {
                    Text(L10n.tr("Glass Panel Opacity", "毛玻璃面板透明度", lang: lang))
                        .font(.system(size: 11.5, weight: .medium))
                    Spacer()
                    Text("\(Int((store.settings.panelOpacity * 100).rounded()))%")
                        .font(.system(size: 11, weight: .semibold, design: .monospaced))
                }
                Slider(
                    value: Binding(
                        get: { store.settings.panelOpacity },
                        set: { store.setPanelOpacity($0, immediate: false) }
                    ),
                    in: KnottyConstants.panelOpacityMin...KnottyConstants.panelOpacityMax
                )

                Toggle(
                    L10n.tr("Boost Cord Opacity on Hover", "悬停绳结时自动提亮", lang: lang),
                    isOn: Binding(
                        get: { store.settings.hoverOpacityBoost },
                        set: { store.setHoverOpacityBoost($0, immediate: true) }
                    )
                )
                .font(.system(size: 11.5))
                .toggleStyle(.switch)
                .controlSize(.mini)
            }
            .padding(11)
            .background(subcardShape)

            // CLI Execution Mode Selector (tmux interactive sub-windows vs background pipe)
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    Text(L10n.tr("CLI Execution Mode", "CLI 执行模式", lang: lang))
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(palette.textPrimary)
                    Spacer()
                    HStack(spacing: 4) {
                        Circle()
                            .fill(store.tmuxAvailable ? palette.emerald : palette.textMuted)
                            .frame(width: 6, height: 6)
                        Text(
                            store.tmuxAvailable
                                ? L10n.tr("● Ready (\(store.tmuxSessionName))", "● 可用 (\(store.tmuxSessionName))", lang: lang)
                                : L10n.tr("○ Not Installed", "○ 未安装", lang: lang)
                        )
                        .font(.system(size: 9.8, weight: .semibold))
                        .foregroundStyle(store.tmuxAvailable ? palette.emerald : palette.textMuted)
                    }
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(
                        Capsule(style: .continuous)
                            .fill((store.tmuxAvailable ? palette.emerald : palette.textMuted).opacity(0.12))
                    )
                }

                executionModeOptionCard(
                    mode: .tmux,
                    title: L10n.tr("tmux Interactive Windows", "tmux 子窗口", lang: lang),
                    icon: "terminal.fill",
                    badgeText: store.tmuxAvailable
                        ? L10n.tr("● Ready", "● 可用", lang: lang)
                        : L10n.tr("○ Missing", "○ 未安装", lang: lang),
                    badgeColor: store.tmuxAvailable ? palette.emerald : palette.amber,
                    subtitle: L10n.tr(
                        "Runs inside interactive tmux windows; click task prompt to jump into iTerm2",
                        "独立交互子窗口运行，点击任务描述直接切入 iTerm2 查看",
                        lang: lang
                    )
                )

                executionModeOptionCard(
                    mode: .background,
                    title: L10n.tr("Background Pipe", "后台管道", lang: lang),
                    icon: "rectangle.stack",
                    badgeText: nil,
                    badgeColor: palette.textMuted,
                    subtitle: L10n.tr(
                        "Silent background execution; inspect live logs inside each task window",
                        "静默后台执行，仅在独立任务窗口查看输出",
                        lang: lang
                    )
                )
            }
            .padding(11)
            .background(subcardShape)

            // Layout, Dock Edge, Theme & Sound
            VStack(alignment: .leading, spacing: 9) {
                settingRow(L10n.tr("Pin Task Hub on Top", "任务总览窗口置顶", lang: lang)) {
                    Toggle(
                        "",
                        isOn: Binding(
                            get: { uiState.isWorkspacePinnedOnTop },
                            set: { uiState.setWorkspacePinnedOnTop($0, showFeedback: false, lang: lang) }
                        )
                    )
                    .labelsHidden()
                    .toggleStyle(.switch)
                    .controlSize(.mini)
                }

                settingRow(L10n.tr("Dock Edge", "贴边停靠位置", lang: lang)) {
                    Picker(
                        "",
                        selection: Binding(
                            get: { store.settings.dockEdge },
                            set: { store.setDockEdge($0, immediate: true) }
                        )
                    ) {
                        Text(L10n.tr("Right", "右侧", lang: lang)).tag(DockEdge.right)
                        Text(L10n.tr("Left", "左侧", lang: lang)).tag(DockEdge.left)
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                    .frame(width: 120)
                    .controlSize(.small)
                }

                settingRow(L10n.tr("Knot Order", "绳结排列", lang: lang)) {
                    Picker(
                        "",
                        selection: Binding(
                            get: { store.settings.knotLayout },
                            set: { store.setKnotLayout($0, immediate: true) }
                        )
                    ) {
                        Text(L10n.tr("Done Bottom", "打结沉底", lang: lang)).tag(KnotLayout.settledBottom)
                        Text(L10n.tr("Done Top", "打结置顶", lang: lang)).tag(KnotLayout.settledTop)
                        Text(L10n.tr("By Time", "按创建时间", lang: lang)).tag(KnotLayout.chronological)
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                    .frame(width: 232)
                    .controlSize(.small)
                }

                settingRow(L10n.tr("Theme", "界面主题", lang: lang)) {
                    Picker(
                        "",
                        selection: Binding(
                            get: { store.settings.theme },
                            set: { store.setTheme($0, immediate: true) }
                        )
                    ) {
                        Text(L10n.tr("Light", "浅色", lang: lang)).tag(KnottyTheme.light)
                        Text(L10n.tr("Dark", "深色", lang: lang)).tag(KnottyTheme.dark)
                        Text(L10n.tr("System", "跟随系统", lang: lang)).tag(KnottyTheme.system)
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                    .frame(width: 176)
                    .controlSize(.small)
                }

                settingRow(L10n.tr("Tactile Knot Sounds", "结绳触感音效", lang: lang)) {
                    Toggle(
                        "",
                        isOn: Binding(
                            get: { store.settings.soundEnabled },
                            set: { store.setSoundEnabled($0, immediate: true) }
                        )
                    )
                    .labelsHidden()
                    .toggleStyle(.switch)
                    .controlSize(.mini)
                }

                settingRow(L10n.tr("Global New Task Shortcut", "全局新建任务快捷键", lang: lang)) {
                    Text("⌘ ⇧ K")
                        .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(palette.textPrimary)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(RoundedRectangle(cornerRadius: 6).fill(palette.chipBackground))
                }
            }
            .padding(11)
            .background(subcardShape)

            // Daemon Connection Status Card
            HStack(spacing: 8) {
                Circle()
                    .fill(
                        store.connectionMode == .live
                            ? palette.emerald
                            : (store.connectionMode == .connecting ? palette.amber : palette.textMuted)
                    )
                    .frame(width: 8, height: 8)

                VStack(alignment: .leading, spacing: 2) {
                    Text(
                        store.connectionMode == .live
                            ? L10n.tr("Live · Connected to Knotty Daemon", "Live · 已连接 Knotty Daemon", lang: lang)
                            : (store.connectionMode == .connecting
                                ? L10n.tr("Connecting to Daemon...", "正在连接 Daemon...", lang: lang)
                                : L10n.tr("Offline · Demo Mode", "Demo · 离线演示模式", lang: lang))
                    )
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(palette.textPrimary)
                    Text(store.client.baseURL.absoluteString)
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(palette.textMuted)
                }

                Spacer()

                Button(L10n.tr("Reconnect", "重连", lang: lang)) {
                    store.reconnect()
                    uiState.showToast(
                        L10n.tr("Reconnecting to Knotty Daemon...", "正在重新连接 Knotty Daemon...", lang: lang)
                    )
                }
                .controlSize(.small)
            }
            .padding(11)
            .background(subcardShape)
        }
    }

    private func executionModeOptionCard(
        mode: ExecutionMode,
        title: String,
        icon: String,
        badgeText: String?,
        badgeColor: Color,
        subtitle: String
    ) -> some View {
        let selected = (store.settings.executionMode == mode)
        return Button {
            store.setExecutionMode(mode, immediate: true)
            uiState.showToast(
                mode == .tmux
                    ? L10n.tr("Enabled tmux interactive window mode", "已启用 tmux 交互子窗口模式", lang: lang)
                    : L10n.tr("Switched to background pipe execution mode", "已切换为后台管道执行模式", lang: lang)
            )
        } label: {
            HStack(alignment: .top, spacing: 8) {
                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(selected ? palette.indigo : palette.textMuted)
                    .padding(.top, 1)

                VStack(alignment: .leading, spacing: 2.5) {
                    HStack(spacing: 5) {
                        Image(systemName: icon)
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(selected ? palette.indigo : palette.textSecondary)
                        Text(title)
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(palette.textPrimary)
                        if let badgeText {
                            Text(badgeText)
                                .font(.system(size: 9.2, weight: .semibold))
                                .foregroundStyle(badgeColor)
                                .padding(.horizontal, 5.5)
                                .padding(.vertical, 1.5)
                                .background(
                                    Capsule(style: .continuous)
                                        .fill(badgeColor.opacity(0.12))
                                )
                        }
                    }

                    Text(subtitle)
                        .font(.system(size: 10))
                        .foregroundStyle(palette.textMuted)
                        .fixedSize(horizontal: false, vertical: true)
                }

                Spacer(minLength: 0)
            }
            .padding(.horizontal, 9)
            .padding(.vertical, 7)
            .background(
                RoundedRectangle(cornerRadius: 9, style: .continuous)
                    .fill(selected ? palette.indigo.opacity(0.09) : palette.chipBackground.opacity(0.45))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 9, style: .continuous)
                    .strokeBorder(
                        selected ? palette.indigo.opacity(0.38) : palette.divider,
                        lineWidth: selected ? 1.0 : 0.7
                    )
            )
            .contentShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
        }
        .buttonStyle(.plain)
    }

    private func settingRow<Control: View>(_ label: String, @ViewBuilder control: () -> Control) -> some View {
        HStack {
            Text(label)
                .font(.system(size: 11.5, weight: .medium))
                .foregroundStyle(palette.textPrimary)
            Spacer()
            control()
        }
    }

    private func styledField(_ placeholder: String, text: Binding<String>, monospace: Bool = false) -> some View {
        TextField(placeholder, text: text)
            .textFieldStyle(.plain)
            .font(.system(size: 11, design: monospace ? .monospaced : .default))
            .foregroundStyle(palette.textPrimary)
            .padding(.horizontal, 8)
            .padding(.vertical, 5.5)
            .background(
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .fill(palette.inputBackground)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .strokeBorder(palette.inputBorder, lineWidth: 0.75)
            )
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
