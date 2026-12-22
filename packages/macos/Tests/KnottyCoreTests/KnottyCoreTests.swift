import Foundation
import Testing
@testable import KnottyCore

// MARK: - Helpers

private func pickFreeLocalPort() throws -> Int {
    let sock = socket(AF_INET, SOCK_STREAM, 0)
    guard sock >= 0 else {
        throw POSIXError(.ENFILE)
    }
    defer { close(sock) }

    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = 0
    addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))

    let bindResult = withUnsafePointer(to: &addr) { ptr in
        ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
            bind(sock, sockPtr, socklen_t(MemoryLayout<sockaddr_in>.size))
        }
    }
    guard bindResult == 0 else {
        throw POSIXError(.EADDRINUSE)
    }

    var boundAddr = sockaddr_in()
    var len = socklen_t(MemoryLayout<sockaddr_in>.size)
    let nameResult = withUnsafeMutablePointer(to: &boundAddr) { ptr in
        ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
            getsockname(sock, sockPtr, &len)
        }
    }
    guard nameResult == 0 else {
        throw POSIXError(.EIO)
    }

    return Int(UInt16(bigEndian: boundAddr.sin_port))
}

private func waitUntil(
    timeout: TimeInterval = 5.0,
    pollIntervalMs: UInt64 = 50,
    _ predicate: @Sendable () async -> Bool
) async -> Bool {
    let deadline = Date().addingTimeInterval(timeout)
    while Date() < deadline {
        if await predicate() {
            return true
        }
        try? await Task.sleep(nanoseconds: pollIntervalMs * 1_000_000)
    }
    return await predicate()
}

// MARK: - 1. Codable & Wire-Format Tests

@Suite("KnottyCore Models & Wire Format")
struct ModelCodableTests {
    @Test("AgentTarget encodes and decodes all three discriminated union variants")
    func agentTargetRoundTrip() throws {
        let cases: [(AgentTarget, String)] = [
            (.none, #"{"kind":"none"}"#),
            (.cli(profileId: "claude"), #"{"kind":"cli","profileId":"claude"}"#),
            (.mcp(agentId: "agent-42"), #"{"agentId":"agent-42","kind":"mcp"}"#),
        ]

        let decoder = JSONDecoder()
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]

        for (expected, json) in cases {
            let decoded = try decoder.decode(AgentTarget.self, from: Data(json.utf8))
            #expect(decoded == expected)

            let reencoded = try encoder.encode(decoded)
            let redecoded = try decoder.decode(AgentTarget.self, from: reencoded)
            #expect(redecoded == expected)
            #expect(String(data: reencoded, encoding: .utf8) == json)
        }
    }

    @Test("JSONValue distinguishes bool, int, double, string, null, array, and object")
    func jsonValueRoundTrip() throws {
        let raw = """
        {
          "flagTrue": true,
          "flagFalse": false,
          "count": 42,
          "ratio": 0.75,
          "text": "knotty",
          "empty": null,
          "list": [1, "two", false, null],
          "nested": {"ok": true}
        }
        """
        let decoded = try JSONDecoder().decode(JSONValue.self, from: Data(raw.utf8))
        #expect(decoded["flagTrue"] == .bool(true))
        #expect(decoded["flagFalse"] == .bool(false))
        #expect(decoded["count"] == .int(42))
        #expect(decoded["ratio"] == .double(0.75))
        #expect(decoded["text"] == .string("knotty"))
        #expect(decoded["empty"] == .null)
        #expect(decoded["list"] == .array([.int(1), .string("two"), .bool(false), .null]))
        #expect(decoded["nested"]?["ok"] == .bool(true))

        let reencoded = try JSONEncoder().encode(decoded)
        let roundTripped = try JSONDecoder().decode(JSONValue.self, from: reencoded)
        #expect(roundTripped == decoded)
    }

    @Test("NullablePatch distinguishes omit vs explicit JSON null vs value")
    func nullablePatchEncoding() throws {
        let patch = UpdateTaskInput(
            status: .pending,
            workingDir: .omit,
            progress: .null,
            progressNote: .value("reset")
        )
        let data = try JSONEncoder().encode(patch)
        let obj = try JSONDecoder().decode([String: JSONValue].self, from: data)
        #expect(obj["status"] == .string("pending"))
        #expect(obj["workingDir"] == nil) // key omitted!
        #expect(obj["progress"] == .null) // explicit JSON null!
        #expect(obj["progressNote"] == .string("reset"))
    }

    @Test("ControlCommand decodes string, object, and null results")
    func controlCommandResultVariants() throws {
        let baseJSON = { (resultLiteral: String) in
            """
            {
              "id": "cmd-1",
              "agentId": "agent-1",
              "taskId": "task-1",
              "type": "steer",
              "payload": {"message": "focus on tests", "retries": 2},
              "status": "acked",
              "createdAt": "2026-01-01T00:00:00.000Z",
              "deliveredAt": "2026-01-01T00:00:01.000Z",
              "ackedAt": "2026-01-01T00:00:02.000Z",
              "result": \(resultLiteral)
            }
            """
        }

        let decoder = JSONDecoder()
        let strCmd = try decoder.decode(ControlCommand.self, from: Data(baseJSON(#""applied""#).utf8))
        #expect(strCmd.result == .string("applied"))
        #expect(strCmd.payload["retries"] == .int(2))

        let objCmd = try decoder.decode(ControlCommand.self, from: Data(baseJSON(#"{"completed":true,"progress":100}"#).utf8))
        #expect(objCmd.result == .object(["completed": .bool(true), "progress": .int(100)]))

        let nullCmd = try decoder.decode(ControlCommand.self, from: Data(baseJSON("null").utf8))
        #expect(nullCmd.result == nil)
    }

    @Test("AppearanceSettings fills defaults when decoding partial JSON")
    func appearanceSettingsDefaults() throws {
        let partial = try JSONDecoder().decode(AppearanceSettings.self, from: Data(#"{"cordOpacity":0.5,"theme":"dark"}"#.utf8))
        #expect(partial.cordOpacity == 0.5)
        #expect(partial.theme == .dark)
        #expect(partial.panelOpacity == 0.88)
        #expect(partial.hoverOpacityBoost == true)
        #expect(partial.hoverOpacityTarget == 0.96)
        #expect(partial.dockEdge == .right)
        #expect(partial.cordX == nil)
        #expect(partial.cordY == 28)
        #expect(partial.knotLayout == .settledBottom)
        #expect(partial.soundEnabled == true)
        #expect(partial.executionMode == .tmux)
        #expect(partial.panelWidthMode == .wide)
        #expect(partial.language == .en)
    }

    @Test("AppLanguage defaults to en, decodes zh-CN and legacy JSON safely, and patches cleanly")
    func appLanguageCodable() throws {
        let decoder = JSONDecoder()
        let encoder = JSONEncoder()

        // 1. Legacy state JSON without `language` defaults cleanly to `.en`
        let legacy = try decoder.decode(AppearanceSettings.self, from: Data(#"{}"#.utf8))
        #expect(legacy.language == .en)

        // 2. Unknown future language value falls back safely to `.en` instead of failing decode
        let unknown = try decoder.decode(
            AppearanceSettings.self,
            from: Data(#"{"language":"fr-FR"}"#.utf8)
        )
        #expect(unknown.language == .en)

        // 3. Explicit `"zh-CN"` and `"en"` decode cleanly
        let zhSettings = try decoder.decode(
            AppearanceSettings.self,
            from: Data(#"{"language":"zh-CN"}"#.utf8)
        )
        #expect(zhSettings.language == .zhCN)

        let enSettings = try decoder.decode(
            AppearanceSettings.self,
            from: Data(#"{"language":"en"}"#.utf8)
        )
        #expect(enSettings.language == .en)

        // 4. UpdateAppearanceSettingsInput patch encoding, merge & apply
        let patch = UpdateAppearanceSettingsInput(language: .zhCN)
        #expect(!patch.isEmpty)
        let applied = patch.applied(to: AppearanceSettings.defaults())
        #expect(applied.language == .zhCN)

        let obj = try decoder.decode([String: JSONValue].self, from: try encoder.encode(patch))
        #expect(obj["language"] == .string("zh-CN"))

        var merged = UpdateAppearanceSettingsInput(cordOpacity: 0.7)
        merged.merge(with: patch)
        #expect(merged.language == .zhCN)
        #expect(merged.cordOpacity == 0.7)
    }

    @Test("PanelWidthMode defaults to wide, decodes compact, and patches cleanly")
    func panelWidthModeCodable() throws {
        let decoder = JSONDecoder()
        let encoder = JSONEncoder()

        let legacy = try decoder.decode(AppearanceSettings.self, from: Data(#"{}"#.utf8))
        #expect(legacy.panelWidthMode == .wide)

        let compact = try decoder.decode(
            AppearanceSettings.self,
            from: Data(#"{"panelWidthMode":"compact"}"#.utf8)
        )
        #expect(compact.panelWidthMode == .compact)

        let patch = UpdateAppearanceSettingsInput(panelWidthMode: .compact)
        #expect(!patch.isEmpty)
        let applied = patch.applied(to: AppearanceSettings.defaults())
        #expect(applied.panelWidthMode == .compact)

        let obj = try decoder.decode([String: JSONValue].self, from: try encoder.encode(patch))
        #expect(obj["panelWidthMode"] == .string("compact"))

        var merged = UpdateAppearanceSettingsInput(cordOpacity: 0.7)
        merged.merge(with: patch)
        #expect(merged.panelWidthMode == .compact)
        #expect(merged.cordOpacity == 0.7)
    }

    @Test("AgentLaunchOptions, AgentCapabilitiesResponse, and task option patches encode/decode cleanly")
    func agentOptionsAndCapabilitiesCodable() throws {
        let decoder = JSONDecoder()
        let encoder = JSONEncoder()

        // 1. Normalization & isEmpty
        #expect(AgentLaunchOptions().isEmpty == true)
        #expect(AgentLaunchOptions(model: "  ", effort: "", extraFlags: [" ", ""]).isEmpty == true)
        let dirty = AgentLaunchOptions(
            model: " gpt-5.4 ",
            effort: "xhigh",
            permissionMode: "  ",
            workflow: "/goal",
            extraFlags: ["--search", "--search", "  ", "--worktree"]
        )
        #expect(!dirty.isEmpty)
        let cleaned = try #require(dirty.normalizedOrNil())
        #expect(cleaned.model == "gpt-5.4")
        #expect(cleaned.effort == "xhigh")
        #expect(cleaned.permissionMode == nil)
        #expect(cleaned.workflow == "/goal")
        #expect(cleaned.extraFlags == ["--search", "--worktree"])

        // 2. KnottyTask backward-compatible decode (missing agentOptions) & explicit agentOptions
        let legacyTaskJSON = """
        {
          "id": "t-legacy",
          "title": "Legacy",
          "description": "",
          "status": "pending",
          "priority": "normal",
          "workingDir": null,
          "agentTarget": {"kind":"none"},
          "progress": null,
          "progressNote": null,
          "activeRunId": null,
          "order": 0,
          "createdAt": "2026-12-22T00:00:00.000Z",
          "updatedAt": "2026-12-22T00:00:00.000Z",
          "completedAt": null
        }
        """
        let legacyTask = try decoder.decode(KnottyTask.self, from: Data(legacyTaskJSON.utf8))
        #expect(legacyTask.agentOptions == nil)

        // 3. UpdateTaskInput & DispatchTaskInput NullablePatch for agentOptions
        let updateNull = UpdateTaskInput(agentOptions: .null)
        let updateNullObj = try decoder.decode([String: JSONValue].self, from: try encoder.encode(updateNull))
        #expect(updateNullObj["agentOptions"] == .null)

        let dispatchWithOpts = DispatchTaskInput(
            agentTarget: .cli(profileId: "codex"),
            agentOptions: .value(cleaned)
        )
        let dispatchObj = try decoder.decode([String: JSONValue].self, from: try encoder.encode(dispatchWithOpts))
        #expect(dispatchObj["agentOptions"]?["model"] == .string("gpt-5.4"))
        #expect(dispatchObj["agentOptions"]?["workflow"] == .string("/goal"))

        // 4. AgentCapabilitiesResponse decoding
        let capsJSON = """
        {
          "capabilities": {
            "codex": {
              "targetId": "codex",
              "models": [
                {"value": "gpt-5.4", "label": "GPT-5.4", "supportedEfforts": ["low", "xhigh", "persistent"]}
              ],
              "defaultModel": "gpt-5.4",
              "efforts": [
                {"value": "low", "label": "Low", "description": "fast"},
                {"value": "xhigh", "label": "XHigh"},
                {"value": "persistent", "label": "Persistent", "badge": "Long"}
              ],
              "defaultEffort": "xhigh",
              "modes": [{"value": "auto", "label": "Auto Approve"}],
              "defaultMode": "auto",
              "workflows": [{"value": "/goal", "label": "/goal", "badge": "Goal"}],
              "toggles": [{"value": "--search", "label": "Web Search"}]
            }
          },
          "updatedAt": "2026-12-22T00:00:00.000Z"
        }
        """
        let caps = try decoder.decode(AgentCapabilitiesResponse.self, from: Data(capsJSON.utf8))
        let codex = try #require(caps.capabilities["codex"])
        #expect(codex.defaultModel == "gpt-5.4")
        #expect(codex.models.first?.supportedEfforts == ["low", "xhigh", "persistent"])
        #expect(codex.workflows.first?.value == "/goal")
        #expect(codex.toggles.first?.value == "--search")
    }

    @Test("formatPromptWithWorkflow matches shared word-boundary & no-double-prefix rules")
    func formatPromptWithWorkflowRules() {
        #expect(formatPromptWithWorkflow("Fix bug", workflow: nil) == "Fix bug")
        #expect(formatPromptWithWorkflow("Fix bug", workflow: "   ") == "Fix bug")
        #expect(formatPromptWithWorkflow("Fix bug", workflow: "/swarm") == "/swarm Fix bug")
        #expect(formatPromptWithWorkflow("  Fix bug", workflow: "/goal") == "/goal Fix bug")
        #expect(formatPromptWithWorkflow("", workflow: "/plan") == "/plan")
        // Already prefixed (case-insensitive, word boundary) -> no double prefix
        #expect(formatPromptWithWorkflow("/swarm Fix bug", workflow: "/swarm") == "/swarm Fix bug")
        #expect(formatPromptWithWorkflow("/SWARM Fix bug", workflow: "/swarm") == "/SWARM Fix bug")
        #expect(formatPromptWithWorkflow("/goal\nLine 2", workflow: "/goal") == "/goal\nLine 2")
        #expect(formatPromptWithWorkflow("/goal", workflow: "/goal") == "/goal")
        // Word boundary: "/goals list" is NOT prefixed with "/goal"
        #expect(formatPromptWithWorkflow("/goals list", workflow: "/goal") == "/goal /goals list")
    }

    @Test("resolveCapabilityTargetKey and KnottyStore.capabilitySpec map CLI & Antigravity MCP targets")
    @MainActor
    func capabilityTargetResolution() throws {
        let ts = "2026-12-22T00:00:00.000Z"
        let agyAgent = ConnectedAgent(
            id: "agy-session-9",
            name: "Antigravity Desktop",
            clientType: "antigravity",
            status: .idle,
            registeredAt: ts,
            lastHeartbeatAt: ts
        )
        #expect(resolveCapabilityTargetKey(for: .none, connectedAgents: [agyAgent]) == nil)
        #expect(resolveCapabilityTargetKey(for: .cli(profileId: "codex"), connectedAgents: [agyAgent]) == "codex")
        #expect(
            resolveCapabilityTargetKey(for: .mcp(agentId: KnottyConstants.antigravityDesktopMcpTargetId), connectedAgents: [])
                == "mcp-client:antigravity"
        )
        #expect(
            resolveCapabilityTargetKey(for: .mcp(agentId: "agy-session-9"), connectedAgents: [agyAgent])
                == "mcp-client:antigravity"
        )

        let store = KnottyStore(autoStartDaemon: false)
        let codexSpec = try #require(store.capabilitySpec(for: .cli(profileId: "codex")))
        #expect(codexSpec.targetId == "codex")
        #expect(codexSpec.defaultMode == "on-request")
        let agySpec = try #require(store.capabilitySpec(for: .cli(profileId: "antigravity")))
        #expect(agySpec.targetId == "antigravity")
        #expect(agySpec.models.count == 5)
        #expect(agySpec.defaultModel == "gemini-2.5-pro")
        #expect(agySpec.defaultEffort == "high")
        #expect(agySpec.efforts.map(\.value) == ["low", "medium", "high", "xhigh"])
        #expect(agySpec.modes.map(\.value) == ["auto", "accept-edits", "plan", "default", "turbo"])

        let claudeSpec = try #require(store.capabilitySpec(for: .cli(profileId: "claude")))
        #expect(claudeSpec.targetId == "claude")
        #expect(claudeSpec.defaultEffort == "medium")
        #expect(claudeSpec.modes.map(\.value) == ["auto", "acceptEdits", "plan", "manual", "dontAsk", "turbo"])
        #expect(claudeSpec.workflows.map(\.value) == ["/plan", "/review", "/security-review"])

        let geminiSpec = try #require(store.capabilitySpec(for: .cli(profileId: "gemini")))
        #expect(geminiSpec.targetId == "gemini")
        #expect(geminiSpec.efforts.isEmpty == true)
        #expect(geminiSpec.defaultEffort == nil)
        #expect(geminiSpec.modes.map(\.value) == ["default", "auto_edit", "plan", "turbo"])
        #expect(geminiSpec.defaultMode == "default")
        #expect(geminiSpec.workflows.isEmpty == true)

        let mcpAgySpec = try #require(
            store.capabilitySpec(for: .mcp(agentId: KnottyConstants.antigravityDesktopMcpTargetId))
        )
        #expect(mcpAgySpec.targetId == "mcp-client:antigravity")
        #expect(mcpAgySpec.modes.isEmpty == true)
        #expect(mcpAgySpec.defaultMode == nil)
        #expect(mcpAgySpec.toggles.isEmpty == true)
        #expect(mcpAgySpec.models.contains { $0.value == "gemini-2.5-flash-lite" })
        #expect(store.capabilitySpec(for: .none) == nil)

        // Fixed-effort (supportedEfforts == []) vs nil vs filtered effort handling
        #expect(isFixedEffortModel("gemini-2.5-flash-lite", in: agySpec) == true)
        #expect(availableEfforts(for: "gemini-2.5-flash-lite", in: agySpec).isEmpty == true)
        #expect(sanitizedEffort("xhigh", for: "gemini-2.5-flash-lite", in: agySpec) == nil)
        #expect(isFixedEffortModel("gemini-2.5-pro", in: agySpec) == false)
        #expect(availableEfforts(for: "gemini-2.5-pro", in: agySpec).map(\.value) == ["low", "medium", "high", "xhigh"])
        #expect(availableEfforts(for: "gemini-2.5-flash", in: agySpec).map(\.value) == ["low", "medium", "high"])
        #expect(sanitizedEffort("xhigh", for: "gemini-2.5-flash", in: agySpec) == nil)
        #expect(sanitizedEffort("high", for: "gemini-2.5-flash", in: agySpec) == "high")

        // Model with nil supportedEfforts allows all spec efforts
        let openSpec = AgentCapabilitySpec(
            targetId: "custom",
            models: [AgentModelOption(value: "open-model", label: "Open Model", supportedEfforts: nil)],
            defaultModel: "open-model",
            efforts: agySpec.efforts
        )
        #expect(isFixedEffortModel("open-model", in: openSpec) == false)
        #expect(availableEfforts(for: "open-model", in: openSpec).count == 4)

        // Clean family model label rendering (and legacy suffixed fallback without redundant effort)
        #expect(formatTaskModelLabel("gemini-2.5-pro", in: agySpec, hasExplicitEffort: true) == "Gemini 2.5 Pro")
        #expect(formatTaskModelLabel("gemini-2.5-pro-xhigh", in: agySpec, hasExplicitEffort: true) == "Gemini 2.5 Pro")
        #expect(formatTaskModelLabel("gemini-2.5-pro-xhigh", in: agySpec, hasExplicitEffort: false) == "Gemini 2.5 Pro (XHigh)")
        #expect(formatTaskModelLabel("gemini-2.5-flash-lite", in: agySpec, hasExplicitEffort: false) == "Gemini 2.5 Flash Lite")
    }

    @Test("ExternalAgentSession, ExternalAgentSessionsResponse, ImportExternalSessionInput, and KnottyTask.resumeSessionId decode/encode cleanly")
    func externalSessionsAndResumeSessionCodable() throws {
        let decoder = JSONDecoder()
        let encoder = JSONEncoder()

        // 1. KnottyTask backward-compatible decode (omitted / null / value resumeSessionId)
        let omittedJSON = """
        {
          "id": "t-1",
          "title": "No resume id",
          "description": "",
          "status": "pending",
          "priority": "normal",
          "workingDir": null,
          "agentTarget": {"kind":"none"},
          "progress": null,
          "progressNote": null,
          "activeRunId": null,
          "order": 0,
          "createdAt": "2026-12-22T00:00:00.000Z",
          "updatedAt": "2026-12-22T00:00:00.000Z",
          "completedAt": null
        }
        """
        let omittedTask = try decoder.decode(KnottyTask.self, from: Data(omittedJSON.utf8))
        #expect(omittedTask.resumeSessionId == nil)

        let resumedJSON = """
        {
          "id": "t-2",
          "title": "Resumed session task",
          "description": "Continue refactoring",
          "status": "in_progress",
          "priority": "normal",
          "workingDir": "/Users/tester/repo",
          "agentTarget": {"kind":"cli","profileId":"codex"},
          "resumeSessionId": "019d2f81-7b4c-78a1-9e11-7640b24a5e19",
          "progress": 40,
          "progressNote": "Resumed",
          "activeRunId": "run-1",
          "order": 1,
          "createdAt": "2026-12-22T00:00:00.000Z",
          "updatedAt": "2026-12-22T00:00:00.000Z",
          "completedAt": null
        }
        """
        let resumedTask = try decoder.decode(KnottyTask.self, from: Data(resumedJSON.utf8))
        #expect(resumedTask.resumeSessionId == "019d2f81-7b4c-78a1-9e11-7640b24a5e19")

        // 2. CreateTaskInput / UpdateTaskInput / DispatchTaskInput resumeSessionId encoding
        let createInput = CreateTaskInput(
            title: "Resume agy",
            agentTarget: .cli(profileId: "antigravity"),
            resumeSessionId: "4d374838-c4c8-4aa9-89e4-3bf946dec3a8"
        )
        let createObj = try decoder.decode([String: JSONValue].self, from: try encoder.encode(createInput))
        #expect(createObj["resumeSessionId"] == .string("4d374838-c4c8-4aa9-89e4-3bf946dec3a8"))

        let updateClear = UpdateTaskInput(resumeSessionId: .null)
        let updateClearObj = try decoder.decode([String: JSONValue].self, from: try encoder.encode(updateClear))
        #expect(updateClearObj["resumeSessionId"] == .null)

        let updateOmit = UpdateTaskInput(title: "Keep resume")
        let updateOmitObj = try decoder.decode([String: JSONValue].self, from: try encoder.encode(updateOmit))
        #expect(updateOmitObj["resumeSessionId"] == nil)

        let dispatchResume = DispatchTaskInput(
            agentTarget: .cli(profileId: "claude"),
            resumeSessionId: .value("8f6c2e90-1a3d-4b28-b904-12c9a68e7d31")
        )
        let dispatchObj = try decoder.decode([String: JSONValue].self, from: try encoder.encode(dispatchResume))
        #expect(dispatchObj["resumeSessionId"] == .string("8f6c2e90-1a3d-4b28-b904-12c9a68e7d31"))

        // 3. ExternalAgentSessionsResponse decoding (full + minimal partial fields)
        let sessionsJSON = """
        {
          "sessions": [
            {
              "id": "4d374838-c4c8-4aa9-89e4-3bf946dec3a8",
              "profileId": "antigravity",
              "agentName": "Antigravity (agy)",
              "title": "Fix scroll jank",
              "preview": "Isolate CordAnchorState",
              "workingDir": null,
              "updatedAt": "2026-12-22T04:00:00.000Z",
              "status": "active",
              "sizeText": "18.4 MB",
              "alreadyImportedTaskId": null
            },
            {
              "id": "019d2f81-7b4c-78a1-9e11-7640b24a5e19",
              "profileId": "codex",
              "agentName": "OpenAI Codex",
              "title": "Add session discovery",
              "workingDir": "/repo/knotty",
              "updatedAt": "2026-12-21T10:00:00.000Z",
              "alreadyImportedTaskId": "task-99"
            }
          ],
          "scannedAt": "2026-12-22T04:05:00.000Z"
        }
        """
        let decodedResp = try decoder.decode(ExternalAgentSessionsResponse.self, from: Data(sessionsJSON.utf8))
        #expect(decodedResp.scannedAt == "2026-12-22T04:05:00.000Z")
        #expect(decodedResp.sessions.count == 2)

        let first = decodedResp.sessions[0]
        #expect(first.isActive == true)
        #expect(first.shortId == "4d374838")
        #expect(first.workingDir == nil)
        #expect(first.sizeText == "18.4 MB")
        #expect(first.alreadyImportedTaskId == nil)

        let second = decodedResp.sessions[1]
        #expect(second.status == "idle")
        #expect(second.isActive == false)
        #expect(second.workingDir == "/repo/knotty")
        #expect(second.alreadyImportedTaskId == "task-99")

        // 4. ImportExternalSessionInput round-trip
        let importInput = ImportExternalSessionInput(
            sessionId: first.id,
            profileId: "antigravity",
            title: first.title,
            description: "Continue with tests",
            workingDir: "/repo/knotty",
            priority: .high,
            agentOptions: AgentLaunchOptions(model: "gemini-2.5-pro", effort: "high"),
            autoDispatch: true
        )
        let encodedImport = try encoder.encode(importInput)
        let decodedImport = try decoder.decode(ImportExternalSessionInput.self, from: encodedImport)
        #expect(decodedImport == importInput)
    }

    @Test("CordAnchorState quantizes eyelet anchor & scroll viewport updates to eliminate per-pixel scroll churn")
    @MainActor
    func cordAnchorStateQuantization() {
        let state = CordAnchorState(quantizationThreshold: 1.5)
        var changeNotifications = 0
        let cancellable = state.objectWillChange.sink { _ in
            changeNotifications += 1
        }
        defer { cancellable.cancel() }

        // Initial write always applies
        let applied1 = state.updateRowEyeletAnchors(["t1": 180.0, "t2": 260.0])
        #expect(applied1 == true)
        #expect(changeNotifications == 1)
        #expect(state.rowEyeletAnchors["t1"] == 180.0)

        // Sub-threshold jitter (< 1.5pt) is ignored with ZERO objectWillChange notifications
        let appliedJitter = state.updateRowEyeletAnchors(["t1": 181.2, "t2": 259.1])
        #expect(appliedJitter == false)
        #expect(changeNotifications == 1)
        #expect(state.rowEyeletAnchors["t1"] == 180.0)

        // Significant movement (>= 1.5pt) updates cleanly
        let appliedMove = state.updateRowEyeletAnchors(["t1": 182.0, "t2": 262.0])
        #expect(appliedMove == true)
        #expect(changeNotifications == 2)
        #expect(state.rowEyeletAnchors["t1"] == 182.0)

        // Key set change (new/removed row) always updates even if existing rows didn't move
        let appliedKeyChange = state.updateRowEyeletAnchors(["t1": 182.0, "t2": 262.0, "t3": 340.0])
        #expect(appliedKeyChange == true)
        #expect(changeNotifications == 3)

        // Scroll viewport quantization & bounds validation
        #expect(state.hasValidScrollViewport == false)
        let vp1 = state.updateScrollViewport(minY: 140.0, maxY: 620.0)
        #expect(vp1 == true)
        #expect(state.hasValidScrollViewport == true)
        #expect(state.scrollViewportMinY == 140.0)
        #expect(state.scrollViewportMaxY == 620.0)

        let vpJitter = state.updateScrollViewport(minY: 140.8, maxY: 620.9)
        #expect(vpJitter == false)
        #expect(state.scrollViewportMinY == 140.0)

        let vpMoved = state.updateScrollViewport(minY: 142.0, maxY: 620.0)
        #expect(vpMoved == true)
        #expect(state.scrollViewportMinY == 142.0)

        // Reset clears both anchors and viewport bounds
        state.reset()
        #expect(state.rowEyeletAnchors.isEmpty)
        #expect(state.hasValidScrollViewport == false)
    }

    @Test("KnottyStore Demo mode discovers, filters, and imports historical external agent sessions")
    @MainActor
    func demoExternalSessionDiscoveryAndImport() async throws {
        let store = KnottyStore(
            autoStartDaemon: false,
            soundPlayer: SoundPlayer(mutedForTesting: true)
        )

        await store.refreshExternalSessions(profileId: "all", query: nil)
        #expect(store.externalSessions.count >= 3)

        await store.refreshExternalSessions(profileId: "codex", query: nil)
        #expect(store.externalSessions.isEmpty == false)
        #expect(store.externalSessions.allSatisfy { $0.profileId == "codex" })

        let codexSession = try #require(store.externalSessions.first)
        let imported = try #require(
            await store.importExternalSession(
                ImportExternalSessionInput(
                    sessionId: codexSession.id,
                    profileId: codexSession.profileId,
                    title: codexSession.title,
                    description: "Finish remaining edge-case tests",
                    workingDir: codexSession.workingDir,
                    autoDispatch: true
                )
            )
        )

        #expect(imported.task.resumeSessionId == codexSession.id)
        #expect(imported.task.agentTarget == .cli(profileId: "codex"))
        #expect(imported.task.status == .inProgress)
        #expect(imported.run != nil)
        #expect(store.externalSessions.first(where: { $0.id == codexSession.id })?.alreadyImportedTaskId == imported.task.id)
    }

    @Test("ExecutionMode, AgentRun tmux fields, AgentProfile interactiveArgsTemplate, HealthResponse, and TaskFocusResponse decode cleanly")
    func tmuxModelsCodable() throws {
        let decoder = JSONDecoder()
        let encoder = JSONEncoder()

        // 1. ExecutionMode round-trip + AppearanceSettings explicit background
        let bgSettings = try decoder.decode(
            AppearanceSettings.self,
            from: Data(#"{"executionMode":"background"}"#.utf8)
        )
        #expect(bgSettings.executionMode == .background)

        let patch = UpdateAppearanceSettingsInput(executionMode: .background)
        #expect(!patch.isEmpty)
        let applied = patch.applied(to: AppearanceSettings.defaults())
        #expect(applied.executionMode == .background)
        let patchObj = try decoder.decode([String: JSONValue].self, from: try encoder.encode(patch))
        #expect(patchObj["executionMode"] == .string("background"))

        // 2. AgentProfile builtInDefaults match shared defaults 1:1 (two-stage empty interactiveArgsTemplate)
        let defaultsById = Dictionary(uniqueKeysWithValues: AgentProfile.builtInDefaults.map { ($0.id, $0) })
        #expect(defaultsById["antigravity"]?.interactiveArgsTemplate == [])
        #expect(defaultsById["antigravity"]?.supportsStdin == false)
        #expect(defaultsById["claude"]?.interactiveArgsTemplate == [])
        #expect(defaultsById["claude"]?.supportsStdin == false)
        #expect(defaultsById["codex"]?.argsTemplate == ["exec", "--skip-git-repo-check", "{{prompt}}"])
        #expect(defaultsById["codex"]?.interactiveArgsTemplate == [])
        #expect(defaultsById["codex"]?.supportsStdin == false)
        #expect(defaultsById["gemini"]?.interactiveArgsTemplate == [])
        #expect(defaultsById["gemini"]?.supportsStdin == false)
        #expect(defaultsById["aider"]?.interactiveArgsTemplate == [])
        #expect(defaultsById["aider"]?.supportsStdin == false)
        #expect(defaultsById["shell"]?.supportsStdin == true)

        // 3. AgentRun backward-compatible decode (omitted tmux fields) & full tmux fields decode
        let legacyRunJSON = """
        {
          "id": "run-legacy",
          "taskId": "task-1",
          "targetKind": "cli",
          "targetId": "claude",
          "workingDir": "/tmp",
          "pid": 1234,
          "status": "running",
          "startedAt": "2026-12-21T08:00:00.000Z",
          "endedAt": null,
          "exitCode": null,
          "error": null
        }
        """
        let legacyRun = try decoder.decode(AgentRun.self, from: Data(legacyRunJSON.utf8))
        #expect(legacyRun.tmuxSession == nil)
        #expect(legacyRun.tmuxWindowId == nil)
        #expect(legacyRun.tmuxWindowName == nil)
        #expect(legacyRun.tmuxPaneId == nil)

        let tmuxRunJSON = """
        {
          "id": "run-tmux",
          "taskId": "task-2",
          "targetKind": "cli",
          "targetId": "codex",
          "workingDir": "/repo",
          "pid": 4321,
          "status": "running",
          "startedAt": "2026-12-21T08:00:00.000Z",
          "endedAt": null,
          "exitCode": null,
          "error": null,
          "tmuxSession": "knotty",
          "tmuxWindowId": "@3",
          "tmuxWindowName": "codex-fix",
          "tmuxPaneId": "%3"
        }
        """
        let tmuxRun = try decoder.decode(AgentRun.self, from: Data(tmuxRunJSON.utf8))
        #expect(tmuxRun.tmuxSession == "knotty")
        #expect(tmuxRun.tmuxWindowId == "@3")
        #expect(tmuxRun.tmuxWindowName == "codex-fix")
        #expect(tmuxRun.tmuxPaneId == "%3")

        // 4. HealthResponse & TaskFocusResponse
        let healthJSON = """
        {
          "ok": true,
          "protocolVersion": "1.0.0",
          "daemonUrl": "http://127.0.0.1:47891",
          "wsUrl": "ws://127.0.0.1:47891/ws",
          "mcpHttpUrl": "http://127.0.0.1:47891/mcp",
          "mcpEnabled": true,
          "tmuxAvailable": true,
          "tmuxSession": "knotty",
          "pid": 999,
          "uptimeMs": 420
        }
        """
        let health = try decoder.decode(HealthResponse.self, from: Data(healthJSON.utf8))
        #expect(health.tmuxAvailable == true)
        #expect(health.tmuxSession == "knotty")

        let focusJSON = """
        {
          "focused": true,
          "mechanism": "iterm2",
          "session": "knotty",
          "windowId": "@3",
          "message": "Focused tmux window @3 in iTerm2"
        }
        """
        let focusRes = try decoder.decode(TaskFocusResponse.self, from: Data(focusJSON.utf8))
        #expect(focusRes.focused == true)
        #expect(focusRes.mechanism == "iterm2")
        #expect(focusRes.parsedMechanism == .iterm2)
        #expect(focusRes.session == "knotty")
        #expect(focusRes.windowId == "@3")
        #expect(focusRes.message == "Focused tmux window @3 in iTerm2")
    }

    @Test("WebSocketServerEvent decodes all 20 known event types and gracefully ignores unknown future types")
    func webSocketEventsRoundTrip() throws {
        let ts = "2026-12-21T08:00:00.000Z"
        let demoSnap = KnottyDemoData.createDemoSnapshot()
        let task = try #require(demoSnap.tasks.first)
        let workspace = try #require(demoSnap.workspaces.first)
        let run = try #require(demoSnap.runs.first)
        let agent = try #require(demoSnap.connectedAgents.first)
        let command = try #require(demoSnap.commands.first)
        let log = AgentLogEntry(
            id: "log-99",
            runId: run.id,
            taskId: task.id,
            stream: .stdout,
            text: "hello",
            timestamp: ts
        )

        let events: [WebSocketServerEvent] = [
            .stateSnapshot(demoSnap, timestamp: ts),
            .taskCreated(task, timestamp: ts),
            .taskUpdated(task, timestamp: ts),
            .taskDeleted(id: task.id, timestamp: ts),
            .tasksReordered(taskIds: ["a", "b"], timestamp: ts),
            .workspaceCreated(workspace, timestamp: ts),
            .workspaceUpdated(workspace, timestamp: ts),
            .workspaceDeleted(id: workspace.id, timestamp: ts),
            .settingsUpdated(demoSnap.settings, timestamp: ts),
            .agentProfilesUpdated(demoSnap.agentProfiles, timestamp: ts),
            .runStarted(run, timestamp: ts),
            .runUpdated(run, timestamp: ts),
            .runLog(log, timestamp: ts),
            .agentConnected(agent, timestamp: ts),
            .agentUpdated(agent, timestamp: ts),
            .agentDisconnected(id: agent.id, timestamp: ts),
            .commandCreated(command, timestamp: ts),
            .commandUpdated(command, timestamp: ts),
            .heartbeat(serverTime: ts, timestamp: ts),
            .error(message: "bad msg", code: "INVALID_WS_MESSAGE", timestamp: ts),
        ]

        let encoder = JSONEncoder()
        let decoder = JSONDecoder()

        for event in events {
            let encoded = try encoder.encode(event)
            let decoded = try decoder.decode(WebSocketServerEvent.self, from: encoded)
            #expect(decoded == event)
        }

        // Unknown future event type must not throw
        let futureJSON = #"{"type":"future.experimental_signal","payload":{"foo":123},"timestamp":"2026-12-21T09:00:00.000Z"}"#
        let decodedFuture = try decoder.decode(WebSocketServerEvent.self, from: Data(futureJSON.utf8))
        #expect(decodedFuture == .unknown(type: "future.experimental_signal", timestamp: "2026-12-21T09:00:00.000Z"))
    }
}

// MARK: - 2. Cord Logic, Visual State, Sorting & Target Resolution

@Suite("KnottyCore Cord Logic & Helpers")
struct CordLogicTests {
    @Test("getKnotVisualState maps every task status & priority to exact visual states")
    func knotVisualStates() {
        let ts = "2026-12-21T08:00:00.000Z"
        let completed = KnottyTask(id: "1", title: "A", status: .completed, priority: .normal, createdAt: ts, updatedAt: ts)
        let pendingNormal = KnottyTask(id: "2", title: "B", status: .pending, priority: .normal, createdAt: ts, updatedAt: ts)
        let pendingHigh = KnottyTask(id: "3", title: "C", status: .pending, priority: .high, createdAt: ts, updatedAt: ts)
        let running = KnottyTask(id: "4", title: "D", status: .inProgress, priority: .normal, createdAt: ts, updatedAt: ts)
        let paused = KnottyTask(id: "5", title: "E", status: .paused, priority: .high, createdAt: ts, updatedAt: ts)
        let failed = KnottyTask(id: "6", title: "F", status: .failed, priority: .normal, createdAt: ts, updatedAt: ts)

        #expect(getKnotVisualState(for: completed) == .tightKnot)
        #expect(getKnotVisualState(for: pendingNormal) == .openLoop)
        #expect(getKnotVisualState(for: pendingHigh) == .accentTie)
        #expect(getKnotVisualState(for: running) == .activeWeave)
        #expect(getKnotVisualState(for: paused) == .pausedLoop)
        #expect(getKnotVisualState(for: failed) == .failedKnot)
    }

    @Test("resolveDefaultAgentTarget matches desktop precedence rules 1:1")
    func agentTargetPrecedence() {
        let ts = "2026-12-21T08:00:00.000Z"
        let workspaces = [
            WorkspacePreset(id: "w1", name: "Knotty", path: "/repo/knotty/", defaultAgentProfileId: "codex"),
        ]
        let claudeDetected = AgentProfile(id: "claude", name: "Claude", command: "claude", argsTemplate: [], detected: true)
        let shellDetected = AgentProfile(id: "shell", name: "Shell", command: "/bin/sh", argsTemplate: [], detected: true)
        let undetected = AgentProfile(id: "aider", name: "Aider", command: "aider", argsTemplate: [], detected: false)
        let onlineMcp = ConnectedAgent(id: "mcp-1", name: "Antigravity", clientType: "antigravity", status: .idle, registeredAt: ts, lastHeartbeatAt: ts)
        let offlineMcp = ConnectedAgent(id: "mcp-0", name: "Stale", clientType: "cursor", status: .disconnected, registeredAt: ts, lastHeartbeatAt: ts)

        // 1. Explicit target wins
        let explicitTask = KnottyTask(id: "t1", title: "Explicit", workingDir: "/repo/knotty", agentTarget: .mcp(agentId: "mcp-1"), createdAt: ts, updatedAt: ts)
        #expect(resolveDefaultAgentTarget(for: explicitTask, workspaces: workspaces, profiles: [claudeDetected], connectedAgents: [onlineMcp]) == .mcp(agentId: "mcp-1"))

        // 2. Workspace default profile wins (even with trailing slash difference)
        let wsTask = KnottyTask(id: "t2", title: "WS", workingDir: "/repo/knotty", agentTarget: .none, createdAt: ts, updatedAt: ts)
        #expect(resolveDefaultAgentTarget(for: wsTask, workspaces: workspaces, profiles: [claudeDetected, shellDetected], connectedAgents: [onlineMcp]) == .cli(profileId: "codex"))

        // 3. Detected non-shell CLI profile wins over shell
        let genericTask = KnottyTask(id: "t3", title: "Generic", workingDir: "/other", agentTarget: .none, createdAt: ts, updatedAt: ts)
        #expect(resolveDefaultAgentTarget(for: genericTask, workspaces: workspaces, profiles: [shellDetected, claudeDetected], connectedAgents: [onlineMcp]) == .cli(profileId: "claude"))

        // 4. Detected shell CLI fallback when no non-shell CLI is detected
        #expect(resolveDefaultAgentTarget(for: genericTask, workspaces: workspaces, profiles: [undetected, shellDetected], connectedAgents: [onlineMcp]) == .cli(profileId: "shell"))

        // 5. Online MCP fallback (skipping disconnected agents) when no CLI detected
        #expect(resolveDefaultAgentTarget(for: genericTask, workspaces: workspaces, profiles: [undetected], connectedAgents: [offlineMcp, onlineMcp]) == .mcp(agentId: "mcp-1"))

        // 6. First profile fallback when nothing is detected or online
        #expect(resolveDefaultAgentTarget(for: genericTask, workspaces: workspaces, profiles: [undetected], connectedAgents: [offlineMcp]) == .cli(profileId: "aider"))

        // 7. Nil when completely empty
        #expect(resolveDefaultAgentTarget(for: genericTask, workspaces: [], profiles: [], connectedAgents: []) == nil)
    }

    @Test("parseWorkspaceDefaultAgent, formatWorkspaceDefaultAgentLabel, and resolveDefaultAgentTarget support Antigravity Desktop (MCP)")
    func antigravityDesktopWorkspaceDefaultAgent() {
        let ts = "2026-12-21T08:00:00.000Z"
        #expect(KnottyConstants.antigravityDesktopMcpTargetId == "mcp-client:antigravity")

        // parseWorkspaceDefaultAgent
        #expect(parseWorkspaceDefaultAgent(nil) == .none)
        #expect(parseWorkspaceDefaultAgent("") == .none)
        #expect(parseWorkspaceDefaultAgent("   ") == .none)
        #expect(parseWorkspaceDefaultAgent("mcp-client:") == .none)
        #expect(parseWorkspaceDefaultAgent("mcp:") == .none)
        #expect(
            parseWorkspaceDefaultAgent(KnottyConstants.antigravityDesktopMcpTargetId)
                == .mcp(agentId: "mcp-client:antigravity")
        )
        #expect(parseWorkspaceDefaultAgent("mcp:session-42") == .mcp(agentId: "session-42"))
        #expect(parseWorkspaceDefaultAgent("antigravity") == .cli(profileId: "antigravity"))
        #expect(parseWorkspaceDefaultAgent("claude") == .cli(profileId: "claude"))

        let profiles = AgentProfile.builtInDefaults
        let connectedAgents = [
            ConnectedAgent(
                id: "session-42",
                name: "Cursor Live",
                clientType: "cursor",
                status: .idle,
                registeredAt: ts,
                lastHeartbeatAt: ts
            ),
            ConnectedAgent(
                id: "agy-live-1",
                name: "Antigravity Desktop",
                clientType: "antigravity",
                status: .idle,
                registeredAt: ts,
                lastHeartbeatAt: ts
            ),
        ]

        // formatWorkspaceDefaultAgentLabel (en default & zh-CN)
        #expect(formatWorkspaceDefaultAgentLabel(nil, profiles: profiles, connectedAgents: connectedAgents) == nil)
        #expect(formatWorkspaceDefaultAgentLabel("", profiles: profiles, connectedAgents: connectedAgents) == nil)
        #expect(
            formatWorkspaceDefaultAgentLabel(
                KnottyConstants.antigravityDesktopMcpTargetId,
                profiles: profiles,
                connectedAgents: connectedAgents
            ) == "Antigravity Desktop (MCP)"
        )
        #expect(
            formatWorkspaceDefaultAgentLabel(
                KnottyConstants.antigravityDesktopMcpTargetId,
                profiles: profiles,
                connectedAgents: connectedAgents,
                language: .zhCN
            ) == "Antigravity 桌面端 (MCP)"
        )
        #expect(
            formatWorkspaceDefaultAgentLabel("mcp:session-42", profiles: profiles, connectedAgents: connectedAgents)
                == "Cursor Live"
        )
        #expect(
            formatWorkspaceDefaultAgentLabel("antigravity", profiles: profiles, connectedAgents: connectedAgents)
                == "Antigravity (agy)"
        )
        #expect(
            formatWorkspaceDefaultAgentLabel("claude", profiles: profiles, connectedAgents: connectedAgents)
                == "Claude Code"
        )

        // resolveAgentTargetLabel
        #expect(
            resolveAgentTargetLabel(
                for: .mcp(agentId: KnottyConstants.antigravityDesktopMcpTargetId),
                profiles: profiles,
                connectedAgents: []
            ) == "Antigravity Desktop"
        )
        #expect(
            resolveAgentTargetLabel(
                for: .mcp(agentId: KnottyConstants.antigravityDesktopMcpTargetId),
                profiles: profiles,
                connectedAgents: [],
                language: .zhCN
            ) == "Antigravity 桌面端"
        )

        // resolveDefaultAgentTarget with Antigravity Desktop workspace preset & pinned MCP workspace preset
        let workspaces = [
            WorkspacePreset(
                id: "ws-agy",
                name: "Desktop Repo",
                path: "/repo/desktop/",
                defaultAgentProfileId: KnottyConstants.antigravityDesktopMcpTargetId
            ),
            WorkspacePreset(
                id: "ws-cursor",
                name: "Cursor Repo",
                path: "/repo/cursor",
                defaultAgentProfileId: "mcp:session-42"
            ),
        ]

        let agyWsTask = KnottyTask(
            id: "t-agy",
            title: "Use desktop Antigravity",
            workingDir: "/repo/desktop",
            agentTarget: .none,
            createdAt: ts,
            updatedAt: ts
        )
        #expect(
            resolveDefaultAgentTarget(
                for: agyWsTask,
                workspaces: workspaces,
                profiles: profiles,
                connectedAgents: []
            ) == .mcp(agentId: "mcp-client:antigravity")
        )

        let pinnedWsTask = KnottyTask(
            id: "t-cur",
            title: "Use Cursor MCP",
            workingDir: "/repo/cursor",
            agentTarget: .none,
            createdAt: ts,
            updatedAt: ts
        )
        #expect(
            resolveDefaultAgentTarget(
                for: pinnedWsTask,
                workspaces: workspaces,
                profiles: profiles,
                connectedAgents: connectedAgents
            ) == .mcp(agentId: "session-42")
        )

        // Task already assigned to mcp-client:antigravity keeps its virtual target cleanly
        let explicitAgyTask = KnottyTask(
            id: "t-explicit-agy",
            title: "Explicit desktop target",
            workingDir: "/repo/other",
            agentTarget: .mcp(agentId: KnottyConstants.antigravityDesktopMcpTargetId),
            createdAt: ts,
            updatedAt: ts
        )
        #expect(
            resolveDefaultAgentTarget(
                for: explicitAgyTask,
                workspaces: workspaces,
                profiles: profiles,
                connectedAgents: connectedAgents
            ) == .mcp(agentId: "mcp-client:antigravity")
        )
    }

    @Test("sortTasksForCord respects settled-bottom (default), settled-top, and chronological ordering")
    func cordSortingModes() {
        let ts = "2026-12-21T08:00:00.000Z"
        let tasks = [
            KnottyTask(id: "p1", title: "Pending 0", status: .pending, priority: .normal, order: 0, createdAt: ts, updatedAt: ts),
            KnottyTask(id: "f1", title: "Failed 1", status: .failed, order: 1, createdAt: ts, updatedAt: ts),
            KnottyTask(id: "c1", title: "Completed 2", status: .completed, order: 2, createdAt: ts, updatedAt: ts),
            KnottyTask(id: "r1", title: "Running 3", status: .inProgress, order: 3, createdAt: ts, updatedAt: ts),
            KnottyTask(id: "pa1", title: "Paused 4", status: .paused, order: 4, createdAt: ts, updatedAt: ts),
            KnottyTask(id: "hi1", title: "Priority 5", status: .pending, priority: .high, order: 5, createdAt: ts, updatedAt: ts),
        ]

        let settledBottom = sortTasksForCord(tasks, knotLayout: .settledBottom)
        #expect(settledBottom.map(\.id) == ["r1", "pa1", "f1", "hi1", "p1", "c1"])

        let settledTop = sortTasksForCord(tasks, knotLayout: .settledTop)
        #expect(settledTop.map(\.id) == ["c1", "r1", "pa1", "f1", "p1", "hi1"])

        let chrono = sortTasksForCord(tasks, knotLayout: .chronological)
        #expect(chrono.map(\.id) == ["p1", "f1", "c1", "r1", "pa1", "hi1"])
    }

    @Test("computedCollapsedCordHeight scales naturally from compact to lengthened cord as knots grow")
    func dynamicCollapsedCordHeight() {
        let ts = "2026-12-21T08:00:00.000Z"
        let emptyHeight = computedCollapsedCordHeight(for: [])
        #expect(emptyHeight == 242)

        let twoTasks = [
            KnottyTask(id: "1", title: "A", status: .pending, order: 0, createdAt: ts, updatedAt: ts),
            KnottyTask(id: "2", title: "B", status: .completed, order: 1, createdAt: ts, updatedAt: ts),
        ]
        let compactHeight = computedCollapsedCordHeight(for: twoTasks)
        #expect(compactHeight == 242)

        let twelveTasks = (0..<12).map { idx in
            KnottyTask(
                id: "t-\(idx)",
                title: "Task \(idx)",
                status: idx < 6 ? .pending : .completed,
                order: Double(idx),
                createdAt: ts,
                updatedAt: ts
            )
        }
        let lengthenedHeight = computedCollapsedCordHeight(for: twelveTasks)
        let expectedTwelve: CGFloat = 629 // 76 + 6*48 + 5*33 + 42 + 58
        #expect(lengthenedHeight > 560)
        #expect(lengthenedHeight == expectedTwelve)
    }

    @Test("Opacity clamping, hover boost, dir basename, and task filtering match desktop behavior")
    func opacityAndUtilityHelpers() {
        var settings = AppearanceSettings.defaults()
        settings.cordOpacity = 0.40
        settings.hoverOpacityBoost = true
        settings.hoverOpacityTarget = 0.96
        settings.panelOpacity = 0.20 // below min 0.30

        #expect(computeEffectiveCordOpacity(settings: settings, isHovering: false) == 0.40)
        #expect(computeEffectiveCordOpacity(settings: settings, isHovering: true) == 0.96)
        #expect(computeEffectivePanelOpacity(settings: settings) == 0.30)

        settings.hoverOpacityBoost = false
        #expect(computeEffectiveCordOpacity(settings: settings, isHovering: true) == 0.40)
        #expect(computeEffectiveCordOpacity(settings: settings, isHovering: false, isDragging: true) == 0.96)

        #expect(stepOpacity(0.85, deltaSteps: 1) == 0.90)
        #expect(stepOpacity(0.10, deltaSteps: -2) == 0.10)
        #expect(formatDirBasename("/Users/demo/workspace/acme-api/") == "acme-api")
        #expect(formatDirBasename("/") == "/")
        #expect(formatDirBasename(nil) == "")

        let demo = KnottyDemoData.createDemoSnapshot()
        #expect(filterTasks(demo.tasks, mode: .all).count == 5)
        #expect(filterTasks(demo.tasks, mode: .completed).count == 2)
        #expect(filterTasks(demo.tasks, mode: .active).count == 1)
        #expect(filterTasks(demo.tasks, mode: .pending).count == 2)

        // Calm metadata helpers: compact agent names, boilerplate suppression & inline options summary
        #expect(compactAgentDisplayLabel("OpenAI Codex") == "Codex")
        #expect(compactAgentDisplayLabel("Claude Code") == "Claude")
        #expect(compactAgentDisplayLabel("Antigravity (agy)") == "Antigravity")
        #expect(compactAgentDisplayLabel("Antigravity 桌面端") == "Antigravity")
        #expect(compactAgentDisplayLabel("Antigravity Desktop") == "Antigravity")
        #expect(compactAgentDisplayLabel("Custom Agent") == "Custom Agent")

        #expect(isBoilerplateProgressNote("Tied cleanly", status: .completed) == true)
        #expect(isBoilerplateProgressNote("已向 Antigravity (agy) 对话发送任务 · 可随时切入查看", status: .inProgress) == true)
        #expect(isBoilerplateProgressNote("正在 tmux 中启动 OpenAI Codex 对话...", status: .inProgress) == true)
        #expect(isBoilerplateProgressNote("Running OpenAI Codex in tmux (codex-foo)", status: .inProgress) == true)
        #expect(isBoilerplateProgressNote("已续接 OpenAI Codex 历史对话 · 可随时切入或输入引导", status: .inProgress) == true)
        #expect(substantiveProgressNote("Running vitest suite (14/18 passing)...", status: .inProgress) == "Running vitest suite (14/18 passing)...")
        #expect(substantiveProgressNote("等待终端确认信任/登录（就绪后自动发送）", status: .inProgress) == "等待终端确认信任/登录（就绪后自动发送）")
        #expect(substantiveProgressNote("boom-from-stderr", status: .failed) == "boom-from-stderr")
        #expect(substantiveProgressNote("Tied cleanly", status: .completed) == nil)

        let summaryEn = formatInlineAgentOptionsSummary(
            AgentLaunchOptions(
                model: "gpt-5.4",
                effort: "xhigh",
                permissionMode: "turbo",
                workflow: "/goal",
                extraFlags: ["--search"]
            ),
            spec: KnottyDemoData.createFallbackAgentCapabilities()["codex"],
            language: .en
        )
        #expect(summaryEn.workflow == "/goal")
        #expect(summaryEn.details == ["GPT-5.4", "XHigh", "Turbo", "Web Search"])

        let summaryZh = formatInlineAgentOptionsSummary(
            AgentLaunchOptions(
                model: "gpt-5.4",
                effort: "xhigh",
                permissionMode: "turbo",
                workflow: "/goal",
                extraFlags: ["--search"]
            ),
            spec: KnottyDemoData.createFallbackAgentCapabilities()["codex"],
            language: .zhCN
        )
        #expect(summaryZh.details == ["GPT-5.4", "XHigh", "Turbo", "联网"])
    }

    @Test("KnottyStore.applyServerEvent handles incremental WS state events cleanly")
    @MainActor
    func applyServerEventReducer() {
        let ts = "2026-12-21T08:00:00.000Z"
        var snap = AppStateSnapshot()

        let t1 = KnottyTask(id: "t1", title: "First", order: 0, createdAt: ts, updatedAt: ts)
        let t2 = KnottyTask(id: "t2", title: "Second", order: 1, createdAt: ts, updatedAt: ts)
        snap = KnottyStore.applyServerEvent(snap, event: .taskCreated(t1, timestamp: ts))
        snap = KnottyStore.applyServerEvent(snap, event: .taskCreated(t2, timestamp: ts))
        #expect(snap.tasks.count == 2)

        snap = KnottyStore.applyServerEvent(snap, event: .tasksReordered(taskIds: ["t2", "t1"], timestamp: ts))
        #expect(snap.tasks.first(where: { $0.id == "t2" })?.order == 0)
        #expect(snap.tasks.first(where: { $0.id == "t1" })?.order == 1)

        var t1Updated = t1
        t1Updated.status = .completed
        snap = KnottyStore.applyServerEvent(snap, event: .taskUpdated(t1Updated, timestamp: ts))
        #expect(snap.tasks.first(where: { $0.id == "t1" })?.status == .completed)

        snap = KnottyStore.applyServerEvent(snap, event: .taskDeleted(id: "t2", timestamp: ts))
        #expect(snap.tasks.map(\.id) == ["t1"])

        let agent = ConnectedAgent(id: "a1", name: "Claude", clientType: "mcp", status: .idle, registeredAt: ts, lastHeartbeatAt: ts)
        snap = KnottyStore.applyServerEvent(snap, event: .agentConnected(agent, timestamp: ts))
        #expect(snap.connectedAgents.first?.isOnline == true)
        snap = KnottyStore.applyServerEvent(snap, event: .agentDisconnected(id: "a1", timestamp: ts))
        #expect(snap.connectedAgents.first?.status == .disconnected)
    }

    @Test("SoundPlayer synthesizes valid non-silent PCM16 WAV data for all 4 cues")
    func soundPlayerSynthesis() {
        for kind in SoundPlayer.Kind.allCases {
            let wav = SoundPlayer.synthesizeWAV(kind: kind)
            #expect(wav.count > 44)
            #expect(String(data: wav.prefix(4), encoding: .ascii) == "RIFF")
            #expect(String(data: wav.subdata(in: 8..<12), encoding: .ascii) == "WAVE")
            #expect(String(data: wav.subdata(in: 36..<40), encoding: .ascii) == "data")

            // Verify non-zero audio energy
            let payload = wav.subdata(in: 44..<wav.count)
            var maxAbs: Int = 0
            for idx in stride(from: 0, to: payload.count - 1, by: 2) {
                let sample = Int16(bitPattern: UInt16(payload[idx]) | (UInt16(payload[idx + 1]) << 8))
                maxAbs = max(maxAbs, abs(Int(sample)))
            }
            #expect(maxAbs > 100)
        }
    }

    @Test("DaemonProcessManager resolves node, daemon script, and enriched PATH even under Finder-like PATH")
    func processDiscoveryHelpers() {
        let strippedEnv = ["PATH": "/usr/bin:/bin:/usr/sbin:/sbin"]
        let node = DaemonProcessManager.resolveNodeBinary(environment: strippedEnv)
        #expect(node != nil)

        let script = DaemonProcessManager.resolveDaemonScriptPath()
        #expect(script != nil)
        #expect(script?.hasSuffix("packages/daemon/dist/cli.js") == true)

        let enriched = DaemonProcessManager.buildEnrichedPATH(
            existingPATH: "/usr/bin:/bin",
            nodeDir: "/custom/node/bin",
            homeDirectory: "/Users/tester"
        )
        let parts = enriched.split(separator: ":").map(String.init)
        #expect(parts.first == "/custom/node/bin")
        #expect(parts.contains("/Users/tester/.local/bin"))
        #expect(parts.contains("/opt/homebrew/bin"))
        #expect(parts.contains("/usr/local/bin"))
        #expect(Set(parts).count == parts.count) // deduplicated
    }

    @Test("computeFloatingPanelFrame clamps expanded panels inside visibleFrame across monitors and low cordY")
    func floatingPanelFrameClamping() {
        // Primary screen (3008x1662 visible) with bottom-dragged cordY = 1300
        let primaryVisible = CGRect(x: 0, y: 0, width: 3008, height: 1662)
        let expandedLow = computeFloatingPanelFrame(
            visibleFrame: primaryVisible,
            isExpanded: true,
            dockEdge: .right,
            cordY: 1300,
            targetWidth: 496,
            preferredHeight: 720,
            outerPaddingH: 18
        )
        #expect(expandedLow.minY >= primaryVisible.minY + 8)
        #expect(expandedLow.maxY <= primaryVisible.maxY - 4)
        #expect(expandedLow.height == 720)
        #expect(expandedLow.maxX == primaryVisible.maxX + 18 - 4)

        // Secondary negative-X monitor (-1800, 231, 1800x1130) with cordY = 883 (reported bug scenario!)
        let secondaryVisible = CGRect(x: -1800, y: 231, width: 1800, height: 1130)
        let expandedSecondary = computeFloatingPanelFrame(
            visibleFrame: secondaryVisible,
            isExpanded: true,
            dockEdge: .left,
            cordY: 883,
            targetWidth: 496,
            preferredHeight: 720,
            outerPaddingH: 18
        )
        #expect(expandedSecondary.minY >= secondaryVisible.minY + 8)
        #expect(expandedSecondary.maxY <= secondaryVisible.maxY - 4)
        #expect(expandedSecondary.minX == secondaryVisible.minX - 18 + 4)

        // Small screen shorter than preferredHeight clamps height & stays inside margins
        let compactVisible = CGRect(x: 0, y: 40, width: 1280, height: 680)
        let expandedCompact = computeFloatingPanelFrame(
            visibleFrame: compactVisible,
            isExpanded: true,
            dockEdge: .right,
            cordY: 0,
            targetWidth: 496,
            preferredHeight: 720,
            outerPaddingH: 18
        )
        #expect(expandedCompact.height == 668)
        #expect(expandedCompact.minY == compactVisible.minY + 8)
        #expect(expandedCompact.maxY == compactVisible.maxY - 4)

        // Collapsed preserves low cordY cleanly without jumping up unnecessarily
        let collapsedMid = computeFloatingPanelFrame(
            visibleFrame: primaryVisible,
            isExpanded: false,
            dockEdge: .right,
            cordY: 883,
            targetWidth: 376,
            preferredHeight: 540,
            outerPaddingH: 18
        )
        #expect(collapsedMid.maxY == primaryVisible.maxY - 883)
    }

    @Test("computeWorkspacePanelFrame restores saved frames safely and clamps offscreen/small displays")
    func workspacePanelFramePersistenceAndClamping() {
        let primary = CGRect(x: 0, y: 0, width: 1728, height: 1080)
        let secondary = CGRect(x: -1920, y: 0, width: 1920, height: 1040)

        // 1. Default placement (no saved frame) uses sleek 460x600 compact Task Hub size & respects cord reserve
        let freshRight = computeWorkspacePanelFrame(
            savedFrame: nil,
            availableVisibleFrames: [primary],
            primaryVisibleFrame: primary,
            dockEdge: .right
        )
        #expect(freshRight.width == 460)
        #expect(freshRight.height == 600)
        #expect(freshRight.maxX <= primary.maxX - 96)
        #expect(freshRight.minX >= primary.minX + 16)

        // 2. Saved frame on connected secondary monitor is preserved
        let savedOnSecondary = CGRect(x: -1500, y: 120, width: 500, height: 640)
        let restoredSecondary = computeWorkspacePanelFrame(
            savedFrame: savedOnSecondary,
            availableVisibleFrames: [primary, secondary],
            primaryVisibleFrame: primary
        )
        #expect(restoredSecondary == savedOnSecondary)

        // 3. Saved frame from an unplugged monitor recovers cleanly onto primary screen
        let unplugged = CGRect(x: 4200, y: 200, width: 480, height: 620)
        let recovered = computeWorkspacePanelFrame(
            savedFrame: unplugged,
            availableVisibleFrames: [primary],
            primaryVisibleFrame: primary
        )
        #expect(primary.contains(recovered))

        // 4. Saved frame smaller than minSize is clamped up to minSize (380x420)
        let tinySaved = CGRect(x: 200, y: 200, width: 220, height: 260)
        let clampedMin = computeWorkspacePanelFrame(
            savedFrame: tinySaved,
            availableVisibleFrames: [primary],
            primaryVisibleFrame: primary
        )
        #expect(clampedMin.width == 380)
        #expect(clampedMin.height == 420)

        // 5. Centered composer modal aligns cleanly on active monitor even without Hub anchor
        let modal = computeCenteredModalFrame(
            size: CGSize(width: 580, height: 500),
            anchorFrame: nil,
            screenVisibleFrame: primary
        )
        #expect(modal.width == 580)
        #expect(modal.height == 500)
        #expect(abs(modal.midX - primary.midX) <= 1.0)
        #expect(primary.contains(modal))
    }

    @Test("computeCascadedTaskWindowFrame offsets multiple independent task windows cleanly and clamps within bounds")
    func cascadedTaskWindowPlacement() {
        let primary = CGRect(x: 0, y: 0, width: 1728, height: 1080)
        let secondary = CGRect(x: -1920, y: 60, width: 1920, height: 1020)

        // 1. First window opens at default 680x580 cleanly inside primary screen with cord reserve
        let win1 = computeCascadedTaskWindowFrame(
            existingFrames: [],
            screenVisibleFrame: primary,
            dockEdge: .right
        )
        #expect(win1.width == 680)
        #expect(win1.height == 580)
        #expect(primary.insetBy(dx: 16, dy: 16).contains(win1))

        // 2. Second & third windows cascade cleanly by +28pt right and -28pt down (AppKit maxY decreases by 28)
        let win2 = computeCascadedTaskWindowFrame(
            existingFrames: [win1],
            screenVisibleFrame: primary,
            dockEdge: .right
        )
        #expect(win2.minX == win1.minX + 28)
        #expect(win2.maxY == win1.maxY - 28)
        #expect(primary.insetBy(dx: 16, dy: 16).contains(win2))

        let win3 = computeCascadedTaskWindowFrame(
            existingFrames: [win1, win2],
            screenVisibleFrame: primary,
            dockEdge: .right
        )
        #expect(win3.minX == win2.minX + 28)
        #expect(win3.maxY == win2.maxY - 28)
        #expect(primary.insetBy(dx: 16, dy: 16).contains(win3))

        // 3. Overflow near bottom-right wraps cleanly inside visible bounds without hiding prior window
        let bottomRightAnchor = CGRect(
            x: primary.maxX - 680 - 20,
            y: primary.minY + 20,
            width: 680,
            height: 580
        )
        let wrapped = computeCascadedTaskWindowFrame(
            existingFrames: [bottomRightAnchor],
            screenVisibleFrame: primary,
            dockEdge: .right
        )
        #expect(primary.insetBy(dx: 16, dy: 16).contains(wrapped))
        #expect(wrapped.origin != bottomRightAnchor.origin)

        // 4. Enforces minSize (520x440) when preferredSize is too small
        let clampedMin = computeCascadedTaskWindowFrame(
            preferredSize: CGSize(width: 300, height: 250),
            minSize: CGSize(width: 520, height: 440),
            existingFrames: [],
            screenVisibleFrame: primary
        )
        #expect(clampedMin.width == 520)
        #expect(clampedMin.height == 440)

        // 5. Negative-X secondary monitor works accurately and clamps inside secondary bounds
        let secWin1 = computeCascadedTaskWindowFrame(
            existingFrames: [],
            screenVisibleFrame: secondary,
            dockEdge: .left
        )
        let secWin2 = computeCascadedTaskWindowFrame(
            existingFrames: [secWin1],
            screenVisibleFrame: secondary,
            dockEdge: .left
        )
        #expect(secondary.insetBy(dx: 16, dy: 16).contains(secWin1))
        #expect(secondary.insetBy(dx: 16, dy: 16).contains(secWin2))
        #expect(secWin2.minX == secWin1.minX + 28)
        #expect(secWin2.maxY == secWin1.maxY - 28)

        // 6. Small screen clamps size down cleanly while staying fully visible
        let compactScreen = CGRect(x: 0, y: 0, width: 640, height: 500)
        let compactWin = computeCascadedTaskWindowFrame(
            preferredSize: CGSize(width: 680, height: 580),
            minSize: CGSize(width: 520, height: 440),
            existingFrames: [],
            screenVisibleFrame: compactScreen
        )
        #expect(compactWin.width == 608)
        #expect(compactWin.height == 468)
        #expect(compactScreen.insetBy(dx: 16, dy: 16).contains(compactWin))
    }
}

// MARK: - 3. Live Ephemeral @knotty/daemon Integration Tests

@Suite("KnottyCore Live Ephemeral Daemon Integration", .serialized)
struct LiveDaemonIntegrationTests {
    @Test("DaemonProcessManager, DaemonClient, and KnottyStore full round-trip against live ephemeral daemon")
    func endToEndLiveDaemon() async throws {
        let port = try pickFreeLocalPort()
        let tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("knotty-macos-test-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let statePath = tempDir.appendingPathComponent("state.json").path
        let daemonURL = KnottyConstants.buildDaemonURL(host: "127.0.0.1", port: port)
        let client = DaemonClient(baseURL: daemonURL)
        let manager = DaemonProcessManager(
            host: "127.0.0.1",
            port: port,
            statePath: statePath,
            defaultWorkingDir: tempDir.path,
            startupTimeout: 6.0
        )
        defer { manager.terminateIfOwned() }

        // 1. Spawn ephemeral daemon via DaemonProcessManager
        let ensureResult = try await manager.ensureRunning(client: client)
        switch ensureResult {
        case .startedByApp(let health, let pid):
            #expect(health.ok == true)
            #expect(health.protocolVersion == KnottyConstants.protocolVersion)
            #expect(health.tmuxSession == "knotty")
            #expect(health.tmuxAvailable != nil)
            #expect(pid > 0)
        case .alreadyRunning:
            Issue.record("Expected fresh ephemeral port \(port) to be spawned by manager")
        }
        #expect(manager.ownsDaemonProcess == true)

        // Second call must reuse without spawning a duplicate
        let reuseResult = try await manager.ensureRunning(client: client)
        if case .alreadyRunning(let reusedHealth) = reuseResult {
            #expect(reusedHealth.ok == true)
        } else {
            Issue.record("Expected second ensureRunning() to detect alreadyRunning daemon")
        }

        // 2. Verify real /api/state & /api/mcp/config decoding
        let initialState = try await client.fetchState()
        #expect(initialState.tasks.isEmpty)
        #expect(AgentProfile.builtInDefaults.first?.id == "antigravity")
        #expect(AgentProfile.builtInDefaults.first?.command == "agy")
        #expect(AgentProfile.builtInDefaults.first?.argsTemplate == ["--mode", "auto", "-p", "{{prompt}}"])
        #expect(initialState.agentProfiles.first?.id == "antigravity")
        #expect(initialState.agentProfiles.contains { $0.id == "shell" && $0.isDetected })

        let mcpConfigRes = try await client.fetchMcpConfig()
        #expect(mcpConfigRes.daemonUrl == daemonURL.absoluteString)
        #expect(mcpConfigRes.configs.antigravity.client == .antigravity)
        #expect(mcpConfigRes.configs.antigravity.configPathHint == "~/.gemini/config/mcp_config.json")
        #expect(mcpConfigRes.configs.antigravity.cliCommands?.http != nil)
        #expect(mcpConfigRes.configs.antigravity.cliCommands?.stdio != nil)
        #expect(mcpConfigRes.configs.claudeCode.cliCommands?.http != nil)
        #expect(mcpConfigRes.configs.cursor.httpJson != nil)
        #expect(mcpConfigRes.configs.claudeDesktop.httpJson == nil)

        // 3. Test REST CRUD for Tasks, Workspaces, Settings, Profiles & MCP Agent Commands
        let ws = try await client.createWorkspace(
            CreateWorkspacePresetInput(
                name: "TempRepo",
                path: tempDir.path,
                defaultAgentProfileId: "shell",
                color: "#3D5A80"
            )
        )
        #expect(ws.name == "TempRepo")
        let updatedWs = try await client.updateWorkspace(id: ws.id, UpdateWorkspacePresetInput(name: "TempRepoV2"))
        #expect(updatedWs.name == "TempRepoV2")

        let customProfile = try await client.createAgentProfile(
            CreateAgentProfileInput(
                id: "custom-echo",
                name: "Custom Echo",
                command: "/bin/sh",
                argsTemplate: ["-lc", "{{prompt}}"],
                description: "Test custom profile",
                supportsStdin: true
            )
        )
        #expect(customProfile.id == "custom-echo")
        let updatedProfile = try await client.updateAgentProfile(
            id: customProfile.id,
            UpdateAgentProfileInput(description: "Updated test profile")
        )
        #expect(updatedProfile.description == "Updated test profile")

        let patchedSettings = try await client.updateSettings(
            UpdateAppearanceSettingsInput(
                cordOpacity: 0.72,
                panelOpacity: 0.91,
                hoverOpacityBoost: false,
                cordX: .value(120),
                knotLayout: .chronological,
                executionMode: .background
            )
        )
        #expect(patchedSettings.cordOpacity == 0.72)
        #expect(patchedSettings.panelOpacity == 0.91)
        #expect(patchedSettings.hoverOpacityBoost == false)
        #expect(patchedSettings.cordX == 120)
        #expect(patchedSettings.knotLayout == .chronological)
        #expect(patchedSettings.executionMode == .background)

        // Verify clearing nullable field with .null
        let clearedCordX = try await client.updateSettings(
            UpdateAppearanceSettingsInput(cordX: .null)
        )
        #expect(clearedCordX.cordX == nil)

        // Register an external MCP agent directly and test sendAgentCommand
        var regReq = URLRequest(url: daemonURL.appendingPathComponent("/api/agents/register"))
        regReq.httpMethod = "POST"
        regReq.setValue("application/json", forHTTPHeaderField: "Content-Type")
        regReq.httpBody = Data(#"{"id":"test-mcp-agent","name":"SwiftTestAgent","clientType":"antigravity","capabilities":["steer","pause"]}"#.utf8)
        let (_, regResp) = try await URLSession.shared.data(for: regReq)
        #expect((regResp as? HTTPURLResponse)?.statusCode == 201)

        let agents = try await client.fetchConnectedAgents()
        #expect(agents.contains { $0.id == "test-mcp-agent" && $0.status == .idle })

        let cmd = try await client.sendAgentCommand(
            agentId: "test-mcp-agent",
            CreateControlCommandInput(
                type: .steer,
                taskId: nil,
                payload: ["message": .string("hello from Swift")]
            )
        )
        #expect(cmd.agentId == "test-mcp-agent")
        #expect(cmd.type == .steer)
        #expect(cmd.payload["message"] == .string("hello from Swift"))

        // 4. Test KnottyStore live sync (REST + WebSocket + dispatch + log hydration + opacity + clearCompleted)
        let soundPlayer = SoundPlayer(mutedForTesting: true)
        let store = await MainActor.run {
            KnottyStore(
                daemonURL: daemonURL,
                autoStartDaemon: false,
                soundPlayer: soundPlayer
            )
        }
        await MainActor.run { store.start() }
        defer {
            Task { @MainActor in store.stop() }
        }

        let becameLive = await waitUntil(timeout: 4.0) {
            await MainActor.run { store.connectionMode == .live }
        }
        #expect(becameLive == true)

        // Create a "仅记事" task (agentTarget: .none) matching workspace TempRepoV2 -> should resolve to "shell"!
        let shellTask = await store.createTask(
            CreateTaskInput(
                title: "echo knotty-live-log-check",
                description: "",
                priority: .high,
                workingDir: tempDir.path,
                agentTarget: .none
            )
        )
        let createdShellTask = try #require(shellTask)
        let resolvedTarget = await MainActor.run { store.resolveDefaultAgentTarget(for: createdShellTask) }
        #expect(resolvedTarget == .cli(profileId: "shell"))

        // Dispatch via store (should auto-resolve .none -> .cli(profileId: "shell") and run /bin/sh!)
        await store.dispatchTask(id: createdShellTask.id)

        // Wait for shell command to finish and update task status over WebSocket
        let shellFinished = await waitUntil(timeout: 5.0) {
            await MainActor.run {
                store.tasks.first(where: { $0.id == createdShellTask.id })?.status == .completed
            }
        }
        #expect(shellFinished == true)

        // Hydrate task logs via GET /api/tasks/:id and verify real stdout log entry is present
        await store.hydrateTaskLogs(taskId: createdShellTask.id)
        let hydratedLogs = await MainActor.run { store.logs(for: createdShellTask.id) }
        #expect(hydratedLogs.contains { $0.text.contains("knotty-live-log-check") })

        // Test debounced opacity update persists to daemon
        await MainActor.run {
            store.setCordOpacity(0.64)
            store.adjustCordOpacity(delta: 0.05) // 0.69
        }
        let persistedOpacity = await waitUntil(timeout: 2.0) {
            (try? await client.fetchSettings().cordOpacity) == 0.69
        }
        #expect(persistedOpacity == true)

        // Test tie/untie & clearCompleted
        let memoTask = try #require(
            await store.createTask(CreateTaskInput(title: "Tie me", agentTarget: .none))
        )
        await store.toggleTaskCompleted(memoTask)
        let isCompleted = await MainActor.run {
            store.tasks.first(where: { $0.id == memoTask.id })?.status == .completed
        }
        #expect(isCompleted == true)

        await store.clearCompleted()
        let remainingAfterClear = await MainActor.run { store.tasks.count }
        #expect(remainingAfterClear == 0)

        // Verify live executionMode & panelWidthMode round-trip + GET /api/agent-capabilities + agentOptions persistence
        let liveCaps = try await client.fetchAgentCapabilities()
        #expect(liveCaps.capabilities["antigravity"]?.models.isEmpty == false)
        #expect(liveCaps.capabilities["codex"]?.models.isEmpty == false)
        #expect(liveCaps.capabilities["claude"]?.models.isEmpty == false)
        #expect(liveCaps.capabilities["gemini"]?.models.isEmpty == false)
        #expect(liveCaps.capabilities[KnottyConstants.antigravityDesktopMcpTargetId]?.workflows.contains { $0.value == "/swarm" } == true)

        await MainActor.run {
            store.setPanelWidthMode(.compact, immediate: true)
        }
        let persistedCompact = await waitUntil(timeout: 2.0) {
            (try? await client.fetchSettings().panelWidthMode) == .compact
        }
        #expect(persistedCompact == true)

        await MainActor.run {
            store.setPanelWidthMode(.wide, immediate: true)
        }
        let persistedWide = await waitUntil(timeout: 2.0) {
            (try? await client.fetchSettings().panelWidthMode) == .wide
        }
        #expect(persistedWide == true)

        // Verify live language round-trip (default en -> zh-CN -> en)
        let initialLanguage = try await client.fetchSettings().language
        #expect(initialLanguage == .en)
        await MainActor.run {
            store.setLanguage(.zhCN, immediate: true)
        }
        let persistedZh = await waitUntil(timeout: 2.0) {
            (try? await client.fetchSettings().language) == .zhCN
        }
        #expect(persistedZh == true)
        await MainActor.run {
            store.setLanguage(.en, immediate: true)
        }
        let persistedEn = await waitUntil(timeout: 2.0) {
            (try? await client.fetchSettings().language) == .en
        }
        #expect(persistedEn == true)

        let optsTask = try #require(
            await store.createTask(
                CreateTaskInput(
                    title: "Codex Goal Task",
                    description: "Verify agentOptions persist on daemon",
                    workingDir: tempDir.path,
                    agentTarget: .cli(profileId: "codex"),
                    agentOptions: AgentLaunchOptions(
                        model: "gpt-5.4",
                        effort: "xhigh",
                        permissionMode: "auto",
                        workflow: "/goal",
                        extraFlags: ["--search"]
                    )
                )
            )
        )
        #expect(optsTask.agentOptions?.model == "gpt-5.4")
        #expect(optsTask.agentOptions?.effort == "xhigh")
        #expect(optsTask.agentOptions?.workflow == "/goal")
        #expect(optsTask.agentOptions?.extraFlags == ["--search"])
        await store.deleteTask(id: optsTask.id)

        // Verify live GET /api/agent-sessions & POST /api/agent-sessions/import + resumeSessionId persistence
        let liveSessions = try await client.fetchExternalSessions(profileId: "all", limit: 10)
        #expect(!liveSessions.scannedAt.isEmpty)

        let importedMutation = try #require(
            await store.importExternalSession(
                ImportExternalSessionInput(
                    sessionId: "swift-live-session-01",
                    profileId: "codex",
                    title: "Live Imported Session Test",
                    description: "Verify resumeSessionId persists across daemon REST",
                    workingDir: tempDir.path,
                    priority: .high,
                    autoDispatch: false
                )
            )
        )
        #expect(importedMutation.task.resumeSessionId == "swift-live-session-01")
        #expect(importedMutation.task.agentTarget == .cli(profileId: "codex"))
        #expect(importedMutation.task.workingDir == tempDir.path)
        let importedDetail = try await client.getTaskDetail(id: importedMutation.task.id)
        #expect(importedDetail.task.resumeSessionId == "swift-live-session-01")
        await store.deleteTask(id: importedMutation.task.id)

        // Verify live executionMode round-trip via KnottyStore + live POST /api/tasks/:id/focus contract
        let refreshedHealth = await waitUntil(timeout: 2.0) {
            await MainActor.run { store.tmuxSessionName == "knotty" }
        }
        #expect(refreshedHealth == true)

        await MainActor.run {
            store.setExecutionMode(.tmux, immediate: true)
        }
        let persistedTmuxMode = await waitUntil(timeout: 2.0) {
            (try? await client.fetchSettings().executionMode) == .tmux
        }
        #expect(persistedTmuxMode == true)

        await MainActor.run {
            store.setExecutionMode(.background, immediate: true)
        }
        let persistedBgMode = await waitUntil(timeout: 2.0) {
            (try? await client.fetchSettings().executionMode) == .background
        }
        #expect(persistedBgMode == true)

        let unfocusableTask = try #require(
            await store.createTask(
                CreateTaskInput(
                    title: "Pending focus check",
                    description: "Verify /api/tasks/:id/focus returns structured 409 when not yet dispatched",
                    agentTarget: .none
                )
            )
        )
        do {
            _ = try await client.focusTask(id: unfocusableTask.id)
            Issue.record("Expected 409 NO_FOCUSABLE_WINDOW from POST /api/tasks/:id/focus")
        } catch let err as KnottyClientError {
            if case .httpError(let statusCode, _, let code) = err {
                #expect(statusCode == 409)
                #expect(code == "NO_FOCUSABLE_WINDOW")
            } else {
                Issue.record("Unexpected KnottyClientError variant: \(err)")
            }
        }
        let storeFocusResult = await store.focusTask(unfocusableTask)
        #expect(storeFocusResult == nil)
        let focusErrorText = await MainActor.run { store.lastError }
        #expect(focusErrorText?.contains("Dispatch") == true)
        await store.deleteTask(id: unfocusableTask.id)

        // Verify structured HTTP 404 error decoding
        do {
            _ = try await client.getTaskDetail(id: "non-existent-task-id")
            Issue.record("Expected 404 TASK_NOT_FOUND error")
        } catch let err as KnottyClientError {
            if case .httpError(let statusCode, _, let code) = err {
                #expect(statusCode == 404)
                #expect(code == "TASK_NOT_FOUND")
            } else {
                Issue.record("Unexpected KnottyClientError variant: \(err)")
            }
        }

        // Verify live pause -> steer -> resume -> cancel lifecycle on a long-running shell task
        let sleeper = try #require(
            await store.createTask(
                CreateTaskInput(
                    title: "sleep 30",
                    workingDir: tempDir.path,
                    agentTarget: .cli(profileId: "shell")
                )
            )
        )
        await store.dispatchTask(id: sleeper.id)
        let startedRunning = await waitUntil(timeout: 3.0) {
            await MainActor.run {
                store.tasks.first(where: { $0.id == sleeper.id })?.status == .inProgress
            }
        }
        #expect(startedRunning == true)

        await store.pauseTask(id: sleeper.id)
        let isPaused = await MainActor.run {
            store.tasks.first(where: { $0.id == sleeper.id })?.status == .paused
        }
        #expect(isPaused == true)

        await store.resumeTask(id: sleeper.id)
        let isResumed = await MainActor.run {
            store.tasks.first(where: { $0.id == sleeper.id })?.status == .inProgress
        }
        #expect(isResumed == true)

        await store.steerTask(id: sleeper.id, message: "check status")
        await store.cancelTask(id: sleeper.id)
        let isCancelled = await waitUntil(timeout: 3.0) {
            await MainActor.run {
                store.tasks.first(where: { $0.id == sleeper.id })?.status == .pending
            }
        }
        #expect(isCancelled == true)
        await store.deleteTask(id: sleeper.id)

        // Verify direct DaemonWebSocketClient ping -> heartbeat
        let directWS = DaemonWebSocketClient(wsURL: client.wsURL)
        let wsStream = await directWS.updates()
        let gotHeartbeat = await withTaskGroup(of: Bool.self) { group in
            group.addTask {
                var sentPing = false
                for await update in wsStream {
                    if case .event(.stateSnapshot) = update, !sentPing {
                        sentPing = true
                        try? await directWS.send(.ping)
                    } else if case .event(.heartbeat) = update {
                        return true
                    }
                }
                return false
            }
            group.addTask {
                try? await Task.sleep(nanoseconds: 3_000_000_000)
                return false
            }
            let first = await group.next() ?? false
            group.cancelAll()
            return first
        }
        await directWS.disconnect()
        #expect(gotHeartbeat == true)

        // Cleanup created workspace & custom profile
        _ = try await client.deleteWorkspace(id: ws.id)
        _ = try await client.deleteAgentProfile(id: customProfile.id)

        // Verify graceful SIGTERM shutdown
        manager.terminateIfOwned()
        #expect(manager.ownsDaemonProcess == false)
    }

    @Test("KnottyStore falls back gracefully to interactive Demo mode when daemon is offline")
    func offlineDemoFallback() async throws {
        let unusedPort = try pickFreeLocalPort()
        let offlineURL = KnottyConstants.buildDaemonURL(host: "127.0.0.1", port: unusedPort)
        let soundPlayer = SoundPlayer(mutedForTesting: true)

        let store = await MainActor.run {
            KnottyStore(
                daemonURL: offlineURL,
                autoStartDaemon: false,
                soundPlayer: soundPlayer
            )
        }
        await MainActor.run { store.start() }
        defer {
            Task { @MainActor in store.stop() }
        }

        let fellBackToDemo = await waitUntil(timeout: 3.0) {
            await MainActor.run { store.connectionMode == .demo }
        }
        #expect(fellBackToDemo == true)

        let initialCount = await MainActor.run { store.tasks.count }
        #expect(initialCount == 5)

        let created = await store.createTask(CreateTaskInput(title: "Offline Knot"))
        #expect(created != nil)
        let newCount = await MainActor.run { store.tasks.count }
        #expect(newCount == 6)

        await MainActor.run {
            store.setCordOpacity(0.55)
        }
        let opacity = await MainActor.run { store.settings.cordOpacity }
        #expect(opacity == 0.55)
    }
}

// MARK: - 5. Header Window Drag Geometry & Red-Thread Priority Sync Tests

@Suite("Header Window Drag Geometry & Red-Thread Priority Sync")
struct HeaderDragAndRedThreadTests {
    @Test("shouldInitiateHeaderWindowDrag covers title & metadata while excluding buttons, resize edges, and outside clicks")
    func headerWindowDragHitTesting() {
        let windowSize = CGSize(width: 680, height: 580)
        let headerRect = CGRect(x: 0, y: 0, width: 680, height: 84)
        let statusBtn = CGRect(x: 16, y: 16, width: 22, height: 22)
        let dirBtn = CGRect(x: 120, y: 54, width: 66, height: 18)
        let tmuxBtn = CGRect(x: 196, y: 54, width: 38, height: 18)
        let windowControls = CGRect(x: 603, y: 14, width: 61, height: 28)
        let excluded = [statusBtn, dirBtn, tmuxBtn, windowControls]

        // 1. Title center (line 1 & line 2) -> initiates drag
        #expect(
            shouldInitiateHeaderWindowDrag(
                pointInTopLeft: CGPoint(x: 240, y: 24),
                headerRect: headerRect,
                excludedControlRects: excluded,
                windowSize: windowSize
            ) == true
        )
        #expect(
            shouldInitiateHeaderWindowDrag(
                pointInTopLeft: CGPoint(x: 240, y: 42),
                headerRect: headerRect,
                excludedControlRects: excluded,
                windowSize: windowSize
            ) == true
        )

        // 2. Non-interactive metadata text & trailing header empty space -> initiates drag
        #expect(
            shouldInitiateHeaderWindowDrag(
                pointInTopLeft: CGPoint(x: 72, y: 62), // status label text
                headerRect: headerRect,
                excludedControlRects: excluded,
                windowSize: windowSize
            ) == true
        )
        #expect(
            shouldInitiateHeaderWindowDrag(
                pointInTopLeft: CGPoint(x: 420, y: 62), // options text / empty spacer
                headerRect: headerRect,
                excludedControlRects: excluded,
                windowSize: windowSize
            ) == true
        )

        // 3. Excluded interactive header controls (+ 1pt safety cushion) -> NEVER steals click
        for rect in excluded {
            #expect(
                shouldInitiateHeaderWindowDrag(
                    pointInTopLeft: CGPoint(x: rect.midX, y: rect.midY),
                    headerRect: headerRect,
                    excludedControlRects: excluded,
                    windowSize: windowSize
                ) == false
            )
            // 1.5pt outside control edge is inside default 2pt safety cushion
            #expect(
                shouldInitiateHeaderWindowDrag(
                    pointInTopLeft: CGPoint(x: rect.minX - 1.5, y: rect.midY),
                    headerRect: headerRect,
                    excludedControlRects: excluded,
                    windowSize: windowSize
                ) == false
            )
        }

        // 4. Outer 5pt resize edges on resizable panels -> preserved for native macOS resize
        #expect(
            shouldInitiateHeaderWindowDrag(
                pointInTopLeft: CGPoint(x: 300, y: 3),
                headerRect: headerRect,
                excludedControlRects: excluded,
                windowSize: windowSize,
                resizeEdgeInset: 5
            ) == false
        )
        #expect(
            shouldInitiateHeaderWindowDrag(
                pointInTopLeft: CGPoint(x: 3, y: 40),
                headerRect: headerRect,
                excludedControlRects: excluded,
                windowSize: windowSize,
                resizeEdgeInset: 5
            ) == false
        )
        #expect(
            shouldInitiateHeaderWindowDrag(
                pointInTopLeft: CGPoint(x: 677, y: 60),
                headerRect: headerRect,
                excludedControlRects: excluded,
                windowSize: windowSize,
                resizeEdgeInset: 5
            ) == false
        )

        // 5. Non-resizable panels pass resizeEdgeInset: 0 so top/side header edge is draggable too
        #expect(
            shouldInitiateHeaderWindowDrag(
                pointInTopLeft: CGPoint(x: 300, y: 2),
                headerRect: headerRect,
                excludedControlRects: excluded,
                windowSize: windowSize,
                resizeEdgeInset: 0
            ) == true
        )

        // 6. Outside header or unmeasured empty headerRect -> false
        #expect(
            shouldInitiateHeaderWindowDrag(
                pointInTopLeft: CGPoint(x: 300, y: 120),
                headerRect: headerRect,
                excludedControlRects: excluded,
                windowSize: windowSize
            ) == false
        )
        #expect(
            shouldInitiateHeaderWindowDrag(
                pointInTopLeft: CGPoint(x: 240, y: 24),
                headerRect: .zero,
                excludedControlRects: excluded,
                windowSize: windowSize
            ) == false
        )
    }

    @Test("Red-thread priority syncs visually across running, paused, completed, and failed tasks")
    @MainActor
    func redThreadPriorityVisualSync() async throws {
        // 1. Pure helpers across every status × priority combination
        for status in TaskStatus.allCases {
            #expect(hasHighPriorityCordThread(priority: .high) == true)
            #expect(hasHighPriorityCordThread(priority: .normal) == false)
            #expect(shouldShowInlineRedThreadBadge(status: status, priority: .normal) == false)

            let expectedInlineBadge = (status != .pending)
            #expect(shouldShowInlineRedThreadBadge(status: status, priority: .high) == expectedInlineBadge)
        }

        // 2. Store priority toggle on a running task preserves .activeWeave AND syncs isHighPriority immediately
        let store = KnottyStore(
            autoStartDaemon: false,
            soundPlayer: SoundPlayer(mutedForTesting: true)
        )
        let runningTask = try #require(store.tasks.first(where: { $0.status == .inProgress }))
        #expect(runningTask.priority == .normal)
        #expect(store.visualMeta(for: runningTask).visualState == .activeWeave)
        #expect(store.visualMeta(for: runningTask).isHighPriority == false)
        #expect(shouldShowInlineRedThreadBadge(for: runningTask) == false)

        await store.updateTask(id: runningTask.id, UpdateTaskInput(priority: .high))
        let updatedRunning = try #require(store.tasks.first(where: { $0.id == runningTask.id }))
        #expect(updatedRunning.status == .inProgress)
        #expect(updatedRunning.priority == .high)
        #expect(hasHighPriorityCordThread(for: updatedRunning) == true)
        #expect(shouldShowInlineRedThreadBadge(for: updatedRunning) == true)
        let runningMeta = store.visualMeta(for: updatedRunning)
        #expect(runningMeta.visualState == .activeWeave)
        #expect(runningMeta.isHighPriority == true)

        // Toggling back to .normal immediately clears the red thread
        await store.updateTask(id: runningTask.id, UpdateTaskInput(priority: .normal))
        let clearedRunning = try #require(store.tasks.first(where: { $0.id == runningTask.id }))
        #expect(clearedRunning.priority == .normal)
        #expect(hasHighPriorityCordThread(for: clearedRunning) == false)
        #expect(shouldShowInlineRedThreadBadge(for: clearedRunning) == false)
        #expect(store.visualMeta(for: clearedRunning).isHighPriority == false)
    }

    @Test("computeNextWindowCycleIndex cycles forward and reverse cleanly across open windows")
    func windowCycleIndexMath() {
        #expect(computeNextWindowCycleIndex(currentIndex: nil, count: 0) == nil)
        #expect(computeNextWindowCycleIndex(currentIndex: 0, count: 1) == 0)
        #expect(computeNextWindowCycleIndex(currentIndex: 0, count: 1, reverse: true) == 0)

        // Forward cycling across 3 windows: 0 -> 1 -> 2 -> 0
        #expect(computeNextWindowCycleIndex(currentIndex: 0, count: 3, reverse: false) == 1)
        #expect(computeNextWindowCycleIndex(currentIndex: 1, count: 3, reverse: false) == 2)
        #expect(computeNextWindowCycleIndex(currentIndex: 2, count: 3, reverse: false) == 0)
        #expect(computeNextWindowCycleIndex(currentIndex: nil, count: 3, reverse: false) == 0)

        // Reverse cycling across 3 windows: 0 -> 2 -> 1 -> 0
        #expect(computeNextWindowCycleIndex(currentIndex: 0, count: 3, reverse: true) == 2)
        #expect(computeNextWindowCycleIndex(currentIndex: 2, count: 3, reverse: true) == 1)
        #expect(computeNextWindowCycleIndex(currentIndex: 1, count: 3, reverse: true) == 0)
        #expect(computeNextWindowCycleIndex(currentIndex: nil, count: 3, reverse: true) == 2)
    }
}

// MARK: - 6. Session Memory, Progress Milestones & Inner-Agent Activity Tests

@Suite("Session Memory & Inner-Agent Activity")
struct SessionActivityTests {
    @Test("KnottyTask decodes full session & activity payload as well as legacy minimal JSON without new fields")
    func taskSessionActivityDecoding() throws {
        let decoder = JSONDecoder()
        let encoder = JSONEncoder()

        // 1. Full daemon payload with all new session memory, activity, and milestone fields
        let fullJSON = """
        {
          "id": "task-full",
          "title": "Verify session memory",
          "description": "Test full decode",
          "status": "in_progress",
          "priority": "high",
          "workingDir": "/Users/tester/Knotty",
          "agentTarget": {"kind":"cli","profileId":"antigravity"},
          "resumeSessionId": "d723c71b-8c42-49ef-a512-903a7d1e4f02",
          "sessionProfileId": "antigravity",
          "sessionBoundAt": "2026-12-22T07:00:00.000Z",
          "initialPromptDispatched": true,
          "agentActivity": "needs_input",
          "agentActivityDetail": "是否保留旧版 HS256 token 兼容回退？",
          "agentActivityUpdatedAt": "2026-12-22T07:15:00.000Z",
          "progressMilestones": [
            {
              "timestamp": "2026-12-22T07:01:00.000Z",
              "summary": "绑定会话 d723c71b",
              "activity": "working",
              "source": "session"
            },
            {
              "timestamp": "2026-12-22T07:08:00.000Z",
              "summary": "通过 MCP 同步方案",
              "activity": "working",
              "source": "mcp"
            },
            {
              "timestamp": "2026-12-22T07:15:00.000Z",
              "summary": "等待用户回答兼容性问题",
              "activity": "needs_input",
              "source": "terminal"
            }
          ],
          "progress": 60,
          "progressNote": "Waiting for user",
          "activeRunId": "run-77",
          "order": 1,
          "createdAt": "2026-12-22T06:55:00.000Z",
          "updatedAt": "2026-12-22T07:15:00.000Z",
          "completedAt": null
        }
        """
        let full = try decoder.decode(KnottyTask.self, from: Data(fullJSON.utf8))
        #expect(full.resumeSessionId == "d723c71b-8c42-49ef-a512-903a7d1e4f02")
        #expect(full.sessionProfileId == "antigravity")
        #expect(full.sessionBoundAt == "2026-12-22T07:00:00.000Z")
        #expect(full.initialPromptDispatched == true)
        #expect(full.agentActivity == .needsInput)
        #expect(full.agentActivityDetail == "是否保留旧版 HS256 token 兼容回退？")
        #expect(full.agentActivityUpdatedAt == "2026-12-22T07:15:00.000Z")
        #expect(full.progressMilestones.count == 3)
        #expect(full.progressMilestones[0].source == .session)
        #expect(full.progressMilestones[1].source == .mcp)
        #expect(full.progressMilestones[2].source == .terminal)
        #expect(full.progressMilestones[2].activity == .needsInput)

        // Round-trip encode/decode preserves every field identically
        let reencoded = try encoder.encode(full)
        let roundTripped = try decoder.decode(KnottyTask.self, from: reencoded)
        #expect(roundTripped == full)

        // 2. Legacy minimal JSON from older daemon (missing all new session/activity/milestone fields)
        let legacyJSON = """
        {
          "id": "task-legacy",
          "title": "Old daemon task",
          "description": "",
          "status": "in_progress",
          "priority": "normal",
          "workingDir": null,
          "agentTarget": {"kind":"cli","profileId":"claude"},
          "progress": null,
          "progressNote": null,
          "activeRunId": "run-1",
          "order": 0,
          "createdAt": "2026-12-20T00:00:00.000Z",
          "updatedAt": "2026-12-20T00:00:00.000Z",
          "completedAt": null
        }
        """
        let legacy = try decoder.decode(KnottyTask.self, from: Data(legacyJSON.utf8))
        #expect(legacy.resumeSessionId == nil)
        #expect(legacy.sessionProfileId == nil)
        #expect(legacy.sessionBoundAt == nil)
        #expect(legacy.initialPromptDispatched == false)
        #expect(legacy.agentActivity == .idle)
        #expect(legacy.agentActivityDetail == nil)
        #expect(legacy.agentActivityUpdatedAt == nil)
        #expect(legacy.progressMilestones.isEmpty)

        // 3. Unknown future enum values fall back cleanly instead of throwing
        let futureJSON = """
        {
          "id": "task-future",
          "title": "Future enum",
          "status": "in_progress",
          "agentActivity": "future_state",
          "progressMilestones": [
            {"timestamp": "2026-12-22T07:20:00.000Z", "summary": "Unknown source", "activity": "future_x", "source": "cloud"}
          ]
        }
        """
        let future = try decoder.decode(KnottyTask.self, from: Data(futureJSON.utf8))
        #expect(future.agentActivity == .idle)
        #expect(future.progressMilestones.count == 1)
        #expect(future.progressMilestones[0].activity == .working)
        #expect(future.progressMilestones[0].source == .terminal)

        // 4. AgentRun decodes new session fields & legacy payloads cleanly
        let runWithSessionJSON = """
        {
          "id": "run-sess",
          "taskId": "task-full",
          "targetKind": "cli",
          "targetId": "antigravity",
          "workingDir": "/repo",
          "pid": 1001,
          "status": "running",
          "startedAt": "2026-12-22T07:00:00.000Z",
          "endedAt": null,
          "exitCode": null,
          "error": null,
          "resumeSessionId": "d723c71b-8c42-49ef-a512-903a7d1e4f02",
          "sessionProfileId": "antigravity",
          "sessionBoundAt": "2026-12-22T07:00:05.000Z"
        }
        """
        let decodedRun = try decoder.decode(AgentRun.self, from: Data(runWithSessionJSON.utf8))
        #expect(decodedRun.resumeSessionId == "d723c71b-8c42-49ef-a512-903a7d1e4f02")
        #expect(decodedRun.sessionProfileId == "antigravity")
        #expect(decodedRun.sessionBoundAt == "2026-12-22T07:00:05.000Z")
    }

    @Test("shortSessionId, effectiveDisplayActivity, shouldAnimateCord, and activity labels behave accurately")
    func activityPresentationHelpers() {
        let ts = "2026-12-22T07:30:00.000Z"

        // shortSessionId formatting & edge cases
        #expect(shortSessionId(nil) == nil)
        #expect(shortSessionId("") == nil)
        #expect(shortSessionId("   \n ") == nil)
        #expect(shortSessionId("abc") == "abc")
        #expect(shortSessionId("d723c71b-8c42-49ef-a512-903a7d1e4f02") == "d723c71b")
        #expect(shortSessionId("  019d2f81-7b4c  ") == "019d2f81")

        // effectiveDisplayActivity returns .idle for completed/failed regardless of stored agentActivity
        let completedTask = KnottyTask(
            id: "t-comp",
            title: "Done",
            status: .completed,
            agentActivity: .turnCompleted,
            createdAt: ts,
            updatedAt: ts
        )
        let failedTask = KnottyTask(
            id: "t-fail",
            title: "Err",
            status: .failed,
            agentActivity: .working,
            createdAt: ts,
            updatedAt: ts
        )
        let workingTask = KnottyTask(
            id: "t-work",
            title: "Working",
            status: .inProgress,
            agentActivity: .working,
            createdAt: ts,
            updatedAt: ts
        )
        let needsInputTask = KnottyTask(
            id: "t-ask",
            title: "Ask",
            status: .inProgress,
            agentActivity: .needsInput,
            createdAt: ts,
            updatedAt: ts
        )
        let turnDoneTask = KnottyTask(
            id: "t-done-turn",
            title: "Turn done",
            status: .inProgress,
            agentActivity: .turnCompleted,
            createdAt: ts,
            updatedAt: ts
        )
        let idleActiveTask = KnottyTask(
            id: "t-idle-active",
            title: "Idle active",
            status: .inProgress,
            agentActivity: .idle,
            createdAt: ts,
            updatedAt: ts
        )

        #expect(effectiveDisplayActivity(for: completedTask) == .idle)
        #expect(effectiveDisplayActivity(for: failedTask) == .idle)
        #expect(effectiveDisplayActivity(for: workingTask) == .working)
        #expect(effectiveDisplayActivity(for: needsInputTask) == .needsInput)
        #expect(effectiveDisplayActivity(for: turnDoneTask) == .turnCompleted)
        #expect(effectiveDisplayActivity(for: idleActiveTask) == .idle)

        // shouldAnimateCord runs 24fps animation ONLY when an inProgress task is .working or .needsInput
        #expect(shouldAnimateCord(for: [completedTask, failedTask, turnDoneTask, idleActiveTask]) == false)
        #expect(shouldAnimateCord(for: [turnDoneTask, workingTask]) == true)
        #expect(shouldAnimateCord(for: [turnDoneTask, needsInputTask]) == true)

        // Human-readable bilingual labels (en default & zh-CN), colors & milestone source labels
        #expect(agentActivityLabel(.working) == "Working")
        #expect(agentActivityLabel(.needsInput) == "Needs Input")
        #expect(agentActivityLabel(.turnCompleted) == "Done")
        #expect(agentActivityLabel(.idle) == "Idle")
        #expect(agentActivityLabel(.working, language: .zhCN) == "执行中")
        #expect(agentActivityLabel(.needsInput, language: .zhCN) == "待你回答")
        #expect(agentActivityLabel(.turnCompleted, language: .zhCN) == "已跑完")
        #expect(agentActivityLabel(.idle, language: .zhCN) == "待命")

        #expect(agentActivityPillLabel(.working) == "● Working")
        #expect(agentActivityPillLabel(.needsInput) == "? Needs Input")
        #expect(agentActivityPillLabel(.turnCompleted) == "✓ Done")
        #expect(agentActivityPillLabel(.idle) == "Idle")
        #expect(agentActivityPillLabel(.working, language: .zhCN) == "● 执行中")
        #expect(agentActivityPillLabel(.needsInput, language: .zhCN) == "? 待你回答")
        #expect(agentActivityPillLabel(.turnCompleted, language: .zhCN) == "✓ 已跑完")
        #expect(agentActivityPillLabel(.idle, language: .zhCN) == "待命")

        #expect(agentActivityDetailBadgeLabel(.working) == "● Working")
        #expect(agentActivityDetailBadgeLabel(.needsInput) == "? Needs Input")
        #expect(agentActivityDetailBadgeLabel(.turnCompleted) == "✓ Turn Done")
        #expect(agentActivityDetailBadgeLabel(.working, language: .zhCN) == "● 内部执行中")
        #expect(agentActivityDetailBadgeLabel(.needsInput, language: .zhCN) == "? 等待你的回答")
        #expect(agentActivityDetailBadgeLabel(.turnCompleted, language: .zhCN) == "✓ 本轮已跑完")

        #expect(agentActivityAccentHex(.needsInput, isDark: false) == "#E08B1A")
        #expect(agentActivityAccentHex(.needsInput, isDark: true) == "#F6B64E")
        #expect(agentActivityAccentHex(.turnCompleted, isDark: false) == "#168447")
        #expect(agentActivityAccentHex(.turnCompleted, isDark: true) == "#5CE099")

        #expect(milestoneSourceLabel(.terminal) == "Terminal")
        #expect(milestoneSourceLabel(.session) == "Session")
        #expect(milestoneSourceLabel(.mcp) == "MCP")
        #expect(milestoneSourceLabel(.terminal, language: .zhCN) == "终端")
        #expect(milestoneSourceLabel(.session, language: .zhCN) == "会话")
        #expect(milestoneSourceLabel(.mcp, language: .zhCN) == "MCP")
        #expect(formatMilestoneClockTime("invalid") == "--:--")
        #expect(formatMilestoneClockTime(ts).count == 5)
    }

    @Test("DispatchTaskInput & UpdateTaskInput encode freshSession, followUpPrompt, and session unbind patches accurately")
    func dispatchAndUpdatePayloadEncoding() throws {
        let encoder = JSONEncoder()
        let decoder = JSONDecoder()

        // 1. DispatchTaskInput with freshSession + followUpPrompt
        let dispatchFresh = DispatchTaskInput(
            agentTarget: .cli(profileId: "codex"),
            followUpPrompt: "继续补齐回归测试",
            freshSession: true
        )
        let dispatchObj = try decoder.decode([String: JSONValue].self, from: try encoder.encode(dispatchFresh))
        #expect(dispatchObj["freshSession"] == .bool(true))
        #expect(dispatchObj["followUpPrompt"] == .string("继续补齐回归测试"))

        // Omitted fields stay omitted
        let dispatchDefault = DispatchTaskInput()
        let defaultObj = try decoder.decode([String: JSONValue].self, from: try encoder.encode(dispatchDefault))
        #expect(defaultObj["freshSession"] == nil)
        #expect(defaultObj["followUpPrompt"] == nil)

        // 2. UpdateTaskInput unbind & activity patches
        let unbindPatch = UpdateTaskInput(
            resumeSessionId: .null,
            sessionProfileId: .null,
            sessionBoundAt: .null,
            initialPromptDispatched: false,
            agentActivity: .needsInput,
            agentActivityDetail: .value("请确认部署环境")
        )
        let patchObj = try decoder.decode([String: JSONValue].self, from: try encoder.encode(unbindPatch))
        #expect(patchObj["resumeSessionId"] == .null)
        #expect(patchObj["sessionProfileId"] == .null)
        #expect(patchObj["sessionBoundAt"] == .null)
        #expect(patchObj["initialPromptDispatched"] == .bool(false))
        #expect(patchObj["agentActivity"] == .string("needs_input"))
        #expect(patchObj["agentActivityDetail"] == .string("请确认部署环境"))
    }

    @Test("KnottyStore.unbindTaskSession and convenience dispatchTask(freshSession:) update state cleanly")
    @MainActor
    func storeUnbindAndFreshDispatch() async throws {
        let store = KnottyStore(
            autoStartDaemon: false,
            soundPlayer: SoundPlayer(mutedForTesting: true)
        )

        let runningTask = try #require(store.tasks.first(where: { $0.id == "demo-task-3" }))
        #expect(runningTask.resumeSessionId != nil)
        #expect(runningTask.sessionProfileId == "claude")
        #expect(runningTask.initialPromptDispatched == true)

        // Unbinding clears session binding & resets initialPromptDispatched
        await store.unbindTaskSession(id: runningTask.id)
        let unbound = try #require(store.tasks.first(where: { $0.id == runningTask.id }))
        #expect(unbound.resumeSessionId == nil)
        #expect(unbound.sessionProfileId == nil)
        #expect(unbound.sessionBoundAt == nil)
        #expect(unbound.initialPromptDispatched == false)

        // Bind a session then dispatch with freshSession: true -> clears old session & applies followUpPrompt
        await store.updateTask(
            id: runningTask.id,
            UpdateTaskInput(
                resumeSessionId: .value("old-session-1234"),
                sessionProfileId: .value("codex"),
                sessionBoundAt: .value("2026-12-22T07:00:00.000Z")
            )
        )
        let outcome = await store.dispatchTask(
            id: runningTask.id,
            target: .cli(profileId: "codex"),
            freshSession: true,
            followUpPrompt: "Start clean audit"
        )
        #expect(outcome == .dispatched)
        let freshlyDispatched = try #require(store.tasks.first(where: { $0.id == runningTask.id }))
        #expect(freshlyDispatched.resumeSessionId == nil)
        #expect(freshlyDispatched.sessionProfileId == nil)
        #expect(freshlyDispatched.sessionBoundAt == nil)
        #expect(freshlyDispatched.initialPromptDispatched == true)
        #expect(freshlyDispatched.agentActivity == .working)
        #expect(freshlyDispatched.agentActivityDetail == "Start clean audit")
    }
}
