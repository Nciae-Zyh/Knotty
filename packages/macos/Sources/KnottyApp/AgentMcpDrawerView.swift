import AppKit
import KnottyCore
import SwiftUI

/// Overlay drawer inside the expanded panel for live MCP reverse-control (connected agents,
/// task-linked quick-dispatch, pause/resume/cancel/steer, command log) and 1-click MCP setup configs.
struct AgentMcpDrawerView: View {
    @ObservedObject var store: KnottyStore
    @ObservedObject var uiState: KnottyUIState
    let palette: KnottyPalette

    @LocalState private var selectedClient: McpClientId = .antigravity
    @LocalState private var transport: TransportChoice = .http
    @LocalState private var copiedKey: String? = nil
    @LocalState private var dispatchDrafts: [String: String] = [:]
    @LocalState private var steerDrafts: [String: String] = [:]

    enum TransportChoice: String, CaseIterable {
        case http
        case stdio
    }

    private var activeClientEntry: McpClientConfigEntry {
        store.mcpConfigs.entry(for: selectedClient)
    }

    private var effectiveTransport: TransportChoice {
        (transport == .http && activeClientEntry.httpJson != nil) ? .http : .stdio
    }

    private var displayedJson: String {
        if effectiveTransport == .http, let httpJson = activeClientEntry.httpJson {
            return httpJson
        }
        return activeClientEntry.stdioJson
    }

    private var lang: AppLanguage {
        store.language
    }

    var body: some View {
        VStack(spacing: 0) {
            // Drawer Sub-Header & Tabs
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

                tabButton(
                    title: L10n.tr(
                        "MCP Agents (\(store.onlineConnectedAgents.count))",
                        "反向控制 Agents (\(store.onlineConnectedAgents.count))",
                        lang: lang
                    ),
                    selected: uiState.mcpDrawerTab == .agents
                ) {
                    uiState.mcpDrawerTab = .agents
                }

                tabButton(
                    title: L10n.tr("MCP Setup", "MCP 接入配置", lang: lang),
                    selected: uiState.mcpDrawerTab == .setup
                ) {
                    uiState.mcpDrawerTab = .setup
                }

                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)

            Divider().overlay(palette.divider)

            ScrollView(.vertical, showsIndicators: true) {
                VStack(alignment: .leading, spacing: 10) {
                    if uiState.mcpDrawerTab == .agents {
                        agentsTabContent
                    } else {
                        setupTabContent
                    }
                }
                .padding(12)
            }
        }
    }

    private func tabButton(title: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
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

    // MARK: - Tab 1: Connected External MCP Agents & Reverse Control

    private var hasOnlineAntigravityAgent: Bool {
        store.hasOnlineAntigravityAgent
    }

    @ViewBuilder
    private var agentsTabContent: some View {
        if !hasOnlineAntigravityAgent {
            antigravityDesktopQuickConnectCard
        }

        if store.connectedAgents.isEmpty {
            VStack(spacing: 7) {
                Image(systemName: "antenna.radiowaves.left.and.right")
                    .font(.system(size: 20))
                    .foregroundStyle(palette.textMuted)
                Text(L10n.tr("No External MCP Agents Connected", "暂无已连接的外部 MCP Agent", lang: lang))
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(palette.textPrimary)
                Text(
                    L10n.tr(
                        "Open \"MCP Setup\" to copy one-click configs for Antigravity, Claude Code, or Cursor for live reverse control.",
                        "切换到「MCP 接入配置」一键复制配置到 Antigravity、Claude Code 或 Cursor 即可实时反向控制。",
                        lang: lang
                    )
                )
                .font(.system(size: 11))
                .foregroundStyle(palette.textSecondary)
                .multilineTextAlignment(.center)
                Button(L10n.tr("View MCP Setup", "查看 MCP 接入配置", lang: lang)) {
                    uiState.mcpDrawerTab = .setup
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
                .tint(palette.indigo)
                .padding(.top, 2)
            }
            .frame(maxWidth: .infinity)
            .padding(18)
            .background(subcardShape)
        } else {
            ForEach(store.connectedAgents) { agent in
                agentCard(agent)
            }
        }

        // Recent Control Commands Log
        if !store.commands.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                Text(L10n.tr("Recent Control Commands", "最近控制指令", lang: lang))
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(palette.textSecondary)
                    .padding(.top, 2)

                ForEach(store.commands.prefix(6)) { cmd in
                    commandRow(cmd)
                }
            }
        }
    }

    private var antigravityDesktopQuickConnectCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: "sparkles")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(palette.indigo)
                Text(L10n.tr("Connect Antigravity Desktop", "联动桌面版 Antigravity", lang: lang))
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(palette.textPrimary)
                Spacer(minLength: 4)
                Text(L10n.tr("Sidebar Dispatch", "可见对话派发", lang: lang))
                    .font(.system(size: 9.5, weight: .semibold))
                    .foregroundStyle(palette.indigo)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(Capsule().fill(palette.indigo.opacity(0.12)))
                    .fixedSize()
            }

            Text(
                L10n.tr(
                    "Built-in agy CLI handles background runs; send /knotty in Antigravity Desktop so dispatched tasks appear visibly in the sidebar with live progress.",
                    "内置 agy CLI 适合后台快速执行；在 Antigravity 桌面端发送 /knotty 上线后，Knotty 派发的任务会直接作为可见对话出现在侧边栏并实时回传进度。",
                    lang: lang
                )
            )
            .font(.system(size: 10.5))
            .foregroundStyle(palette.textSecondary)
            .fixedSize(horizontal: false, vertical: true)

            Button {
                openAntigravityAndCopySlashCommand()
            } label: {
                HStack(spacing: 5) {
                    Image(systemName: "arrow.up.forward.app.fill")
                        .font(.system(size: 10.5, weight: .semibold))
                    Text(L10n.tr("Open Antigravity & Copy /knotty", "打开 Antigravity 并复制 /knotty", lang: lang))
                        .font(.system(size: 11, weight: .semibold))
                }
                .foregroundStyle(Color.white)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 6.5)
                .background(
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .fill(palette.indigo)
                )
            }
            .buttonStyle(.plain)
        }
        .padding(11)
        .background(
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .fill(palette.indigo.opacity(0.07))
                .overlay(
                    RoundedRectangle(cornerRadius: 11, style: .continuous)
                        .strokeBorder(palette.indigo.opacity(0.24), lineWidth: 0.8)
                )
        )
    }

    private func openAntigravityAndCopySlashCommand() {
        uiState.openAntigravityDesktopWithSlashCommand(lang: lang)
    }

    private func agentCard(_ agent: ConnectedAgent) -> some View {
        let statusColor = agentStatusColor(agent.status)
        let dirName = formatDirBasename(agent.workingDir)

        return VStack(alignment: .leading, spacing: 8) {
            // Top Identity Row
            HStack(spacing: 6) {
                Image(systemName: "cpu.fill")
                    .font(.system(size: 12))
                    .foregroundStyle(statusColor)
                Text(agent.name)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(palette.textPrimary)
                    .lineLimit(1)
                Text(agent.clientType)
                    .font(.system(size: 9.5, weight: .medium))
                    .foregroundStyle(palette.textSecondary)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(Capsule().fill(palette.indigo.opacity(0.10)))
                    .fixedSize()

                Spacer(minLength: 4)

                HStack(spacing: 4) {
                    Circle()
                        .fill(statusColor)
                        .frame(width: 6, height: 6)
                    Text(agent.status.rawValue)
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(statusColor)
                }
                .fixedSize()
            }

            // Directory & Heartbeat Row
            HStack {
                HStack(spacing: 4) {
                    Image(systemName: "folder.fill")
                        .font(.system(size: 9.5))
                    Text(dirName.isEmpty ? L10n.tr("No folder", "未指定目录", lang: lang) : dirName)
                        .lineLimit(1)
                }
                Spacer()
                Text(
                    L10n.tr(
                        "Heartbeat \(formatRelativeTime(agent.lastHeartbeatAt, language: lang))",
                        "心跳 \(formatRelativeTime(agent.lastHeartbeatAt, language: lang))",
                        lang: lang
                    )
                )
            }
            .font(.system(size: 10.5))
            .foregroundStyle(palette.textMuted)

            if agent.isOnline {
                // Reverse-Control Quick Buttons (routed through task handlers when currentTaskId exists)
                HStack(spacing: 6) {
                    controlPill(L10n.tr("Pause", "暂停", lang: lang), icon: "pause.fill", tint: palette.amber) {
                        Task {
                            if let tid = agent.currentTaskId {
                                await store.pauseTask(id: tid)
                            } else {
                                await store.sendAgentCommand(agentId: agent.id, type: .pause)
                            }
                            uiState.showToast(
                                L10n.tr("Sent pause command to \(agent.name)", "已向 \(agent.name) 发送暂停指令", lang: lang)
                            )
                        }
                    }

                    controlPill(L10n.tr("Resume", "恢复", lang: lang), icon: "play.fill", tint: palette.indigo) {
                        Task {
                            if let tid = agent.currentTaskId {
                                await store.resumeTask(id: tid)
                            } else {
                                await store.sendAgentCommand(agentId: agent.id, type: .resume)
                            }
                            uiState.showToast(
                                L10n.tr("Sent resume command to \(agent.name)", "已向 \(agent.name) 发送恢复指令", lang: lang)
                            )
                        }
                    }

                    controlPill(L10n.tr("Cancel", "取消", lang: lang), icon: "stop.fill", tint: palette.crimson) {
                        Task {
                            if let tid = agent.currentTaskId {
                                await store.cancelTask(id: tid)
                            } else {
                                await store.sendAgentCommand(agentId: agent.id, type: .cancel)
                            }
                            uiState.showToast(
                                L10n.tr("Sent cancel command to \(agent.name)", "已向 \(agent.name) 发送取消指令", lang: lang)
                            )
                        }
                    }

                    Spacer(minLength: 0)
                }

                // Task-linked Quick Dispatch input
                HStack(spacing: 5) {
                    TextField(
                        L10n.tr("Dispatch a task directly to this MCP agent...", "直接派发任务给该 MCP Agent...", lang: lang),
                        text: Binding(
                            get: { dispatchDrafts[agent.id] ?? "" },
                            set: { dispatchDrafts[agent.id] = $0 }
                        )
                    )
                    .textFieldStyle(.plain)
                    .font(.system(size: 11))
                    .foregroundStyle(palette.textPrimary)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 5)
                    .background(
                        RoundedRectangle(cornerRadius: 7, style: .continuous)
                            .fill(palette.inputBackground)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 7, style: .continuous)
                            .strokeBorder(palette.inputBorder, lineWidth: 0.75)
                    )
                    .onSubmit {
                        submitQuickDispatch(for: agent)
                    }

                    Button {
                        submitQuickDispatch(for: agent)
                    } label: {
                        Text(L10n.tr("Dispatch", "派发", lang: lang))
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(Color.white)
                            .padding(.horizontal, 9)
                            .padding(.vertical, 5)
                            .background(
                                RoundedRectangle(cornerRadius: 7, style: .continuous)
                                    .fill(palette.indigo)
                            )
                    }
                    .buttonStyle(.plain)
                    .fixedSize()
                }

                // Real-time Steer Input
                HStack(spacing: 5) {
                    TextField(
                        L10n.tr("Send live steering instruction...", "发送实时引导指令 (Steer)...", lang: lang),
                        text: Binding(
                            get: { steerDrafts[agent.id] ?? "" },
                            set: { steerDrafts[agent.id] = $0 }
                        )
                    )
                    .textFieldStyle(.plain)
                    .font(.system(size: 11))
                    .foregroundStyle(palette.textPrimary)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 5)
                    .background(
                        RoundedRectangle(cornerRadius: 7, style: .continuous)
                            .fill(palette.inputBackground)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 7, style: .continuous)
                            .strokeBorder(palette.inputBorder, lineWidth: 0.75)
                    )
                    .onSubmit {
                        submitAgentSteer(for: agent)
                    }

                    Button {
                        submitAgentSteer(for: agent)
                    } label: {
                        Image(systemName: "paperplane.fill")
                            .font(.system(size: 10))
                            .foregroundStyle(palette.amber)
                            .frame(width: 28, height: 24)
                            .background(
                                RoundedRectangle(cornerRadius: 7, style: .continuous)
                                    .fill(palette.amber.opacity(0.14))
                            )
                    }
                    .buttonStyle(.plain)
                    .fixedSize()
                }
            }
        }
        .padding(11)
        .background(subcardShape)
    }

    private func submitQuickDispatch(for agent: ConnectedAgent) {
        let prompt = (dispatchDrafts[agent.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !prompt.isEmpty else { return }
        dispatchDrafts[agent.id] = ""
        let dir = agent.workingDir ?? (store.settings.defaultWorkingDir.isEmpty ? nil : store.settings.defaultWorkingDir)
        Task {
            _ = await store.createTask(
                CreateTaskInput(
                    title: prompt,
                    workingDir: dir,
                    agentTarget: .mcp(agentId: agent.id),
                    autoDispatch: true
                )
            )
            uiState.showToast(
                L10n.tr("Created knot & dispatched to \(agent.name)", "已创建结绳并派发至 \(agent.name)", lang: lang)
            )
        }
    }

    private func submitAgentSteer(for agent: ConnectedAgent) {
        let msg = (steerDrafts[agent.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !msg.isEmpty else { return }
        steerDrafts[agent.id] = ""
        Task {
            if let tid = agent.currentTaskId {
                await store.steerTask(id: tid, message: msg)
            } else {
                await store.sendAgentCommand(
                    agentId: agent.id,
                    type: .steer,
                    payload: ["message": .string(msg)],
                    taskId: nil
                )
            }
            uiState.showToast(
                L10n.tr("Sent steer instruction to \(agent.name)", "已发送引导指令至 \(agent.name)", lang: lang)
            )
        }
    }

    private func commandRow(_ cmd: ControlCommand) -> some View {
        let statusTone: Color = {
            switch cmd.status {
            case .acked: return palette.emerald
            case .failed, .expired: return palette.crimson
            case .delivered: return palette.indigo
            case .queued: return palette.amber
            }
        }()

        let detailText: String = {
            if let msg = cmd.payload["message"]?.stringValue, !msg.isEmpty {
                return msg
            }
            if let title = cmd.payload["title"]?.stringValue, !title.isEmpty {
                return title
            }
            return cmd.result?.displaySummary ?? cmd.agentId
        }()

        return HStack(alignment: .top, spacing: 7) {
            Text(cmd.type.rawValue)
                .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                .foregroundStyle(palette.indigo)
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .background(RoundedRectangle(cornerRadius: 5).fill(palette.indigo.opacity(0.11)))
                .fixedSize()

            VStack(alignment: .leading, spacing: 2) {
                Text(detailText)
                    .font(.system(size: 10.5))
                    .foregroundStyle(palette.textPrimary)
                    .lineLimit(2)
                Text(formatRelativeTime(cmd.createdAt, language: lang))
                    .font(.system(size: 9.5))
                    .foregroundStyle(palette.textMuted)
            }

            Spacer(minLength: 4)

            Text(cmd.status.rawValue)
                .font(.system(size: 9.5, weight: .semibold))
                .foregroundStyle(statusTone)
                .fixedSize()
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 7)
        .background(subcardShape)
    }

    // MARK: - Tab 2: MCP Setup Configs

    private var setupTabContent: some View {
        VStack(alignment: .leading, spacing: 10) {
            // Streamable HTTP Endpoint Banner
            VStack(alignment: .leading, spacing: 5) {
                Text(L10n.tr("Streamable HTTP MCP Endpoint", "Streamable HTTP MCP 地址", lang: lang))
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(palette.textSecondary)

                HStack(spacing: 6) {
                    Text(store.mcpConfigs.mcpHttpUrl)
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(palette.textPrimary)
                        .textSelection(.enabled)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Spacer(minLength: 4)
                    copyButton(
                        key: "http-url",
                        text: store.mcpConfigs.mcpHttpUrl,
                        toast: L10n.tr("Copied Streamable HTTP URL", "已复制 Streamable HTTP URL", lang: lang)
                    )
                }
            }
            .padding(10)
            .background(subcardShape)

            // Client Selector Tabs
            HStack(spacing: 5) {
                ForEach(McpClientId.allCases, id: \.self) { cid in
                    let entry = store.mcpConfigs.entry(for: cid)
                    let isSelected = (selectedClient == cid)
                    Button {
                        selectedClient = cid
                    } label: {
                        Text(entry.label)
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(isSelected ? Color.white : palette.textSecondary)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4.5)
                            .background(
                                RoundedRectangle(cornerRadius: 7, style: .continuous)
                                    .fill(isSelected ? palette.indigo : palette.chipBackground)
                            )
                    }
                    .buttonStyle(.plain)
                    .fixedSize()
                }
            }

            // Config Card
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(activeClientEntry.label)
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(palette.textPrimary)
                        Text(activeClientEntry.configPathHint)
                            .font(.system(size: 9.5, design: .monospaced))
                            .foregroundStyle(palette.textMuted)
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }
                    Spacer()

                    if activeClientEntry.httpJson != nil {
                        Picker("", selection: $transport) {
                            Text("HTTP").tag(TransportChoice.http)
                            Text("Stdio").tag(TransportChoice.stdio)
                        }
                        .pickerStyle(.segmented)
                        .labelsHidden()
                        .frame(width: 104)
                        .controlSize(.mini)
                    }
                }

                // JSON Snippet Box
                VStack(alignment: .trailing, spacing: 6) {
                    ScrollView(.horizontal, showsIndicators: false) {
                        Text(displayedJson)
                            .font(.system(size: 10.2, design: .monospaced))
                            .foregroundStyle(Color(hex: "#E5EAF5"))
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }

                    copyButton(
                        key: "json-\(selectedClient.rawValue)-\(effectiveTransport.rawValue)",
                        text: displayedJson,
                        label: L10n.tr("Copy JSON Config", "复制 JSON 配置", lang: lang),
                        toast: L10n.tr("Copied \(activeClientEntry.label) MCP config", "已复制 \(activeClientEntry.label) MCP 配置", lang: lang)
                    )
                }
                .padding(10)
                .background(
                    RoundedRectangle(cornerRadius: 9, style: .continuous)
                        .fill(palette.consoleBg)
                )

                Text(activeClientEntry.notes)
                    .font(.system(size: 10.2))
                    .foregroundStyle(palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)

                // CLI quick commands (e.g. Claude Code)
                if let cli = activeClientEntry.cliCommands {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(L10n.tr("CLI Quick Setup Commands", "CLI 一键接入命令", lang: lang))
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(palette.textSecondary)

                        if let httpCmd = cli.http {
                            cliSnippetRow(label: "HTTP", command: httpCmd, key: "cli-http")
                        }
                        if let stdioCmd = cli.stdio {
                            cliSnippetRow(label: "Stdio", command: stdioCmd, key: "cli-stdio")
                        }
                    }
                    .padding(.top, 2)
                }
            }
            .padding(11)
            .background(subcardShape)
        }
    }

    private func cliSnippetRow(label: String, command: String, key: String) -> some View {
        HStack(spacing: 6) {
            Text(label)
                .font(.system(size: 9.5, weight: .semibold))
                .foregroundStyle(palette.indigo)
                .frame(width: 34, alignment: .leading)
            Text(command)
                .font(.system(size: 9.8, design: .monospaced))
                .foregroundStyle(palette.textPrimary)
                .lineLimit(1)
                .truncationMode(.middle)
                .textSelection(.enabled)
            Spacer(minLength: 4)
            copyButton(
                key: key,
                text: command,
                toast: L10n.tr("Copied \(label) CLI command", "已复制 \(label) CLI 命令", lang: lang)
            )
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 6)
        .background(
            RoundedRectangle(cornerRadius: 7, style: .continuous)
                .fill(palette.chipBackground)
        )
    }

    // MARK: - Helpers

    private var subcardShape: some View {
        RoundedRectangle(cornerRadius: 11, style: .continuous)
            .fill(palette.subcardBackground)
            .overlay(
                RoundedRectangle(cornerRadius: 11, style: .continuous)
                    .strokeBorder(palette.divider, lineWidth: 0.75)
            )
    }

    private func controlPill(_ title: String, icon: String, tint: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 3.5) {
                Image(systemName: icon)
                    .font(.system(size: 8.5, weight: .semibold))
                Text(title)
                    .font(.system(size: 10.5, weight: .semibold))
            }
            .foregroundStyle(tint)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .fill(tint.opacity(0.12))
            )
        }
        .buttonStyle(.plain)
        .fixedSize()
    }

    private func copyButton(key: String, text: String, label: String? = nil, toast: String) -> some View {
        let isCopied = (copiedKey == key)
        let resolvedLabel = label ?? L10n.tr("Copy", "复制", lang: lang)
        return Button {
            uiState.copyToClipboard(text, toast: toast)
            copiedKey = key
            Task {
                try? await Task.sleep(nanoseconds: 1_500_000_000)
                if copiedKey == key {
                    copiedKey = nil
                }
            }
        } label: {
            HStack(spacing: 3.5) {
                Image(systemName: isCopied ? "checkmark" : "doc.on.doc")
                    .font(.system(size: 9.5, weight: .semibold))
                Text(isCopied ? L10n.tr("Copied", "已复制", lang: lang) : resolvedLabel)
                    .font(.system(size: 10, weight: .semibold))
            }
            .foregroundStyle(isCopied ? palette.emerald : palette.indigo)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(
                Capsule(style: .continuous)
                    .fill((isCopied ? palette.emerald : palette.indigo).opacity(0.14))
            )
        }
        .buttonStyle(.plain)
        .fixedSize()
    }

    private func agentStatusColor(_ status: ConnectedAgentStatus) -> Color {
        switch status {
        case .busy: return palette.indigo
        case .paused: return palette.amber
        case .idle: return palette.emerald
        case .disconnected: return palette.textMuted
        }
    }
}
