import CoreGraphics
import Foundation

// MARK: - Protocol & UI Constants

public enum KnottyConstants {
    public static let defaultDaemonHost = "127.0.0.1"
    public static let defaultDaemonPort = 47891
    public static let defaultDaemonURLString = "http://127.0.0.1:47891"
    public static let defaultDaemonWSURLString = "ws://127.0.0.1:47891/ws"
    public static let defaultDaemonURL = URL(string: "http://127.0.0.1:47891")!
    public static let defaultDaemonWSURL = URL(string: "ws://127.0.0.1:47891/ws")!
    public static let defaultWSPath = "/ws"
    public static let defaultMcpHttpPath = "/mcp"
    public static let protocolVersion = "1.0.0"

    public static let cordOpacityMin: Double = 0.1
    public static let cordOpacityMax: Double = 1.0
    public static let panelOpacityMin: Double = 0.3
    public static let panelOpacityMax: Double = 1.0

    public static let workspacePresetColors: [String] = [
        "#C8553D", // coral-terracotta thread
        "#3D5A80", // indigo dye
        "#588157", // moss green
        "#D4A373", // warm ochre
        "#6D597A", // mulberry plum
        "#4A5759", // stone slate
    ]

    public static let defaultWorkspaceColor = "#C8553D"

    public static let mcpClientTargetPrefix = "mcp-client:"
    public static let mcpAgentTargetPrefix = "mcp:"
    public static let antigravityDesktopMcpTargetId = "mcp-client:antigravity"
    public static let antigravityDesktopMcpLabel = "Antigravity Desktop (MCP)"
    public static let antigravityDesktopMcpShortLabel = "Antigravity Desktop"

    public static func antigravityDesktopMcpLabel(for language: AppLanguage) -> String {
        switch language {
        case .en: return "Antigravity Desktop (MCP)"
        case .zhCN: return "Antigravity 桌面端 (MCP)"
        }
    }

    public static func antigravityDesktopMcpShortLabel(for language: AppLanguage) -> String {
        switch language {
        case .en: return "Antigravity Desktop"
        case .zhCN: return "Antigravity 桌面端"
        }
    }

    public static func buildDaemonURL(host: String = defaultDaemonHost, port: Int = defaultDaemonPort) -> URL {
        URL(string: "http://\(host):\(port)") ?? defaultDaemonURL
    }

    public static func buildDaemonWSURL(host: String = defaultDaemonHost, port: Int = defaultDaemonPort) -> URL {
        URL(string: "ws://\(host):\(port)\(defaultWSPath)") ?? defaultDaemonWSURL
    }

    public static func buildDaemonWSURL(from daemonURL: URL) -> URL {
        guard var components = URLComponents(url: daemonURL, resolvingAgainstBaseURL: false) else {
            return defaultDaemonWSURL
        }
        components.scheme = (components.scheme == "https") ? "wss" : "ws"
        components.path = defaultWSPath
        components.query = nil
        components.fragment = nil
        return components.url ?? defaultDaemonWSURL
    }

    public static func buildMcpHttpURL(from daemonURLString: String = defaultDaemonURLString) -> String {
        let trimmed = daemonURLString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        return "\(trimmed)\(defaultMcpHttpPath)"
    }
}

// MARK: - JSONValue (AnyCodable)

/// Type-safe, `Sendable` arbitrary JSON value used for dynamic fields such as
/// `ControlCommand.payload`, `ControlCommand.result`, and `McpClientConfigs`.
public enum JSONValue: Codable, Sendable, Equatable, Hashable {
    case null
    case bool(Bool)
    case int(Int)
    case double(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let boolVal = try? container.decode(Bool.self) {
            self = .bool(boolVal)
        } else if let intVal = try? container.decode(Int.self) {
            self = .int(intVal)
        } else if let doubleVal = try? container.decode(Double.self) {
            self = .double(doubleVal)
        } else if let stringVal = try? container.decode(String.self) {
            self = .string(stringVal)
        } else if let arrayVal = try? container.decode([JSONValue].self) {
            self = .array(arrayVal)
        } else if let objectVal = try? container.decode([String: JSONValue].self) {
            self = .object(objectVal)
        } else {
            throw DecodingError.dataCorruptedError(
                in: container,
                debugDescription: "Unsupported JSON value"
            )
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null:
            try container.encodeNil()
        case .bool(let value):
            try container.encode(value)
        case .int(let value):
            try container.encode(value)
        case .double(let value):
            try container.encode(value)
        case .string(let value):
            try container.encode(value)
        case .array(let value):
            try container.encode(value)
        case .object(let value):
            try container.encode(value)
        }
    }

    public var isNull: Bool {
        if case .null = self { return true }
        return false
    }

    public var boolValue: Bool? {
        if case .bool(let v) = self { return v }
        return nil
    }

    public var intValue: Int? {
        switch self {
        case .int(let v): return v
        case .double(let v) where v.rounded() == v: return Int(v)
        default: return nil
        }
    }

    public var doubleValue: Double? {
        switch self {
        case .double(let v): return v
        case .int(let v): return Double(v)
        default: return nil
        }
    }

    public var stringValue: String? {
        if case .string(let v) = self { return v }
        return nil
    }

    public var arrayValue: [JSONValue]? {
        if case .array(let v) = self { return v }
        return nil
    }

    public var objectValue: [String: JSONValue]? {
        if case .object(let v) = self { return v }
        return nil
    }

    public subscript(key: String) -> JSONValue? {
        objectValue?[key]
    }

    public var displaySummary: String {
        switch self {
        case .null:
            return ""
        case .bool(let v):
            return v ? "true" : "false"
        case .int(let v):
            return String(v)
        case .double(let v):
            return String(v)
        case .string(let v):
            return v
        case .array, .object:
            return prettyPrintedJSON() ?? ""
        }
    }

    public func prettyPrintedJSON() -> String? {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        guard let data = try? encoder.encode(self) else { return nil }
        return String(data: data, encoding: .utf8)
    }
}

public typealias AnyCodable = JSONValue

extension JSONValue: ExpressibleByNilLiteral {
    public init(nilLiteral: ()) { self = .null }
}

extension JSONValue: ExpressibleByBooleanLiteral {
    public init(booleanLiteral value: Bool) { self = .bool(value) }
}

extension JSONValue: ExpressibleByIntegerLiteral {
    public init(integerLiteral value: Int) { self = .int(value) }
}

extension JSONValue: ExpressibleByFloatLiteral {
    public init(floatLiteral value: Double) { self = .double(value) }
}

extension JSONValue: ExpressibleByStringLiteral {
    public init(stringLiteral value: String) { self = .string(value) }
}

extension JSONValue: ExpressibleByArrayLiteral {
    public init(arrayLiteral elements: JSONValue...) { self = .array(elements) }
}

extension JSONValue: ExpressibleByDictionaryLiteral {
    public init(dictionaryLiteral elements: (String, JSONValue)...) {
        var dict: [String: JSONValue] = [:]
        dict.reserveCapacity(elements.count)
        for (k, v) in elements {
            dict[k] = v
        }
        self = .object(dict)
    }
}

// MARK: - NullablePatch

/// Distinguishes between omitting a key in a JSON PATCH body vs explicitly setting it to `null`.
public enum NullablePatch<T: Codable & Sendable & Equatable>: Sendable, Equatable {
    case omit
    case null
    case value(T)

    public static func fromOptional(_ optional: T?) -> NullablePatch<T> {
        if let unwrapped = optional {
            return .value(unwrapped)
        }
        return .null
    }
}

extension KeyedEncodingContainer {
    mutating func encodeNullablePatch<T: Codable & Sendable & Equatable>(
        _ patch: NullablePatch<T>,
        forKey key: Key
    ) throws {
        switch patch {
        case .omit:
            break
        case .null:
            try encodeNil(forKey: key)
        case .value(let val):
            try encode(val, forKey: key)
        }
    }
}

// MARK: - Task Models

public enum TaskStatus: String, Codable, Sendable, Equatable, Hashable, CaseIterable {
    case pending = "pending"
    case inProgress = "in_progress"
    case completed = "completed"
    case paused = "paused"
    case failed = "failed"
}

public enum TaskPriority: String, Codable, Sendable, Equatable, Hashable, CaseIterable {
    case normal = "normal"
    case high = "high"
}

public enum AgentActivityState: String, Codable, Sendable, Equatable, Hashable, CaseIterable {
    case idle = "idle"
    case working = "working"
    case needsInput = "needs_input"
    case turnCompleted = "turn_completed"
}

public enum TaskProgressMilestoneSource: String, Codable, Sendable, Equatable, Hashable, CaseIterable {
    case terminal = "terminal"
    case session = "session"
    case mcp = "mcp"
}

public struct TaskProgressMilestone: Codable, Sendable, Equatable, Hashable, Identifiable {
    public var timestamp: String
    public var summary: String
    public var activity: AgentActivityState
    public var source: TaskProgressMilestoneSource

    public var id: String {
        "\(timestamp)|\(source.rawValue)|\(activity.rawValue)|\(summary)"
    }

    public init(
        timestamp: String,
        summary: String,
        activity: AgentActivityState = .working,
        source: TaskProgressMilestoneSource = .terminal
    ) {
        self.timestamp = timestamp
        self.summary = summary
        self.activity = activity
        self.source = source
    }

    private enum CodingKeys: String, CodingKey {
        case timestamp
        case summary
        case activity
        case source
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.timestamp = try c.decodeIfPresent(String.self, forKey: .timestamp) ?? ""
        self.summary = try c.decodeIfPresent(String.self, forKey: .summary) ?? ""
        if let rawActivity = try? c.decodeIfPresent(String.self, forKey: .activity),
           let parsedActivity = AgentActivityState(rawValue: rawActivity)
        {
            self.activity = parsedActivity
        } else {
            self.activity = .working
        }
        if let rawSource = try? c.decodeIfPresent(String.self, forKey: .source),
           let parsedSource = TaskProgressMilestoneSource(rawValue: rawSource)
        {
            self.source = parsedSource
        } else {
            self.source = .terminal
        }
    }
}

public enum AgentTarget: Codable, Sendable, Equatable, Hashable {
    case none
    case cli(profileId: String)
    case mcp(agentId: String)

    private enum CodingKeys: String, CodingKey {
        case kind
        case profileId
        case agentId
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let kind = try container.decode(String.self, forKey: .kind)
        switch kind {
        case "none":
            self = .none
        case "cli":
            let profileId = try container.decode(String.self, forKey: .profileId)
            self = .cli(profileId: profileId)
        case "mcp":
            let agentId = try container.decode(String.self, forKey: .agentId)
            self = .mcp(agentId: agentId)
        default:
            throw DecodingError.dataCorruptedError(
                forKey: .kind,
                in: container,
                debugDescription: "Unknown AgentTarget kind: \(kind)"
            )
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .none:
            try container.encode("none", forKey: .kind)
        case .cli(let profileId):
            try container.encode("cli", forKey: .kind)
            try container.encode(profileId, forKey: .profileId)
        case .mcp(let agentId):
            try container.encode("mcp", forKey: .kind)
            try container.encode(agentId, forKey: .agentId)
        }
    }

    public var kind: String {
        switch self {
        case .none: return "none"
        case .cli: return "cli"
        case .mcp: return "mcp"
        }
    }

    public var isAssigned: Bool {
        if case .none = self { return false }
        return true
    }

    public var targetId: String? {
        switch self {
        case .none: return nil
        case .cli(let profileId): return profileId
        case .mcp(let agentId): return agentId
        }
    }
}

public enum KnotVisualState: String, Codable, Sendable, Equatable, Hashable, CaseIterable {
    case tightKnot = "tight-knot"
    case openLoop = "open-loop"
    case accentTie = "accent-tie"
    case activeWeave = "active-weave"
    case pausedLoop = "paused-loop"
    case failedKnot = "failed-knot"
}

// MARK: - Agent Launch Options & Capability Discovery Models

public struct AgentLaunchOptions: Codable, Sendable, Equatable, Hashable {
    public var model: String?
    public var effort: String?
    public var permissionMode: String?
    public var workflow: String?
    public var extraFlags: [String]?

    public init(
        model: String? = nil,
        effort: String? = nil,
        permissionMode: String? = nil,
        workflow: String? = nil,
        extraFlags: [String]? = nil
    ) {
        self.model = model
        self.effort = effort
        self.permissionMode = permissionMode
        self.workflow = workflow
        self.extraFlags = extraFlags
    }

    public var isEmpty: Bool {
        normalizedOrNil() == nil
    }

    public func normalizedOrNil() -> AgentLaunchOptions? {
        let normModel = model?.trimmingCharacters(in: .whitespacesAndNewlines)
        let normEffort = effort?.trimmingCharacters(in: .whitespacesAndNewlines)
        let normMode = permissionMode?.trimmingCharacters(in: .whitespacesAndNewlines)
        let normWorkflow = workflow?.trimmingCharacters(in: .whitespacesAndNewlines)

        var seenFlags: Set<String> = []
        let normFlags: [String] = (extraFlags ?? []).compactMap { raw in
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty, seenFlags.insert(trimmed).inserted else { return nil }
            return trimmed
        }

        let cleanModel = (normModel?.isEmpty == false) ? normModel : nil
        let cleanEffort = (normEffort?.isEmpty == false) ? normEffort : nil
        let cleanMode = (normMode?.isEmpty == false) ? normMode : nil
        let cleanWorkflow = (normWorkflow?.isEmpty == false) ? normWorkflow : nil
        let cleanFlags = normFlags.isEmpty ? nil : normFlags

        if cleanModel == nil && cleanEffort == nil && cleanMode == nil && cleanWorkflow == nil && cleanFlags == nil {
            return nil
        }

        return AgentLaunchOptions(
            model: cleanModel,
            effort: cleanEffort,
            permissionMode: cleanMode,
            workflow: cleanWorkflow,
            extraFlags: cleanFlags
        )
    }

    private enum CodingKeys: String, CodingKey {
        case model
        case effort
        case permissionMode
        case workflow
        case extraFlags
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(model, forKey: .model)
        try c.encodeIfPresent(effort, forKey: .effort)
        try c.encodeIfPresent(permissionMode, forKey: .permissionMode)
        try c.encodeIfPresent(workflow, forKey: .workflow)
        if let extraFlags, !extraFlags.isEmpty {
            try c.encode(extraFlags, forKey: .extraFlags)
        }
    }
}

public struct AgentOptionChoice: Codable, Sendable, Equatable, Hashable, Identifiable {
    public var value: String
    public var label: String
    public var description: String?
    public var badge: String?

    public var id: String { value }

    public init(
        value: String,
        label: String,
        description: String? = nil,
        badge: String? = nil
    ) {
        self.value = value
        self.label = label
        self.description = description
        self.badge = badge
    }
}

public struct AgentModelOption: Codable, Sendable, Equatable, Hashable, Identifiable {
    public var value: String
    public var label: String
    public var supportedEfforts: [String]?

    public var id: String { value }

    public init(
        value: String,
        label: String,
        supportedEfforts: [String]? = nil
    ) {
        self.value = value
        self.label = label
        self.supportedEfforts = supportedEfforts
    }
}

public struct AgentCapabilitySpec: Codable, Sendable, Equatable, Hashable {
    public var targetId: String
    public var models: [AgentModelOption]
    public var defaultModel: String?
    public var efforts: [AgentOptionChoice]
    public var defaultEffort: String?
    public var modes: [AgentOptionChoice]
    public var defaultMode: String?
    public var workflows: [AgentOptionChoice]
    public var toggles: [AgentOptionChoice]

    public init(
        targetId: String,
        models: [AgentModelOption] = [],
        defaultModel: String? = nil,
        efforts: [AgentOptionChoice] = [],
        defaultEffort: String? = nil,
        modes: [AgentOptionChoice] = [],
        defaultMode: String? = nil,
        workflows: [AgentOptionChoice] = [],
        toggles: [AgentOptionChoice] = []
    ) {
        self.targetId = targetId
        self.models = models
        self.defaultModel = defaultModel
        self.efforts = efforts
        self.defaultEffort = defaultEffort
        self.modes = modes
        self.defaultMode = defaultMode
        self.workflows = workflows
        self.toggles = toggles
    }
}

public struct AgentCapabilitiesResponse: Codable, Sendable, Equatable {
    public var capabilities: [String: AgentCapabilitySpec]
    public var updatedAt: String

    public init(
        capabilities: [String: AgentCapabilitySpec],
        updatedAt: String
    ) {
        self.capabilities = capabilities
        self.updatedAt = updatedAt
    }
}

/// Prepends an optional slash workflow prefix (e.g. `/swarm`, `/goal`, `/plan`) to a prompt,
/// matching `@knotty/shared`'s `formatPromptWithWorkflow` 1:1 (case-insensitive, word-boundary safe,
/// never double-prefixing).
public func formatPromptWithWorkflow(_ prompt: String, workflow: String?) -> String {
    guard let rawWorkflow = workflow?.trimmingCharacters(in: .whitespacesAndNewlines),
          !rawWorkflow.isEmpty
    else {
        return prompt
    }

    let trimmedStart = String(prompt.drop(while: { $0.isWhitespace }))
    if trimmedStart.isEmpty {
        return rawWorkflow
    }

    let wfLower = rawWorkflow.lowercased()
    let promptLower = trimmedStart.lowercased()
    if promptLower == wfLower {
        return prompt
    }
    if promptLower.hasPrefix(wfLower) {
        let nextIndex = trimmedStart.index(trimmedStart.startIndex, offsetBy: rawWorkflow.count)
        if nextIndex < trimmedStart.endIndex && trimmedStart[nextIndex].isWhitespace {
            return prompt
        }
    }

    return "\(rawWorkflow) \(trimmedStart)"
}

public struct KnottyTask: Codable, Sendable, Equatable, Hashable, Identifiable {
    public let id: String
    public var title: String
    public var description: String
    public var status: TaskStatus
    public var priority: TaskPriority
    public var workingDir: String?
    public var agentTarget: AgentTarget
    public var agentOptions: AgentLaunchOptions?
    public var resumeSessionId: String?
    public var sessionProfileId: String?
    public var sessionBoundAt: String?
    public var initialPromptDispatched: Bool
    public var agentActivity: AgentActivityState
    public var agentActivityDetail: String?
    public var agentActivityUpdatedAt: String?
    public var progressMilestones: [TaskProgressMilestone]
    public var progress: Double?
    public var progressNote: String?
    public var activeRunId: String?
    public var order: Double
    public var createdAt: String
    public var updatedAt: String
    public var completedAt: String?

    public init(
        id: String,
        title: String,
        description: String = "",
        status: TaskStatus = .pending,
        priority: TaskPriority = .normal,
        workingDir: String? = nil,
        agentTarget: AgentTarget = .none,
        agentOptions: AgentLaunchOptions? = nil,
        resumeSessionId: String? = nil,
        sessionProfileId: String? = nil,
        sessionBoundAt: String? = nil,
        initialPromptDispatched: Bool = false,
        agentActivity: AgentActivityState = .idle,
        agentActivityDetail: String? = nil,
        agentActivityUpdatedAt: String? = nil,
        progressMilestones: [TaskProgressMilestone] = [],
        progress: Double? = nil,
        progressNote: String? = nil,
        activeRunId: String? = nil,
        order: Double = 0,
        createdAt: String,
        updatedAt: String,
        completedAt: String? = nil
    ) {
        self.id = id
        self.title = title
        self.description = description
        self.status = status
        self.priority = priority
        self.workingDir = workingDir
        self.agentTarget = agentTarget
        self.agentOptions = agentOptions
        self.resumeSessionId = resumeSessionId
        self.sessionProfileId = sessionProfileId
        self.sessionBoundAt = sessionBoundAt
        self.initialPromptDispatched = initialPromptDispatched
        self.agentActivity = agentActivity
        self.agentActivityDetail = agentActivityDetail
        self.agentActivityUpdatedAt = agentActivityUpdatedAt
        self.progressMilestones = progressMilestones
        self.progress = progress
        self.progressNote = progressNote
        self.activeRunId = activeRunId
        self.order = order
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.completedAt = completedAt
    }

    private enum CodingKeys: String, CodingKey {
        case id
        case title
        case description
        case status
        case priority
        case workingDir
        case agentTarget
        case agentOptions
        case resumeSessionId
        case sessionProfileId
        case sessionBoundAt
        case initialPromptDispatched
        case agentActivity
        case agentActivityDetail
        case agentActivityUpdatedAt
        case progressMilestones
        case progress
        case progressNote
        case activeRunId
        case order
        case createdAt
        case updatedAt
        case completedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.title = try c.decode(String.self, forKey: .title)
        self.description = try c.decodeIfPresent(String.self, forKey: .description) ?? ""
        self.status = try c.decodeIfPresent(TaskStatus.self, forKey: .status) ?? .pending
        self.priority = try c.decodeIfPresent(TaskPriority.self, forKey: .priority) ?? .normal
        self.workingDir = try c.decodeIfPresent(String.self, forKey: .workingDir)
        self.agentTarget = try c.decodeIfPresent(AgentTarget.self, forKey: .agentTarget) ?? .none
        self.agentOptions = try c.decodeIfPresent(AgentLaunchOptions.self, forKey: .agentOptions)
        self.resumeSessionId = try c.decodeIfPresent(String.self, forKey: .resumeSessionId)
        self.sessionProfileId = try c.decodeIfPresent(String.self, forKey: .sessionProfileId)
        self.sessionBoundAt = try c.decodeIfPresent(String.self, forKey: .sessionBoundAt)
        self.initialPromptDispatched = try c.decodeIfPresent(Bool.self, forKey: .initialPromptDispatched) ?? false
        if let rawActivity = try? c.decodeIfPresent(String.self, forKey: .agentActivity),
           let parsedActivity = AgentActivityState(rawValue: rawActivity)
        {
            self.agentActivity = parsedActivity
        } else {
            self.agentActivity = .idle
        }
        self.agentActivityDetail = try c.decodeIfPresent(String.self, forKey: .agentActivityDetail)
        self.agentActivityUpdatedAt = try c.decodeIfPresent(String.self, forKey: .agentActivityUpdatedAt)
        self.progressMilestones = (try? c.decodeIfPresent([TaskProgressMilestone].self, forKey: .progressMilestones)) ?? []
        self.progress = try c.decodeIfPresent(Double.self, forKey: .progress)
        self.progressNote = try c.decodeIfPresent(String.self, forKey: .progressNote)
        self.activeRunId = try c.decodeIfPresent(String.self, forKey: .activeRunId)
        self.order = try c.decodeIfPresent(Double.self, forKey: .order) ?? 0
        self.createdAt = try c.decodeIfPresent(String.self, forKey: .createdAt) ?? ""
        self.updatedAt = try c.decodeIfPresent(String.self, forKey: .updatedAt) ?? ""
        self.completedAt = try c.decodeIfPresent(String.self, forKey: .completedAt)
    }

    public var visualState: KnotVisualState {
        getKnotVisualState(for: self)
    }

    public var hasActiveAgent: Bool {
        activeRunId != nil && status == .inProgress
    }
}

/// Returns the effective inner-agent activity state to display in UI surfaces.
/// Completed and failed tasks always report `.idle`; other statuses preserve `task.agentActivity`.
public func effectiveDisplayActivity(for task: KnottyTask) -> AgentActivityState {
    switch task.status {
    case .completed, .failed:
        return .idle
    case .pending, .inProgress, .paused:
        return task.agentActivity
    }
}

/// Returns `true` ONLY when at least one active (`inProgress`) task is genuinely `.working`
/// or `.needsInput`, avoiding unnecessary 24fps animation when all agents are settled/idle.
public func shouldAnimateCord(for tasks: [KnottyTask]) -> Bool {
    tasks.contains { task in
        guard task.status == .inProgress else { return false }
        let activity = effectiveDisplayActivity(for: task)
        return activity == .working || activity == .needsInput
    }
}

/// Concise human-readable localized label for an `AgentActivityState`.
public func agentActivityLabel(_ activity: AgentActivityState, language: AppLanguage = .en) -> String {
    switch (activity, language) {
    case (.working, .en): return "Working"
    case (.needsInput, .en): return "Needs Input"
    case (.turnCompleted, .en): return "Done"
    case (.idle, .en): return "Idle"
    case (.working, .zhCN): return "执行中"
    case (.needsInput, .zhCN): return "待你回答"
    case (.turnCompleted, .zhCN): return "已跑完"
    case (.idle, .zhCN): return "待命"
    }
}

/// Slightly more descriptive badge label for Surface 2 (Per-Task Window).
public func agentActivityDetailBadgeLabel(_ activity: AgentActivityState, language: AppLanguage = .en) -> String {
    switch (activity, language) {
    case (.working, .en): return "● Working"
    case (.needsInput, .en): return "? Needs Input"
    case (.turnCompleted, .en): return "✓ Turn Done"
    case (.idle, .en): return "○ Idle"
    case (.working, .zhCN): return "● 内部执行中"
    case (.needsInput, .zhCN): return "? 等待你的回答"
    case (.turnCompleted, .zhCN): return "✓ 本轮已跑完"
    case (.idle, .zhCN): return "○ 待命"
    }
}

/// Compact badge pill label for Hover Bubble & Header indicators.
public func agentActivityPillLabel(_ activity: AgentActivityState, language: AppLanguage = .en) -> String {
    switch (activity, language) {
    case (.working, .en): return "● Working"
    case (.needsInput, .en): return "? Needs Input"
    case (.turnCompleted, .en): return "✓ Done"
    case (.idle, .en): return "Idle"
    case (.working, .zhCN): return "● 执行中"
    case (.needsInput, .zhCN): return "? 待你回答"
    case (.turnCompleted, .zhCN): return "✓ 已跑完"
    case (.idle, .zhCN): return "待命"
    }
}

/// Semantic accent hex color for each `AgentActivityState` (light & dark tuned).
public func agentActivityAccentHex(_ activity: AgentActivityState, isDark: Bool = false) -> String {
    switch activity {
    case .working: return isDark ? "#7B94FF" : "#4F6BF0"
    case .needsInput: return isDark ? "#F6B64E" : "#E08B1A"
    case .turnCompleted: return isDark ? "#5CE099" : "#168447"
    case .idle: return isDark ? "#7A8499" : "#8A92A3"
    }
}

/// Clean short display form (first 8 characters) for a bound agent session UUID.
public func shortSessionId(_ id: String?) -> String? {
    guard let trimmed = id?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
        return nil
    }
    return String(trimmed.prefix(8))
}

/// Localized label for a `TaskProgressMilestoneSource`.
public func milestoneSourceLabel(_ source: TaskProgressMilestoneSource, language: AppLanguage = .en) -> String {
    switch (source, language) {
    case (.terminal, .en): return "Terminal"
    case (.session, .en): return "Session"
    case (.mcp, .en): return "MCP"
    case (.terminal, .zhCN): return "终端"
    case (.session, .zhCN): return "会话"
    case (.mcp, .zhCN): return "MCP"
    }
}

/// Formats an ISO8601 timestamp into 24-hour local `HH:mm` clock time for milestone trails.
public func formatMilestoneClockTime(_ iso: String) -> String {
    guard let date = parseISO8601Date(iso) else { return "--:--" }
    let comps = Calendar.current.dateComponents([.hour, .minute], from: date)
    let h = comps.hour ?? 0
    let m = comps.minute ?? 0
    return String(format: "%02d:%02d", h, m)
}

public func getKnotVisualState(status: TaskStatus, priority: TaskPriority = .normal) -> KnotVisualState {
    switch status {
    case .completed:
        return .tightKnot
    case .inProgress:
        return .activeWeave
    case .paused:
        return .pausedLoop
    case .failed:
        return .failedKnot
    case .pending:
        return priority == .high ? .accentTie : .openLoop
    }
}

public func getKnotVisualState(for task: KnottyTask) -> KnotVisualState {
    getKnotVisualState(status: task.status, priority: task.priority)
}

/// Returns `true` when the knot on the braided cord should weave the coral-red priority thread,
/// regardless of whether the task is pending, running, paused, completed, or failed.
public func hasHighPriorityCordThread(priority: TaskPriority) -> Bool {
    priority == .high
}

public func hasHighPriorityCordThread(for task: KnottyTask) -> Bool {
    hasHighPriorityCordThread(priority: task.priority)
}

/// Returns `true` when secondary surfaces (hover bubble, task hub row, task detail header)
/// should display an inline coral-red `红绳` micro-badge alongside the primary status text.
/// Pending high-priority tasks already render as `.accentTie` (`高优` / `红绳高优`), so only
/// non-`.accentTie` high-priority tasks need the companion micro-badge.
public func shouldShowInlineRedThreadBadge(status: TaskStatus, priority: TaskPriority) -> Bool {
    priority == .high && getKnotVisualState(status: status, priority: priority) != .accentTie
}

public func shouldShowInlineRedThreadBadge(for task: KnottyTask) -> Bool {
    shouldShowInlineRedThreadBadge(status: task.status, priority: task.priority)
}

public struct TaskVisualMeta: Sendable, Equatable {
    public let visualState: KnotVisualState
    public let statusLabelEn: String
    public let statusLabelZh: String
    public let agentLabel: String?
    public let accentHex: String
    public let isHighPriority: Bool

    public init(
        visualState: KnotVisualState,
        statusLabelEn: String,
        statusLabelZh: String,
        agentLabel: String?,
        accentHex: String,
        isHighPriority: Bool = false
    ) {
        self.visualState = visualState
        self.statusLabelEn = statusLabelEn
        self.statusLabelZh = statusLabelZh
        self.agentLabel = agentLabel
        self.accentHex = accentHex
        self.isHighPriority = isHighPriority
    }
}

// MARK: - Settings Models

public enum DockEdge: String, Codable, Sendable, Equatable, Hashable, CaseIterable {
    case right = "right"
    case left = "left"
}

public enum KnotLayout: String, Codable, Sendable, Equatable, Hashable, CaseIterable {
    case settledBottom = "settled-bottom"
    case settledTop = "settled-top"
    case chronological = "chronological"
}

public enum KnottyTheme: String, Codable, Sendable, Equatable, Hashable, CaseIterable {
    case light = "light"
    case dark = "dark"
    case system = "system"
}

public enum ExecutionMode: String, Codable, Sendable, Equatable, Hashable, CaseIterable {
    case tmux = "tmux"
    case background = "background"
}

public enum PanelWidthMode: String, Codable, Sendable, Equatable, Hashable, CaseIterable {
    case wide = "wide"
    case compact = "compact"
}

public enum AppLanguage: String, Codable, Sendable, Equatable, Hashable, CaseIterable {
    case en = "en"
    case zhCN = "zh-CN"
}

public struct AppearanceSettings: Codable, Sendable, Equatable, Hashable {
    public var cordOpacity: Double
    public var panelOpacity: Double
    public var hoverOpacityBoost: Bool
    public var hoverOpacityTarget: Double
    public var dockEdge: DockEdge
    public var cordX: Double?
    public var cordY: Double
    public var soundEnabled: Bool
    public var knotLayout: KnotLayout
    public var theme: KnottyTheme
    public var globalShortcut: String
    public var defaultWorkingDir: String
    public var executionMode: ExecutionMode
    public var panelWidthMode: PanelWidthMode
    public var language: AppLanguage

    public init(
        cordOpacity: Double = 0.85,
        panelOpacity: Double = 0.88,
        hoverOpacityBoost: Bool = true,
        hoverOpacityTarget: Double = 0.96,
        dockEdge: DockEdge = .right,
        cordX: Double? = nil,
        cordY: Double = 28,
        soundEnabled: Bool = true,
        knotLayout: KnotLayout = .settledBottom,
        theme: KnottyTheme = .light,
        globalShortcut: String = "CommandOrControl+Shift+K",
        defaultWorkingDir: String = "",
        executionMode: ExecutionMode = .tmux,
        panelWidthMode: PanelWidthMode = .wide,
        language: AppLanguage = .en
    ) {
        self.cordOpacity = cordOpacity
        self.panelOpacity = panelOpacity
        self.hoverOpacityBoost = hoverOpacityBoost
        self.hoverOpacityTarget = hoverOpacityTarget
        self.dockEdge = dockEdge
        self.cordX = cordX
        self.cordY = cordY
        self.soundEnabled = soundEnabled
        self.knotLayout = knotLayout
        self.theme = theme
        self.globalShortcut = globalShortcut
        self.defaultWorkingDir = defaultWorkingDir
        self.executionMode = executionMode
        self.panelWidthMode = panelWidthMode
        self.language = language
    }

    public static func defaults(defaultWorkingDir: String = "") -> AppearanceSettings {
        AppearanceSettings(defaultWorkingDir: defaultWorkingDir)
    }

    private enum CodingKeys: String, CodingKey {
        case cordOpacity
        case panelOpacity
        case hoverOpacityBoost
        case hoverOpacityTarget
        case dockEdge
        case cordX
        case cordY
        case soundEnabled
        case knotLayout
        case theme
        case globalShortcut
        case defaultWorkingDir
        case executionMode
        case panelWidthMode
        case language
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.cordOpacity = try c.decodeIfPresent(Double.self, forKey: .cordOpacity) ?? 0.85
        self.panelOpacity = try c.decodeIfPresent(Double.self, forKey: .panelOpacity) ?? 0.88
        self.hoverOpacityBoost = try c.decodeIfPresent(Bool.self, forKey: .hoverOpacityBoost) ?? true
        self.hoverOpacityTarget = try c.decodeIfPresent(Double.self, forKey: .hoverOpacityTarget) ?? 0.96
        self.dockEdge = try c.decodeIfPresent(DockEdge.self, forKey: .dockEdge) ?? .right
        self.cordX = try c.decodeIfPresent(Double.self, forKey: .cordX)
        self.cordY = try c.decodeIfPresent(Double.self, forKey: .cordY) ?? 28
        self.soundEnabled = try c.decodeIfPresent(Bool.self, forKey: .soundEnabled) ?? true
        self.knotLayout = try c.decodeIfPresent(KnotLayout.self, forKey: .knotLayout) ?? .settledBottom
        self.theme = try c.decodeIfPresent(KnottyTheme.self, forKey: .theme) ?? .light
        self.globalShortcut = try c.decodeIfPresent(String.self, forKey: .globalShortcut) ?? "CommandOrControl+Shift+K"
        self.defaultWorkingDir = try c.decodeIfPresent(String.self, forKey: .defaultWorkingDir) ?? ""
        self.executionMode = try c.decodeIfPresent(ExecutionMode.self, forKey: .executionMode) ?? .tmux
        self.panelWidthMode = try c.decodeIfPresent(PanelWidthMode.self, forKey: .panelWidthMode) ?? .wide
        if let rawLang = try? c.decodeIfPresent(String.self, forKey: .language),
           let parsedLang = AppLanguage(rawValue: rawLang)
        {
            self.language = parsedLang
        } else {
            self.language = .en
        }
    }
}

// MARK: - Workspace & Agent Profile Models

public struct WorkspacePreset: Codable, Sendable, Equatable, Hashable, Identifiable {
    public let id: String
    public var name: String
    public var path: String
    public var defaultAgentProfileId: String?
    public var color: String
    public var lastUsedAt: String?

    public init(
        id: String,
        name: String,
        path: String,
        defaultAgentProfileId: String? = nil,
        color: String = KnottyConstants.defaultWorkspaceColor,
        lastUsedAt: String? = nil
    ) {
        self.id = id
        self.name = name
        self.path = path
        self.defaultAgentProfileId = defaultAgentProfileId
        self.color = color
        self.lastUsedAt = lastUsedAt
    }
}

public struct AgentProfile: Codable, Sendable, Equatable, Hashable, Identifiable {
    public let id: String
    public var name: String
    public var command: String
    public var argsTemplate: [String]
    public var interactiveArgsTemplate: [String]?
    public var description: String
    public var supportsStdin: Bool
    public var builtIn: Bool
    public var detected: Bool?

    public init(
        id: String,
        name: String,
        command: String,
        argsTemplate: [String],
        interactiveArgsTemplate: [String]? = nil,
        description: String = "",
        supportsStdin: Bool = true,
        builtIn: Bool = false,
        detected: Bool? = nil
    ) {
        self.id = id
        self.name = name
        self.command = command
        self.argsTemplate = argsTemplate
        self.interactiveArgsTemplate = interactiveArgsTemplate
        self.description = description
        self.supportsStdin = supportsStdin
        self.builtIn = builtIn
        self.detected = detected
    }

    public var isDetected: Bool {
        detected ?? false
    }

    public static let builtInDefaults: [AgentProfile] = [
        AgentProfile(
            id: "antigravity",
            name: "Antigravity (agy)",
            command: "agy",
            argsTemplate: ["--mode", "auto", "-p", "{{prompt}}"],
            interactiveArgsTemplate: [],
            description: "Google Antigravity CLI (shares account, MCP, and conversations with Antigravity Desktop)",
            supportsStdin: false,
            builtIn: true
        ),
        AgentProfile(
            id: "claude",
            name: "Claude Code",
            command: "claude",
            argsTemplate: ["-p", "{{prompt}}"],
            interactiveArgsTemplate: [],
            description: "Anthropic Claude Code CLI (interactive tmux TUI or non-interactive print mode)",
            supportsStdin: false,
            builtIn: true
        ),
        AgentProfile(
            id: "codex",
            name: "OpenAI Codex",
            command: "codex",
            argsTemplate: ["exec", "--skip-git-repo-check", "{{prompt}}"],
            interactiveArgsTemplate: [],
            description: "OpenAI Codex CLI (interactive tmux TUI or non-interactive exec mode)",
            supportsStdin: false,
            builtIn: true
        ),
        AgentProfile(
            id: "gemini",
            name: "Gemini CLI",
            command: "gemini",
            argsTemplate: ["-p", "{{prompt}}"],
            interactiveArgsTemplate: [],
            description: "Google Gemini CLI (interactive tmux TUI or non-interactive prompt mode)",
            supportsStdin: false,
            builtIn: true
        ),
        AgentProfile(
            id: "aider",
            name: "Aider",
            command: "aider",
            argsTemplate: ["--yes-always", "--message", "{{prompt}}"],
            interactiveArgsTemplate: [],
            description: "Aider AI pair programming CLI (interactive tmux session or non-interactive message mode)",
            supportsStdin: false,
            builtIn: true
        ),
        AgentProfile(
            id: "shell",
            name: "Shell Command",
            command: "/bin/sh",
            argsTemplate: ["-lc", "{{prompt}}"],
            interactiveArgsTemplate: nil,
            description: "Direct POSIX shell command runner (works out-of-the-box for shell tasks & testing)",
            supportsStdin: true,
            builtIn: true
        ),
    ]
}

// MARK: - Run & Log Models

public enum AgentRunTargetKind: String, Codable, Sendable, Equatable, Hashable, CaseIterable {
    case cli = "cli"
    case mcp = "mcp"
}

public enum AgentRunStatus: String, Codable, Sendable, Equatable, Hashable, CaseIterable {
    case running = "running"
    case paused = "paused"
    case completed = "completed"
    case failed = "failed"
    case cancelled = "cancelled"
}

public struct AgentRun: Codable, Sendable, Equatable, Hashable, Identifiable {
    public let id: String
    public var taskId: String
    public var targetKind: AgentRunTargetKind
    public var targetId: String
    public var workingDir: String?
    public var pid: Int?
    public var status: AgentRunStatus
    public var startedAt: String
    public var endedAt: String?
    public var exitCode: Int?
    public var error: String?
    public var tmuxSession: String?
    public var tmuxWindowId: String?
    public var tmuxWindowName: String?
    public var tmuxPaneId: String?
    public var resumeSessionId: String?
    public var sessionProfileId: String?
    public var sessionBoundAt: String?

    public init(
        id: String,
        taskId: String,
        targetKind: AgentRunTargetKind,
        targetId: String,
        workingDir: String? = nil,
        pid: Int? = nil,
        status: AgentRunStatus,
        startedAt: String,
        endedAt: String? = nil,
        exitCode: Int? = nil,
        error: String? = nil,
        tmuxSession: String? = nil,
        tmuxWindowId: String? = nil,
        tmuxWindowName: String? = nil,
        tmuxPaneId: String? = nil,
        resumeSessionId: String? = nil,
        sessionProfileId: String? = nil,
        sessionBoundAt: String? = nil
    ) {
        self.id = id
        self.taskId = taskId
        self.targetKind = targetKind
        self.targetId = targetId
        self.workingDir = workingDir
        self.pid = pid
        self.status = status
        self.startedAt = startedAt
        self.endedAt = endedAt
        self.exitCode = exitCode
        self.error = error
        self.tmuxSession = tmuxSession
        self.tmuxWindowId = tmuxWindowId
        self.tmuxWindowName = tmuxWindowName
        self.tmuxPaneId = tmuxPaneId
        self.resumeSessionId = resumeSessionId
        self.sessionProfileId = sessionProfileId
        self.sessionBoundAt = sessionBoundAt
    }
}

public enum AgentLogStream: String, Codable, Sendable, Equatable, Hashable, CaseIterable {
    case stdout = "stdout"
    case stderr = "stderr"
    case system = "system"
    case steer = "steer"
}

public struct AgentLogEntry: Codable, Sendable, Equatable, Hashable, Identifiable {
    public let id: String
    public var runId: String
    public var taskId: String
    public var stream: AgentLogStream
    public var text: String
    public var timestamp: String

    public init(
        id: String,
        runId: String,
        taskId: String,
        stream: AgentLogStream,
        text: String,
        timestamp: String
    ) {
        self.id = id
        self.runId = runId
        self.taskId = taskId
        self.stream = stream
        self.text = text
        self.timestamp = timestamp
    }
}

// MARK: - Connected External MCP Agent & Reverse Control Models

public enum ConnectedAgentStatus: String, Codable, Sendable, Equatable, Hashable, CaseIterable {
    case idle = "idle"
    case busy = "busy"
    case paused = "paused"
    case disconnected = "disconnected"
}

public struct ConnectedAgent: Codable, Sendable, Equatable, Hashable, Identifiable {
    public let id: String
    public var name: String
    public var clientType: String
    public var workingDir: String?
    public var capabilities: [String]
    public var status: ConnectedAgentStatus
    public var currentTaskId: String?
    public var registeredAt: String
    public var lastHeartbeatAt: String

    public init(
        id: String,
        name: String,
        clientType: String,
        workingDir: String? = nil,
        capabilities: [String] = [],
        status: ConnectedAgentStatus = .idle,
        currentTaskId: String? = nil,
        registeredAt: String,
        lastHeartbeatAt: String
    ) {
        self.id = id
        self.name = name
        self.clientType = clientType
        self.workingDir = workingDir
        self.capabilities = capabilities
        self.status = status
        self.currentTaskId = currentTaskId
        self.registeredAt = registeredAt
        self.lastHeartbeatAt = lastHeartbeatAt
    }

    public var isOnline: Bool {
        status != .disconnected
    }
}

public enum ControlCommandType: String, Codable, Sendable, Equatable, Hashable, CaseIterable {
    case dispatchTask = "dispatch_task"
    case pause = "pause"
    case resume = "resume"
    case cancel = "cancel"
    case steer = "steer"
    case changeWorkdir = "change_workdir"
}

public enum ControlCommandStatus: String, Codable, Sendable, Equatable, Hashable, CaseIterable {
    case queued = "queued"
    case delivered = "delivered"
    case acked = "acked"
    case failed = "failed"
    case expired = "expired"
}

public struct ControlCommand: Codable, Sendable, Equatable, Hashable, Identifiable {
    public let id: String
    public var agentId: String
    public var taskId: String?
    public var type: ControlCommandType
    public var payload: [String: JSONValue]
    public var status: ControlCommandStatus
    public var createdAt: String
    public var deliveredAt: String?
    public var ackedAt: String?
    public var result: JSONValue?

    public init(
        id: String,
        agentId: String,
        taskId: String? = nil,
        type: ControlCommandType,
        payload: [String: JSONValue] = [:],
        status: ControlCommandStatus = .queued,
        createdAt: String,
        deliveredAt: String? = nil,
        ackedAt: String? = nil,
        result: JSONValue? = nil
    ) {
        self.id = id
        self.agentId = agentId
        self.taskId = taskId
        self.type = type
        self.payload = payload
        self.status = status
        self.createdAt = createdAt
        self.deliveredAt = deliveredAt
        self.ackedAt = ackedAt
        self.result = result
    }
}

// MARK: - App State Snapshot

public struct AppStateSnapshot: Codable, Sendable, Equatable {
    public var tasks: [KnottyTask]
    public var workspaces: [WorkspacePreset]
    public var settings: AppearanceSettings
    public var agentProfiles: [AgentProfile]
    public var runs: [AgentRun]
    public var connectedAgents: [ConnectedAgent]
    public var commands: [ControlCommand]

    public init(
        tasks: [KnottyTask] = [],
        workspaces: [WorkspacePreset] = [],
        settings: AppearanceSettings = .defaults(),
        agentProfiles: [AgentProfile] = AgentProfile.builtInDefaults,
        runs: [AgentRun] = [],
        connectedAgents: [ConnectedAgent] = [],
        commands: [ControlCommand] = []
    ) {
        self.tasks = tasks
        self.workspaces = workspaces
        self.settings = settings
        self.agentProfiles = agentProfiles
        self.runs = runs
        self.connectedAgents = connectedAgents
        self.commands = commands
    }
}

// MARK: - MCP Client Config Models (GET /api/mcp/config)

public enum McpClientId: String, Codable, Sendable, Equatable, Hashable, CaseIterable {
    case antigravity = "antigravity"
    case claudeDesktop = "claudeDesktop"
    case claudeCode = "claudeCode"
    case cursor = "cursor"
}

public struct McpCliCommands: Codable, Sendable, Equatable, Hashable {
    public var stdio: String?
    public var http: String?

    public init(stdio: String? = nil, http: String? = nil) {
        self.stdio = stdio
        self.http = http
    }
}

public struct McpClientConfigEntry: Codable, Sendable, Equatable, Hashable, Identifiable {
    public var client: McpClientId
    public var label: String
    public var configPathHint: String
    public var stdioConfig: [String: JSONValue]
    public var stdioJson: String
    public var httpConfig: [String: JSONValue]?
    public var httpJson: String?
    public var cliCommands: McpCliCommands?
    public var notes: String

    public var id: String { client.rawValue }

    public init(
        client: McpClientId,
        label: String,
        configPathHint: String,
        stdioConfig: [String: JSONValue],
        stdioJson: String,
        httpConfig: [String: JSONValue]? = nil,
        httpJson: String? = nil,
        cliCommands: McpCliCommands? = nil,
        notes: String
    ) {
        self.client = client
        self.label = label
        self.configPathHint = configPathHint
        self.stdioConfig = stdioConfig
        self.stdioJson = stdioJson
        self.httpConfig = httpConfig
        self.httpJson = httpJson
        self.cliCommands = cliCommands
        self.notes = notes
    }
}

public struct McpClientConfigs: Codable, Sendable, Equatable {
    public var serverName: String
    public var daemonUrl: String
    public var mcpHttpUrl: String
    public var mcpCliPath: String
    public var antigravity: McpClientConfigEntry
    public var claudeDesktop: McpClientConfigEntry
    public var claudeCode: McpClientConfigEntry
    public var cursor: McpClientConfigEntry

    public init(
        serverName: String,
        daemonUrl: String,
        mcpHttpUrl: String,
        mcpCliPath: String,
        antigravity: McpClientConfigEntry,
        claudeDesktop: McpClientConfigEntry,
        claudeCode: McpClientConfigEntry,
        cursor: McpClientConfigEntry
    ) {
        self.serverName = serverName
        self.daemonUrl = daemonUrl
        self.mcpHttpUrl = mcpHttpUrl
        self.mcpCliPath = mcpCliPath
        self.antigravity = antigravity
        self.claudeDesktop = claudeDesktop
        self.claudeCode = claudeCode
        self.cursor = cursor
    }

    public var allEntries: [McpClientConfigEntry] {
        [antigravity, claudeDesktop, claudeCode, cursor]
    }

    public func entry(for client: McpClientId) -> McpClientConfigEntry {
        switch client {
        case .antigravity: return antigravity
        case .claudeDesktop: return claudeDesktop
        case .claudeCode: return claudeCode
        case .cursor: return cursor
        }
    }
}

public struct McpClientConfigResponse: Codable, Sendable, Equatable {
    public var daemonUrl: String
    public var mcpHttpUrl: String
    public var mcpCliPath: String
    public var configs: McpClientConfigs

    public init(
        daemonUrl: String,
        mcpHttpUrl: String,
        mcpCliPath: String,
        configs: McpClientConfigs
    ) {
        self.daemonUrl = daemonUrl
        self.mcpHttpUrl = mcpHttpUrl
        self.mcpCliPath = mcpCliPath
        self.configs = configs
    }
}

// MARK: - REST Response Payloads

public struct HealthResponse: Codable, Sendable, Equatable {
    public let ok: Bool
    public let protocolVersion: String
    public let daemonUrl: String
    public let wsUrl: String
    public let mcpHttpUrl: String
    public let mcpEnabled: Bool
    public let tmuxAvailable: Bool?
    public let tmuxSession: String?
    public let pid: Int
    public let uptimeMs: Double

    public init(
        ok: Bool,
        protocolVersion: String,
        daemonUrl: String,
        wsUrl: String,
        mcpHttpUrl: String,
        mcpEnabled: Bool,
        tmuxAvailable: Bool? = nil,
        tmuxSession: String? = nil,
        pid: Int,
        uptimeMs: Double
    ) {
        self.ok = ok
        self.protocolVersion = protocolVersion
        self.daemonUrl = daemonUrl
        self.wsUrl = wsUrl
        self.mcpHttpUrl = mcpHttpUrl
        self.mcpEnabled = mcpEnabled
        self.tmuxAvailable = tmuxAvailable
        self.tmuxSession = tmuxSession
        self.pid = pid
        self.uptimeMs = uptimeMs
    }
}

public enum TaskFocusMechanism: String, Codable, Sendable, Equatable, Hashable, CaseIterable {
    case iterm2 = "iterm2"
    case terminal = "terminal"
    case antigravity = "antigravity"
    case tmux = "tmux"
}

public struct TaskFocusResponse: Codable, Sendable, Equatable {
    public let focused: Bool
    public let mechanism: String
    public let session: String?
    public let windowId: String?
    public let message: String?

    public init(
        focused: Bool,
        mechanism: String,
        session: String? = nil,
        windowId: String? = nil,
        message: String? = nil
    ) {
        self.focused = focused
        self.mechanism = mechanism
        self.session = session
        self.windowId = windowId
        self.message = message
    }

    public var parsedMechanism: TaskFocusMechanism? {
        TaskFocusMechanism(rawValue: mechanism)
    }
}

public struct TaskDetailResponse: Codable, Sendable, Equatable {
    public let task: KnottyTask
    public let runs: [AgentRun]
    public let logs: [AgentLogEntry]

    public init(task: KnottyTask, runs: [AgentRun], logs: [AgentLogEntry]) {
        self.task = task
        self.runs = runs
        self.logs = logs
    }
}

public struct TaskMutationResponse: Codable, Sendable, Equatable {
    public let task: KnottyTask
    public let run: AgentRun?
    public let command: ControlCommand?

    public init(task: KnottyTask, run: AgentRun? = nil, command: ControlCommand? = nil) {
        self.task = task
        self.run = run
        self.command = command
    }
}

public struct DeleteResponse: Codable, Sendable, Equatable {
    public let deleted: Bool
    public let id: String

    public init(deleted: Bool, id: String) {
        self.deleted = deleted
        self.id = id
    }
}

public struct ClearCompletedResponse: Codable, Sendable, Equatable {
    public let clearedIds: [String]
    public let remainingCount: Int

    public init(clearedIds: [String], remainingCount: Int) {
        self.clearedIds = clearedIds
        self.remainingCount = remainingCount
    }
}

public struct TasksListResponse: Codable, Sendable, Equatable {
    public let tasks: [KnottyTask]
}

public struct WorkspaceResponse: Codable, Sendable, Equatable {
    public let workspace: WorkspacePreset
}

public struct WorkspacesListResponse: Codable, Sendable, Equatable {
    public let workspaces: [WorkspacePreset]
}

public struct SettingsResponse: Codable, Sendable, Equatable {
    public let settings: AppearanceSettings
}

public struct AgentProfileResponse: Codable, Sendable, Equatable {
    public let profile: AgentProfile
}

public struct AgentProfilesListResponse: Codable, Sendable, Equatable {
    public let profiles: [AgentProfile]
}

public struct RunsListResponse: Codable, Sendable, Equatable {
    public let runs: [AgentRun]
}

public struct RunDetailResponse: Codable, Sendable, Equatable {
    public let run: AgentRun
    public let logs: [AgentLogEntry]
}

public struct RunLogsResponse: Codable, Sendable, Equatable {
    public let logs: [AgentLogEntry]
}

public struct ConnectedAgentsListResponse: Codable, Sendable, Equatable {
    public let agents: [ConnectedAgent]
}

public struct ControlCommandResponse: Codable, Sendable, Equatable {
    public let command: ControlCommand
}

public struct CommandsListResponse: Codable, Sendable, Equatable {
    public let commands: [ControlCommand]
}

// MARK: - Historical External Agent Sessions (GET /api/agent-sessions & POST /api/agent-sessions/import)

public struct ExternalAgentSession: Codable, Sendable, Equatable, Hashable, Identifiable {
    public let id: String
    public var profileId: String
    public var agentName: String
    public var title: String
    public var preview: String?
    public var workingDir: String?
    public var updatedAt: String
    public var status: String // "active" | "idle"
    public var sizeText: String?
    public var alreadyImportedTaskId: String?

    public init(
        id: String,
        profileId: String,
        agentName: String,
        title: String,
        preview: String? = nil,
        workingDir: String? = nil,
        updatedAt: String,
        status: String = "idle",
        sizeText: String? = nil,
        alreadyImportedTaskId: String? = nil
    ) {
        self.id = id
        self.profileId = profileId
        self.agentName = agentName
        self.title = title
        self.preview = preview
        self.workingDir = workingDir
        self.updatedAt = updatedAt
        self.status = status
        self.sizeText = sizeText
        self.alreadyImportedTaskId = alreadyImportedTaskId
    }

    private enum CodingKeys: String, CodingKey {
        case id
        case profileId
        case agentName
        case title
        case preview
        case workingDir
        case updatedAt
        case status
        case sizeText
        case alreadyImportedTaskId
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.profileId = try c.decode(String.self, forKey: .profileId)
        self.agentName = try c.decode(String.self, forKey: .agentName)
        self.title = try c.decode(String.self, forKey: .title)
        self.preview = try c.decodeIfPresent(String.self, forKey: .preview)
        self.workingDir = try c.decodeIfPresent(String.self, forKey: .workingDir)
        self.updatedAt = try c.decode(String.self, forKey: .updatedAt)
        self.status = try c.decodeIfPresent(String.self, forKey: .status) ?? "idle"
        self.sizeText = try c.decodeIfPresent(String.self, forKey: .sizeText)
        self.alreadyImportedTaskId = try c.decodeIfPresent(String.self, forKey: .alreadyImportedTaskId)
    }

    public var isActive: Bool {
        status.lowercased() == "active"
    }

    public var shortId: String {
        String(id.prefix(8))
    }
}

public struct ExternalAgentSessionsResponse: Codable, Sendable, Equatable {
    public var sessions: [ExternalAgentSession]
    public var scannedAt: String

    public init(sessions: [ExternalAgentSession], scannedAt: String) {
        self.sessions = sessions
        self.scannedAt = scannedAt
    }
}

public struct ImportExternalSessionInput: Codable, Sendable, Equatable {
    public var sessionId: String
    public var profileId: String
    public var title: String
    public var description: String?
    public var workingDir: String?
    public var priority: TaskPriority?
    public var agentOptions: AgentLaunchOptions?
    public var autoDispatch: Bool?

    public init(
        sessionId: String,
        profileId: String,
        title: String,
        description: String? = nil,
        workingDir: String? = nil,
        priority: TaskPriority? = nil,
        agentOptions: AgentLaunchOptions? = nil,
        autoDispatch: Bool? = nil
    ) {
        self.sessionId = sessionId
        self.profileId = profileId
        self.title = title
        self.description = description
        self.workingDir = workingDir
        self.priority = priority
        self.agentOptions = agentOptions
        self.autoDispatch = autoDispatch
    }
}

// MARK: - REST Request Input Payloads

public struct CreateTaskInput: Codable, Sendable, Equatable {
    public var title: String
    public var description: String
    public var status: TaskStatus
    public var priority: TaskPriority
    public var workingDir: String?
    public var agentTarget: AgentTarget
    public var agentOptions: AgentLaunchOptions?
    public var resumeSessionId: String?
    public var progress: Double?
    public var progressNote: String?
    public var order: Double?
    public var autoDispatch: Bool?
    public var promptOverride: String?
    public var executionMode: ExecutionMode?

    public init(
        title: String,
        description: String = "",
        status: TaskStatus = .pending,
        priority: TaskPriority = .normal,
        workingDir: String? = nil,
        agentTarget: AgentTarget = .none,
        agentOptions: AgentLaunchOptions? = nil,
        resumeSessionId: String? = nil,
        progress: Double? = nil,
        progressNote: String? = nil,
        order: Double? = nil,
        autoDispatch: Bool? = nil,
        promptOverride: String? = nil,
        executionMode: ExecutionMode? = nil
    ) {
        self.title = title
        self.description = description
        self.status = status
        self.priority = priority
        self.workingDir = workingDir
        self.agentTarget = agentTarget
        self.agentOptions = agentOptions
        self.resumeSessionId = resumeSessionId
        self.progress = progress
        self.progressNote = progressNote
        self.order = order
        self.autoDispatch = autoDispatch
        self.promptOverride = promptOverride
        self.executionMode = executionMode
    }
}

public struct UpdateTaskInput: Encodable, Sendable, Equatable {
    public var title: String?
    public var description: String?
    public var status: TaskStatus?
    public var priority: TaskPriority?
    public var workingDir: NullablePatch<String>
    public var agentTarget: AgentTarget?
    public var agentOptions: NullablePatch<AgentLaunchOptions>
    public var resumeSessionId: NullablePatch<String>
    public var sessionProfileId: NullablePatch<String>
    public var sessionBoundAt: NullablePatch<String>
    public var initialPromptDispatched: Bool?
    public var agentActivity: AgentActivityState?
    public var agentActivityDetail: NullablePatch<String>
    public var progress: NullablePatch<Double>
    public var progressNote: NullablePatch<String>
    public var activeRunId: NullablePatch<String>
    public var order: Double?
    public var completedAt: NullablePatch<String>

    public init(
        title: String? = nil,
        description: String? = nil,
        status: TaskStatus? = nil,
        priority: TaskPriority? = nil,
        workingDir: NullablePatch<String> = .omit,
        agentTarget: AgentTarget? = nil,
        agentOptions: NullablePatch<AgentLaunchOptions> = .omit,
        resumeSessionId: NullablePatch<String> = .omit,
        sessionProfileId: NullablePatch<String> = .omit,
        sessionBoundAt: NullablePatch<String> = .omit,
        initialPromptDispatched: Bool? = nil,
        agentActivity: AgentActivityState? = nil,
        agentActivityDetail: NullablePatch<String> = .omit,
        progress: NullablePatch<Double> = .omit,
        progressNote: NullablePatch<String> = .omit,
        activeRunId: NullablePatch<String> = .omit,
        order: Double? = nil,
        completedAt: NullablePatch<String> = .omit
    ) {
        self.title = title
        self.description = description
        self.status = status
        self.priority = priority
        self.workingDir = workingDir
        self.agentTarget = agentTarget
        self.agentOptions = agentOptions
        self.resumeSessionId = resumeSessionId
        self.sessionProfileId = sessionProfileId
        self.sessionBoundAt = sessionBoundAt
        self.initialPromptDispatched = initialPromptDispatched
        self.agentActivity = agentActivity
        self.agentActivityDetail = agentActivityDetail
        self.progress = progress
        self.progressNote = progressNote
        self.activeRunId = activeRunId
        self.order = order
        self.completedAt = completedAt
    }

    private enum CodingKeys: String, CodingKey {
        case title
        case description
        case status
        case priority
        case workingDir
        case agentTarget
        case agentOptions
        case resumeSessionId
        case sessionProfileId
        case sessionBoundAt
        case initialPromptDispatched
        case agentActivity
        case agentActivityDetail
        case progress
        case progressNote
        case activeRunId
        case order
        case completedAt
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(title, forKey: .title)
        try c.encodeIfPresent(description, forKey: .description)
        try c.encodeIfPresent(status, forKey: .status)
        try c.encodeIfPresent(priority, forKey: .priority)
        try c.encodeNullablePatch(workingDir, forKey: .workingDir)
        try c.encodeIfPresent(agentTarget, forKey: .agentTarget)
        try c.encodeNullablePatch(agentOptions, forKey: .agentOptions)
        try c.encodeNullablePatch(resumeSessionId, forKey: .resumeSessionId)
        try c.encodeNullablePatch(sessionProfileId, forKey: .sessionProfileId)
        try c.encodeNullablePatch(sessionBoundAt, forKey: .sessionBoundAt)
        try c.encodeIfPresent(initialPromptDispatched, forKey: .initialPromptDispatched)
        try c.encodeIfPresent(agentActivity, forKey: .agentActivity)
        try c.encodeNullablePatch(agentActivityDetail, forKey: .agentActivityDetail)
        try c.encodeNullablePatch(progress, forKey: .progress)
        try c.encodeNullablePatch(progressNote, forKey: .progressNote)
        try c.encodeNullablePatch(activeRunId, forKey: .activeRunId)
        try c.encodeIfPresent(order, forKey: .order)
        try c.encodeNullablePatch(completedAt, forKey: .completedAt)
    }
}

public struct ReorderTasksInput: Codable, Sendable, Equatable {
    public var taskIds: [String]

    public init(taskIds: [String]) {
        self.taskIds = taskIds
    }
}

public struct DispatchTaskInput: Encodable, Sendable, Equatable {
    public var agentTarget: AgentTarget?
    public var agentOptions: NullablePatch<AgentLaunchOptions>
    public var resumeSessionId: NullablePatch<String>
    public var workingDir: NullablePatch<String>
    public var promptOverride: String?
    public var followUpPrompt: String?
    public var executionMode: ExecutionMode?
    public var freshSession: Bool?

    public init(
        agentTarget: AgentTarget? = nil,
        agentOptions: NullablePatch<AgentLaunchOptions> = .omit,
        resumeSessionId: NullablePatch<String> = .omit,
        workingDir: NullablePatch<String> = .omit,
        promptOverride: String? = nil,
        followUpPrompt: String? = nil,
        executionMode: ExecutionMode? = nil,
        freshSession: Bool? = nil
    ) {
        self.agentTarget = agentTarget
        self.agentOptions = agentOptions
        self.resumeSessionId = resumeSessionId
        self.workingDir = workingDir
        self.promptOverride = promptOverride
        self.followUpPrompt = followUpPrompt
        self.executionMode = executionMode
        self.freshSession = freshSession
    }

    private enum CodingKeys: String, CodingKey {
        case agentTarget
        case agentOptions
        case resumeSessionId
        case workingDir
        case promptOverride
        case followUpPrompt
        case executionMode
        case freshSession
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(agentTarget, forKey: .agentTarget)
        try c.encodeNullablePatch(agentOptions, forKey: .agentOptions)
        try c.encodeNullablePatch(resumeSessionId, forKey: .resumeSessionId)
        try c.encodeNullablePatch(workingDir, forKey: .workingDir)
        try c.encodeIfPresent(promptOverride, forKey: .promptOverride)
        try c.encodeIfPresent(followUpPrompt, forKey: .followUpPrompt)
        try c.encodeIfPresent(executionMode, forKey: .executionMode)
        try c.encodeIfPresent(freshSession, forKey: .freshSession)
    }
}

public struct SteerTaskInput: Codable, Sendable, Equatable {
    public var message: String

    public init(message: String) {
        self.message = message
    }
}

public struct UpdateAppearanceSettingsInput: Encodable, Sendable, Equatable {
    public var cordOpacity: Double?
    public var panelOpacity: Double?
    public var hoverOpacityBoost: Bool?
    public var hoverOpacityTarget: Double?
    public var dockEdge: DockEdge?
    public var cordX: NullablePatch<Double>
    public var cordY: Double?
    public var soundEnabled: Bool?
    public var knotLayout: KnotLayout?
    public var theme: KnottyTheme?
    public var globalShortcut: String?
    public var defaultWorkingDir: String?
    public var executionMode: ExecutionMode?
    public var panelWidthMode: PanelWidthMode?
    public var language: AppLanguage?

    public init(
        cordOpacity: Double? = nil,
        panelOpacity: Double? = nil,
        hoverOpacityBoost: Bool? = nil,
        hoverOpacityTarget: Double? = nil,
        dockEdge: DockEdge? = nil,
        cordX: NullablePatch<Double> = .omit,
        cordY: Double? = nil,
        soundEnabled: Bool? = nil,
        knotLayout: KnotLayout? = nil,
        theme: KnottyTheme? = nil,
        globalShortcut: String? = nil,
        defaultWorkingDir: String? = nil,
        executionMode: ExecutionMode? = nil,
        panelWidthMode: PanelWidthMode? = nil,
        language: AppLanguage? = nil
    ) {
        self.cordOpacity = cordOpacity
        self.panelOpacity = panelOpacity
        self.hoverOpacityBoost = hoverOpacityBoost
        self.hoverOpacityTarget = hoverOpacityTarget
        self.dockEdge = dockEdge
        self.cordX = cordX
        self.cordY = cordY
        self.soundEnabled = soundEnabled
        self.knotLayout = knotLayout
        self.theme = theme
        self.globalShortcut = globalShortcut
        self.defaultWorkingDir = defaultWorkingDir
        self.executionMode = executionMode
        self.panelWidthMode = panelWidthMode
        self.language = language
    }

    public mutating func merge(with other: UpdateAppearanceSettingsInput) {
        if let v = other.cordOpacity { cordOpacity = v }
        if let v = other.panelOpacity { panelOpacity = v }
        if let v = other.hoverOpacityBoost { hoverOpacityBoost = v }
        if let v = other.hoverOpacityTarget { hoverOpacityTarget = v }
        if let v = other.dockEdge { dockEdge = v }
        if other.cordX != .omit { cordX = other.cordX }
        if let v = other.cordY { cordY = v }
        if let v = other.soundEnabled { soundEnabled = v }
        if let v = other.knotLayout { knotLayout = v }
        if let v = other.theme { theme = v }
        if let v = other.globalShortcut { globalShortcut = v }
        if let v = other.defaultWorkingDir { defaultWorkingDir = v }
        if let v = other.executionMode { executionMode = v }
        if let v = other.panelWidthMode { panelWidthMode = v }
        if let v = other.language { language = v }
    }

    public func applied(to base: AppearanceSettings) -> AppearanceSettings {
        var next = base
        if let v = cordOpacity { next.cordOpacity = v }
        if let v = panelOpacity { next.panelOpacity = v }
        if let v = hoverOpacityBoost { next.hoverOpacityBoost = v }
        if let v = hoverOpacityTarget { next.hoverOpacityTarget = v }
        if let v = dockEdge { next.dockEdge = v }
        switch cordX {
        case .omit: break
        case .null: next.cordX = nil
        case .value(let v): next.cordX = v
        }
        if let v = cordY { next.cordY = v }
        if let v = soundEnabled { next.soundEnabled = v }
        if let v = knotLayout { next.knotLayout = v }
        if let v = theme { next.theme = v }
        if let v = globalShortcut { next.globalShortcut = v }
        if let v = defaultWorkingDir { next.defaultWorkingDir = v }
        if let v = executionMode { next.executionMode = v }
        if let v = panelWidthMode { next.panelWidthMode = v }
        if let v = language { next.language = v }
        return next
    }

    public var isEmpty: Bool {
        cordOpacity == nil
            && panelOpacity == nil
            && hoverOpacityBoost == nil
            && hoverOpacityTarget == nil
            && dockEdge == nil
            && cordX == .omit
            && cordY == nil
            && soundEnabled == nil
            && knotLayout == nil
            && theme == nil
            && globalShortcut == nil
            && defaultWorkingDir == nil
            && executionMode == nil
            && panelWidthMode == nil
            && language == nil
    }

    private enum CodingKeys: String, CodingKey {
        case cordOpacity
        case panelOpacity
        case hoverOpacityBoost
        case hoverOpacityTarget
        case dockEdge
        case cordX
        case cordY
        case soundEnabled
        case knotLayout
        case theme
        case globalShortcut
        case defaultWorkingDir
        case executionMode
        case panelWidthMode
        case language
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(cordOpacity, forKey: .cordOpacity)
        try c.encodeIfPresent(panelOpacity, forKey: .panelOpacity)
        try c.encodeIfPresent(hoverOpacityBoost, forKey: .hoverOpacityBoost)
        try c.encodeIfPresent(hoverOpacityTarget, forKey: .hoverOpacityTarget)
        try c.encodeIfPresent(dockEdge, forKey: .dockEdge)
        try c.encodeNullablePatch(cordX, forKey: .cordX)
        try c.encodeIfPresent(cordY, forKey: .cordY)
        try c.encodeIfPresent(soundEnabled, forKey: .soundEnabled)
        try c.encodeIfPresent(knotLayout, forKey: .knotLayout)
        try c.encodeIfPresent(theme, forKey: .theme)
        try c.encodeIfPresent(globalShortcut, forKey: .globalShortcut)
        try c.encodeIfPresent(defaultWorkingDir, forKey: .defaultWorkingDir)
        try c.encodeIfPresent(executionMode, forKey: .executionMode)
        try c.encodeIfPresent(panelWidthMode, forKey: .panelWidthMode)
        try c.encodeIfPresent(language, forKey: .language)
    }
}

public struct CreateWorkspacePresetInput: Codable, Sendable, Equatable {
    public var name: String
    public var path: String
    public var defaultAgentProfileId: String?
    public var color: String
    public var lastUsedAt: String?

    public init(
        name: String,
        path: String,
        defaultAgentProfileId: String? = nil,
        color: String = KnottyConstants.defaultWorkspaceColor,
        lastUsedAt: String? = nil
    ) {
        self.name = name
        self.path = path
        self.defaultAgentProfileId = defaultAgentProfileId
        self.color = color
        self.lastUsedAt = lastUsedAt
    }
}

public struct UpdateWorkspacePresetInput: Encodable, Sendable, Equatable {
    public var name: String?
    public var path: String?
    public var defaultAgentProfileId: NullablePatch<String>
    public var color: String?
    public var lastUsedAt: NullablePatch<String>

    public init(
        name: String? = nil,
        path: String? = nil,
        defaultAgentProfileId: NullablePatch<String> = .omit,
        color: String? = nil,
        lastUsedAt: NullablePatch<String> = .omit
    ) {
        self.name = name
        self.path = path
        self.defaultAgentProfileId = defaultAgentProfileId
        self.color = color
        self.lastUsedAt = lastUsedAt
    }

    private enum CodingKeys: String, CodingKey {
        case name
        case path
        case defaultAgentProfileId
        case color
        case lastUsedAt
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(name, forKey: .name)
        try c.encodeIfPresent(path, forKey: .path)
        try c.encodeNullablePatch(defaultAgentProfileId, forKey: .defaultAgentProfileId)
        try c.encodeIfPresent(color, forKey: .color)
        try c.encodeNullablePatch(lastUsedAt, forKey: .lastUsedAt)
    }
}

public struct CreateAgentProfileInput: Codable, Sendable, Equatable {
    public var id: String?
    public var name: String
    public var command: String
    public var argsTemplate: [String]
    public var interactiveArgsTemplate: [String]?
    public var description: String
    public var supportsStdin: Bool

    public init(
        id: String? = nil,
        name: String,
        command: String,
        argsTemplate: [String] = ["{{prompt}}"],
        interactiveArgsTemplate: [String]? = nil,
        description: String = "",
        supportsStdin: Bool = true
    ) {
        self.id = id
        self.name = name
        self.command = command
        self.argsTemplate = argsTemplate
        self.interactiveArgsTemplate = interactiveArgsTemplate
        self.description = description
        self.supportsStdin = supportsStdin
    }
}

public struct UpdateAgentProfileInput: Codable, Sendable, Equatable {
    public var name: String?
    public var command: String?
    public var argsTemplate: [String]?
    public var interactiveArgsTemplate: [String]?
    public var description: String?
    public var supportsStdin: Bool?

    public init(
        name: String? = nil,
        command: String? = nil,
        argsTemplate: [String]? = nil,
        interactiveArgsTemplate: [String]? = nil,
        description: String? = nil,
        supportsStdin: Bool? = nil
    ) {
        self.name = name
        self.command = command
        self.argsTemplate = argsTemplate
        self.interactiveArgsTemplate = interactiveArgsTemplate
        self.description = description
        self.supportsStdin = supportsStdin
    }
}

public struct CreateControlCommandInput: Codable, Sendable, Equatable {
    public var type: ControlCommandType
    public var taskId: String?
    public var payload: [String: JSONValue]

    public init(
        type: ControlCommandType,
        taskId: String? = nil,
        payload: [String: JSONValue] = [:]
    ) {
        self.type = type
        self.taskId = taskId
        self.payload = payload
    }
}

// MARK: - WebSocket Protocol Events & Messages

public enum WebSocketServerEvent: Codable, Sendable, Equatable {
    case stateSnapshot(AppStateSnapshot, timestamp: String)
    case taskCreated(KnottyTask, timestamp: String)
    case taskUpdated(KnottyTask, timestamp: String)
    case taskDeleted(id: String, timestamp: String)
    case tasksReordered(taskIds: [String], timestamp: String)
    case workspaceCreated(WorkspacePreset, timestamp: String)
    case workspaceUpdated(WorkspacePreset, timestamp: String)
    case workspaceDeleted(id: String, timestamp: String)
    case settingsUpdated(AppearanceSettings, timestamp: String)
    case agentProfilesUpdated([AgentProfile], timestamp: String)
    case runStarted(AgentRun, timestamp: String)
    case runUpdated(AgentRun, timestamp: String)
    case runLog(AgentLogEntry, timestamp: String)
    case agentConnected(ConnectedAgent, timestamp: String)
    case agentUpdated(ConnectedAgent, timestamp: String)
    case agentDisconnected(id: String, timestamp: String)
    case commandCreated(ControlCommand, timestamp: String)
    case commandUpdated(ControlCommand, timestamp: String)
    case heartbeat(serverTime: String, timestamp: String)
    case error(message: String, code: String?, timestamp: String)
    case unknown(type: String, timestamp: String)

    private struct IdPayload: Codable {
        let id: String
    }

    private struct ReorderedPayload: Codable {
        let taskIds: [String]
    }

    private struct HeartbeatPayload: Codable {
        let serverTime: String
    }

    private struct ErrorPayload: Codable {
        let message: String
        let code: String?
    }

    private enum CodingKeys: String, CodingKey {
        case type
        case payload
        case timestamp
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let type = try c.decode(String.self, forKey: .type)
        let timestamp = try c.decodeIfPresent(String.self, forKey: .timestamp) ?? ""

        switch type {
        case "state.snapshot":
            self = .stateSnapshot(try c.decode(AppStateSnapshot.self, forKey: .payload), timestamp: timestamp)
        case "task.created":
            self = .taskCreated(try c.decode(KnottyTask.self, forKey: .payload), timestamp: timestamp)
        case "task.updated":
            self = .taskUpdated(try c.decode(KnottyTask.self, forKey: .payload), timestamp: timestamp)
        case "task.deleted":
            let payload = try c.decode(IdPayload.self, forKey: .payload)
            self = .taskDeleted(id: payload.id, timestamp: timestamp)
        case "tasks.reordered":
            let payload = try c.decode(ReorderedPayload.self, forKey: .payload)
            self = .tasksReordered(taskIds: payload.taskIds, timestamp: timestamp)
        case "workspace.created":
            self = .workspaceCreated(try c.decode(WorkspacePreset.self, forKey: .payload), timestamp: timestamp)
        case "workspace.updated":
            self = .workspaceUpdated(try c.decode(WorkspacePreset.self, forKey: .payload), timestamp: timestamp)
        case "workspace.deleted":
            let payload = try c.decode(IdPayload.self, forKey: .payload)
            self = .workspaceDeleted(id: payload.id, timestamp: timestamp)
        case "settings.updated":
            self = .settingsUpdated(try c.decode(AppearanceSettings.self, forKey: .payload), timestamp: timestamp)
        case "agent_profiles.updated":
            self = .agentProfilesUpdated(try c.decode([AgentProfile].self, forKey: .payload), timestamp: timestamp)
        case "run.started":
            self = .runStarted(try c.decode(AgentRun.self, forKey: .payload), timestamp: timestamp)
        case "run.updated":
            self = .runUpdated(try c.decode(AgentRun.self, forKey: .payload), timestamp: timestamp)
        case "run.log":
            self = .runLog(try c.decode(AgentLogEntry.self, forKey: .payload), timestamp: timestamp)
        case "agent.connected":
            self = .agentConnected(try c.decode(ConnectedAgent.self, forKey: .payload), timestamp: timestamp)
        case "agent.updated":
            self = .agentUpdated(try c.decode(ConnectedAgent.self, forKey: .payload), timestamp: timestamp)
        case "agent.disconnected":
            let payload = try c.decode(IdPayload.self, forKey: .payload)
            self = .agentDisconnected(id: payload.id, timestamp: timestamp)
        case "command.created":
            self = .commandCreated(try c.decode(ControlCommand.self, forKey: .payload), timestamp: timestamp)
        case "command.updated":
            self = .commandUpdated(try c.decode(ControlCommand.self, forKey: .payload), timestamp: timestamp)
        case "heartbeat":
            let payload = try c.decode(HeartbeatPayload.self, forKey: .payload)
            self = .heartbeat(serverTime: payload.serverTime, timestamp: timestamp)
        case "error":
            let payload = try c.decode(ErrorPayload.self, forKey: .payload)
            self = .error(message: payload.message, code: payload.code, timestamp: timestamp)
        default:
            self = .unknown(type: type, timestamp: timestamp)
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .stateSnapshot(let payload, let ts):
            try c.encode("state.snapshot", forKey: .type)
            try c.encode(payload, forKey: .payload)
            try c.encode(ts, forKey: .timestamp)
        case .taskCreated(let payload, let ts):
            try c.encode("task.created", forKey: .type)
            try c.encode(payload, forKey: .payload)
            try c.encode(ts, forKey: .timestamp)
        case .taskUpdated(let payload, let ts):
            try c.encode("task.updated", forKey: .type)
            try c.encode(payload, forKey: .payload)
            try c.encode(ts, forKey: .timestamp)
        case .taskDeleted(let id, let ts):
            try c.encode("task.deleted", forKey: .type)
            try c.encode(IdPayload(id: id), forKey: .payload)
            try c.encode(ts, forKey: .timestamp)
        case .tasksReordered(let taskIds, let ts):
            try c.encode("tasks.reordered", forKey: .type)
            try c.encode(ReorderedPayload(taskIds: taskIds), forKey: .payload)
            try c.encode(ts, forKey: .timestamp)
        case .workspaceCreated(let payload, let ts):
            try c.encode("workspace.created", forKey: .type)
            try c.encode(payload, forKey: .payload)
            try c.encode(ts, forKey: .timestamp)
        case .workspaceUpdated(let payload, let ts):
            try c.encode("workspace.updated", forKey: .type)
            try c.encode(payload, forKey: .payload)
            try c.encode(ts, forKey: .timestamp)
        case .workspaceDeleted(let id, let ts):
            try c.encode("workspace.deleted", forKey: .type)
            try c.encode(IdPayload(id: id), forKey: .payload)
            try c.encode(ts, forKey: .timestamp)
        case .settingsUpdated(let payload, let ts):
            try c.encode("settings.updated", forKey: .type)
            try c.encode(payload, forKey: .payload)
            try c.encode(ts, forKey: .timestamp)
        case .agentProfilesUpdated(let payload, let ts):
            try c.encode("agent_profiles.updated", forKey: .type)
            try c.encode(payload, forKey: .payload)
            try c.encode(ts, forKey: .timestamp)
        case .runStarted(let payload, let ts):
            try c.encode("run.started", forKey: .type)
            try c.encode(payload, forKey: .payload)
            try c.encode(ts, forKey: .timestamp)
        case .runUpdated(let payload, let ts):
            try c.encode("run.updated", forKey: .type)
            try c.encode(payload, forKey: .payload)
            try c.encode(ts, forKey: .timestamp)
        case .runLog(let payload, let ts):
            try c.encode("run.log", forKey: .type)
            try c.encode(payload, forKey: .payload)
            try c.encode(ts, forKey: .timestamp)
        case .agentConnected(let payload, let ts):
            try c.encode("agent.connected", forKey: .type)
            try c.encode(payload, forKey: .payload)
            try c.encode(ts, forKey: .timestamp)
        case .agentUpdated(let payload, let ts):
            try c.encode("agent.updated", forKey: .type)
            try c.encode(payload, forKey: .payload)
            try c.encode(ts, forKey: .timestamp)
        case .agentDisconnected(let id, let ts):
            try c.encode("agent.disconnected", forKey: .type)
            try c.encode(IdPayload(id: id), forKey: .payload)
            try c.encode(ts, forKey: .timestamp)
        case .commandCreated(let payload, let ts):
            try c.encode("command.created", forKey: .type)
            try c.encode(payload, forKey: .payload)
            try c.encode(ts, forKey: .timestamp)
        case .commandUpdated(let payload, let ts):
            try c.encode("command.updated", forKey: .type)
            try c.encode(payload, forKey: .payload)
            try c.encode(ts, forKey: .timestamp)
        case .heartbeat(let serverTime, let ts):
            try c.encode("heartbeat", forKey: .type)
            try c.encode(HeartbeatPayload(serverTime: serverTime), forKey: .payload)
            try c.encode(ts, forKey: .timestamp)
        case .error(let message, let code, let ts):
            try c.encode("error", forKey: .type)
            try c.encode(ErrorPayload(message: message, code: code), forKey: .payload)
            try c.encode(ts, forKey: .timestamp)
        case .unknown(let type, let ts):
            try c.encode(type, forKey: .type)
            try c.encode(ts, forKey: .timestamp)
        }
    }
}

public enum WebSocketClientMessage: Encodable, Sendable, Equatable {
    case ping
    case requestSnapshot
    case subscribeLogs(runId: String? = nil)

    private enum CodingKeys: String, CodingKey {
        case type
        case runId
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .ping:
            try c.encode("ping", forKey: .type)
        case .requestSnapshot:
            try c.encode("request_snapshot", forKey: .type)
        case .subscribeLogs(let runId):
            try c.encode("subscribe_logs", forKey: .type)
            try c.encodeIfPresent(runId, forKey: .runId)
        }
    }
}

// MARK: - Cord Logic, Sorting, Opacity & Target Resolution Helpers

public enum TaskFilterMode: String, Sendable, Equatable, Hashable, CaseIterable {
    case all
    case pending
    case active
    case completed
}

public func clampOpacity(
    _ value: Double,
    min minVal: Double = KnottyConstants.cordOpacityMin,
    max maxVal: Double = KnottyConstants.cordOpacityMax
) -> Double {
    guard value.isFinite else { return minVal }
    let clamped = Swift.max(minVal, Swift.min(maxVal, value))
    return (clamped * 100).rounded() / 100
}

public func stepOpacity(
    _ current: Double,
    deltaSteps: Double,
    stepSize: Double = 0.05,
    min minVal: Double = KnottyConstants.cordOpacityMin,
    max maxVal: Double = KnottyConstants.cordOpacityMax
) -> Double {
    clampOpacity(current + deltaSteps * stepSize, min: minVal, max: maxVal)
}

public func computeEffectiveCordOpacity(
    settings: AppearanceSettings,
    isHovering: Bool,
    isDragging: Bool = false
) -> Double {
    let base = clampOpacity(
        settings.cordOpacity,
        min: KnottyConstants.cordOpacityMin,
        max: KnottyConstants.cordOpacityMax
    )
    if isDragging || (isHovering && settings.hoverOpacityBoost) {
        return clampOpacity(
            Swift.max(base, settings.hoverOpacityTarget),
            min: KnottyConstants.cordOpacityMin,
            max: KnottyConstants.cordOpacityMax
        )
    }
    return base
}

public func computeEffectivePanelOpacity(settings: AppearanceSettings) -> Double {
    clampOpacity(
        settings.panelOpacity,
        min: KnottyConstants.panelOpacityMin,
        max: KnottyConstants.panelOpacityMax
    )
}

public func extractMcpClientType(_ agentId: String) -> String? {
    guard agentId.hasPrefix(KnottyConstants.mcpClientTargetPrefix) else { return nil }
    let suffix = agentId
        .dropFirst(KnottyConstants.mcpClientTargetPrefix.count)
        .trimmingCharacters(in: .whitespacesAndNewlines)
        .lowercased()
    return suffix.isEmpty ? nil : suffix
}

public func isAntigravityAgent(_ agent: ConnectedAgent) -> Bool {
    agent.clientType.localizedCaseInsensitiveContains("antigravity")
        || agent.name.localizedCaseInsensitiveContains("antigravity")
}

public func isAntigravityDesktopMcpTarget(_ target: AgentTarget) -> Bool {
    if case .mcp(let agentId) = target {
        return agentId == KnottyConstants.antigravityDesktopMcpTargetId
    }
    return false
}

public func isAntigravityMcpTask(_ task: KnottyTask, connectedAgents: [ConnectedAgent]) -> Bool {
    guard case .mcp(let agentId) = task.agentTarget else { return false }
    if isAntigravityDesktopMcpTarget(task.agentTarget) {
        return true
    }
    if let bound = connectedAgents.first(where: { $0.id == agentId }), isAntigravityAgent(bound) {
        return true
    }
    if agentId.localizedCaseInsensitiveContains("antigravity") {
        return true
    }
    return agentId.range(of: #"\bagy\b"#, options: [.regularExpression, .caseInsensitive]) != nil
}

/// Resolves an `AgentTarget` into its corresponding key in `AgentCapabilitiesResponse.capabilities`.
public func resolveCapabilityTargetKey(
    for target: AgentTarget,
    connectedAgents: [ConnectedAgent] = []
) -> String? {
    switch target {
    case .none:
        return nil
    case .cli(let profileId):
        return profileId
    case .mcp(let agentId):
        if agentId == KnottyConstants.antigravityDesktopMcpTargetId {
            return KnottyConstants.antigravityDesktopMcpTargetId
        }
        if let bound = connectedAgents.first(where: { $0.id == agentId }), isAntigravityAgent(bound) {
            return KnottyConstants.antigravityDesktopMcpTargetId
        }
        if agentId.localizedCaseInsensitiveContains("antigravity")
            || agentId.range(of: #"\bagy\b"#, options: [.regularExpression, .caseInsensitive]) != nil
        {
            return KnottyConstants.antigravityDesktopMcpTargetId
        }
        return agentId
    }
}

/// Stable dictionary key for remembering per-target options in UI state.
public func agentTargetPersistenceKey(_ target: AgentTarget) -> String? {
    switch target {
    case .none:
        return nil
    case .cli(let profileId):
        return "cli:\(profileId)"
    case .mcp(let agentId):
        return "mcp:\(agentId)"
    }
}

private let legacyAgyEffortSuffixes: [(suffix: String, label: String)] = [
    ("-xhigh", "XHigh"),
    ("-medium", "Medium"),
    ("-high", "High"),
    ("-low", "Low"),
    ("-max", "Max"),
]

/// Strips a legacy effort suffix (e.g. `"gemini-2.5-pro-xhigh"` -> `("gemini-2.5-pro", "xhigh", "XHigh")`)
/// when present.
public func splitLegacyEffortSuffix(_ modelValue: String) -> (base: String, effort: String, effortLabel: String)? {
    let lower = modelValue.lowercased()
    for entry in legacyAgyEffortSuffixes {
        if lower.hasSuffix(entry.suffix) && modelValue.count > entry.suffix.count {
            let base = String(modelValue.dropLast(entry.suffix.count))
            let effort = String(entry.suffix.dropFirst())
            return (base: base, effort: effort, effortLabel: entry.label)
        }
    }
    return nil
}

/// Finds the matching `AgentModelOption` in `spec` for the chosen (or default) model value,
/// gracefully matching legacy suffixed IDs (e.g. `"gemini-2.5-pro-high"` -> `"gemini-2.5-pro"`).
public func resolveModelOption(
    for modelValue: String?,
    in spec: AgentCapabilitySpec
) -> AgentModelOption? {
    let effectiveModel = modelValue ?? spec.defaultModel
    guard let effectiveModel, !effectiveModel.isEmpty else { return nil }
    if let direct = spec.models.first(where: { $0.value == effectiveModel }) {
        return direct
    }
    if let split = splitLegacyEffortSuffix(effectiveModel) {
        return spec.models.first(where: { $0.value == split.base })
    }
    return nil
}

/// Returns `true` when the active (or default) model explicitly declares `supportedEfforts == []`
/// (fixed-effort model like `Gemini 2.5 Flash Lite` whose reasoning effort is not adjustable).
public func isFixedEffortModel(
    _ modelValue: String?,
    in spec: AgentCapabilitySpec
) -> Bool {
    guard let modelObj = resolveModelOption(for: modelValue, in: spec),
          let supported = modelObj.supportedEfforts
    else {
        return false
    }
    return supported.isEmpty
}

/// Computes selectable effort choices for the chosen (or default) model:
/// - `supportedEfforts == nil` -> all `spec.efforts`
/// - `supportedEfforts == []` -> `[]` (fixed-effort model)
/// - non-empty `supportedEfforts` -> `spec.efforts` filtered to those values
public func availableEfforts(
    for modelValue: String?,
    in spec: AgentCapabilitySpec
) -> [AgentOptionChoice] {
    guard let modelObj = resolveModelOption(for: modelValue, in: spec),
          let supported = modelObj.supportedEfforts
    else {
        return spec.efforts
    }
    if supported.isEmpty {
        return []
    }
    return spec.efforts.filter { supported.contains($0.value) }
}

/// Clears `effort` to `nil` when the active model has fixed effort (`supportedEfforts == []`)
/// or does not support the given `effort`.
public func sanitizedEffort(
    _ effort: String?,
    for modelValue: String?,
    in spec: AgentCapabilitySpec
) -> String? {
    guard let effort else { return nil }
    guard let modelObj = resolveModelOption(for: modelValue, in: spec),
          let supported = modelObj.supportedEfforts
    else {
        return effort
    }
    return supported.contains(effort) ? effort : nil
}

/// Formats a task's model badge cleanly (e.g. `"gemini-2.5-pro"` -> `"Gemini 2.5 Pro"`).
/// For legacy persisted suffixed IDs (e.g. `"gemini-2.5-pro-xhigh"`), omits redundant `"(XHigh)"`
/// whenever an explicit effort badge is already rendered beside it.
public func formatTaskModelLabel(
    _ rawModel: String,
    in spec: AgentCapabilitySpec?,
    hasExplicitEffort: Bool
) -> String {
    if let direct = spec?.models.first(where: { $0.value == rawModel }) {
        return direct.label
    }
    if let split = splitLegacyEffortSuffix(rawModel),
       let family = spec?.models.first(where: { $0.value == split.base })
    {
        return hasExplicitEffort ? family.label : "\(family.label) (\(split.effortLabel))"
    }
    return rawModel
}

/// Parses a workspace preset's `defaultAgentProfileId` into a typed `AgentTarget`:
/// - `nil` / `""` -> `.none`
/// - `"mcp-client:..."` (e.g. `"mcp-client:antigravity"`) -> `.mcp(agentId: value)`
/// - `"mcp:<id>"` -> `.mcp(agentId: id)`
/// - plain `"<profileId>"` -> `.cli(profileId: value)`
public func parseWorkspaceDefaultAgent(_ value: String?) -> AgentTarget {
    guard let raw = value else { return .none }
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return .none }

    if trimmed.hasPrefix(KnottyConstants.mcpClientTargetPrefix) {
        let client = trimmed
            .dropFirst(KnottyConstants.mcpClientTargetPrefix.count)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !client.isEmpty else { return .none }
        return .mcp(agentId: "\(KnottyConstants.mcpClientTargetPrefix)\(client)")
    }

    if trimmed.hasPrefix(KnottyConstants.mcpAgentTargetPrefix) {
        let agentId = trimmed
            .dropFirst(KnottyConstants.mcpAgentTargetPrefix.count)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !agentId.isEmpty else { return .none }
        return .mcp(agentId: agentId)
    }

    return .cli(profileId: trimmed)
}

public func formatWorkspaceDefaultAgentLabel(
    _ value: String?,
    profiles: [AgentProfile],
    connectedAgents: [ConnectedAgent],
    language: AppLanguage = .en
) -> String? {
    let target = parseWorkspaceDefaultAgent(value)
    switch target {
    case .none:
        return nil
    case .cli(let profileId):
        return profiles.first(where: { $0.id == profileId })?.name ?? profileId
    case .mcp(let agentId):
        if agentId == KnottyConstants.antigravityDesktopMcpTargetId {
            return KnottyConstants.antigravityDesktopMcpLabel(for: language)
        }
        if let clientType = extractMcpClientType(agentId) {
            return "\(clientType) (MCP)"
        }
        return connectedAgents.first(where: { $0.id == agentId })?.name ?? agentId
    }
}

public func resolveDefaultAgentTarget(
    for task: KnottyTask,
    workspaces: [WorkspacePreset],
    profiles: [AgentProfile],
    connectedAgents: [ConnectedAgent]
) -> AgentTarget? {
    if task.agentTarget.isAssigned {
        return task.agentTarget
    }

    if let rawDir = task.workingDir {
        let normalizedDir = normalizeDirectoryPath(rawDir)
        if !normalizedDir.isEmpty,
           let matchedWorkspace = workspaces.first(where: {
               normalizeDirectoryPath($0.path) == normalizedDir && ($0.defaultAgentProfileId?.isEmpty == false)
           })
        {
            let parsed = parseWorkspaceDefaultAgent(matchedWorkspace.defaultAgentProfileId)
            if parsed.isAssigned {
                return parsed
            }
        }
    }

    if let preferredNonShell = profiles.first(where: { $0.isDetected && $0.id != "shell" }) {
        return .cli(profileId: preferredNonShell.id)
    }

    if let anyDetected = profiles.first(where: { $0.isDetected }) {
        return .cli(profileId: anyDetected.id)
    }

    if let onlineMcp = connectedAgents.first(where: { $0.status != .disconnected }) {
        return .mcp(agentId: onlineMcp.id)
    }

    if let firstProfile = profiles.first {
        return .cli(profileId: firstProfile.id)
    }

    return nil
}

public func resolveAgentTargetLabel(
    for target: AgentTarget,
    profiles: [AgentProfile],
    connectedAgents: [ConnectedAgent],
    language: AppLanguage = .en
) -> String? {
    switch target {
    case .none:
        return nil
    case .cli(let profileId):
        return profiles.first(where: { $0.id == profileId })?.name ?? profileId
    case .mcp(let agentId):
        if agentId == KnottyConstants.antigravityDesktopMcpTargetId {
            return KnottyConstants.antigravityDesktopMcpShortLabel(for: language)
        }
        if let clientType = extractMcpClientType(agentId) {
            return "\(clientType) (MCP)"
        }
        return connectedAgents.first(where: { $0.id == agentId })?.name ?? agentId
    }
}

public func getTaskVisualMeta(
    for task: KnottyTask,
    profiles: [AgentProfile] = [],
    connectedAgents: [ConnectedAgent] = [],
    language: AppLanguage = .en
) -> TaskVisualMeta {
    let state = getKnotVisualState(for: task)
    let isHighPriority = (task.priority == .high)
    let agentLabel = resolveAgentTargetLabel(
        for: task.agentTarget,
        profiles: profiles,
        connectedAgents: connectedAgents,
        language: language
    )

    switch state {
    case .tightKnot:
        return TaskVisualMeta(
            visualState: state,
            statusLabelEn: "Completed",
            statusLabelZh: "已打结",
            agentLabel: agentLabel,
            accentHex: "#3B4255",
            isHighPriority: isHighPriority
        )
    case .activeWeave:
        return TaskVisualMeta(
            visualState: state,
            statusLabelEn: agentLabel.map { "Running · \($0)" } ?? "Running",
            statusLabelZh: agentLabel.map { "执行中 · \($0)" } ?? "执行中",
            agentLabel: agentLabel,
            accentHex: "#4F6BF0",
            isHighPriority: isHighPriority
        )
    case .pausedLoop:
        return TaskVisualMeta(
            visualState: state,
            statusLabelEn: agentLabel.map { "Paused · \($0)" } ?? "Paused",
            statusLabelZh: "已暂停",
            agentLabel: agentLabel,
            accentHex: "#D98A2B",
            isHighPriority: isHighPriority
        )
    case .failedKnot:
        return TaskVisualMeta(
            visualState: state,
            statusLabelEn: "Failed",
            statusLabelZh: "执行失败",
            agentLabel: agentLabel,
            accentHex: "#D13B3B",
            isHighPriority: isHighPriority
        )
    case .accentTie:
        return TaskVisualMeta(
            visualState: state,
            statusLabelEn: "Priority",
            statusLabelZh: "红绳重点",
            agentLabel: agentLabel,
            accentHex: "#DF5A49",
            isHighPriority: isHighPriority
        )
    case .openLoop:
        return TaskVisualMeta(
            visualState: state,
            statusLabelEn: "Pending",
            statusLabelZh: "待办",
            agentLabel: agentLabel,
            accentHex: "#8B7960",
            isHighPriority: isHighPriority
        )
    }
}

public func sortTasksForCord(_ tasks: [KnottyTask], knotLayout: KnotLayout) -> [KnottyTask] {
    switch knotLayout {
    case .chronological:
        return tasks.sorted { a, b in
            if a.order != b.order { return a.order < b.order }
            return a.createdAt < b.createdAt
        }

    case .settledTop:
        func bucket(_ task: KnottyTask) -> Int {
            switch task.status {
            case .completed: return 0
            case .inProgress: return 1
            case .paused: return 2
            case .failed: return 3
            case .pending: return 4
            }
        }
        return tasks.sorted { a, b in
            let ba = bucket(a)
            let bb = bucket(b)
            if ba != bb { return ba < bb }
            if a.order != b.order { return a.order < b.order }
            return a.createdAt < b.createdAt
        }

    case .settledBottom:
        func bucket(_ task: KnottyTask) -> Int {
            switch task.status {
            case .inProgress: return 0
            case .paused: return 1
            case .failed: return 2
            case .pending: return task.priority == .high ? 3 : 4
            case .completed: return 5
            }
        }
        return tasks.sorted { a, b in
            let ba = bucket(a)
            let bb = bucket(b)
            if ba != bb { return ba < bb }
            if a.order != b.order { return a.order < b.order }
            return a.createdAt < b.createdAt
        }
    }
}

/// Computes the natural hanging cord height in points for collapsed mode so the cord
/// visibly lengthens downward as knots accumulate (33pt per tight completed knot, 48pt per open/active loop).
public func computedCollapsedCordHeight(for tasks: [KnottyTask]) -> CGFloat {
    guard !tasks.isEmpty else {
        return 184 + 58
    }
    var cursorY: CGFloat = 76
    var lastKnotY: CGFloat = 76
    for task in tasks {
        lastKnotY = cursorY
        let state = getKnotVisualState(for: task)
        cursorY += (state == .tightKnot) ? 33 : 48
    }
    let tasselStartY = max(lastKnotY + 42, 184)
    return tasselStartY + 58
}

public func filterTasks(_ tasks: [KnottyTask], mode: TaskFilterMode) -> [KnottyTask] {
    switch mode {
    case .all:
        return tasks
    case .pending:
        return tasks.filter { $0.status == .pending || $0.status == .failed }
    case .active:
        return tasks.filter { $0.status == .inProgress || $0.status == .paused }
    case .completed:
        return tasks.filter { $0.status == .completed }
    }
}

public func formatDirBasename(_ dirPath: String?) -> String {
    guard let raw = dirPath else { return "" }
    let trimmed = normalizeDirectoryPath(raw)
    if trimmed.isEmpty {
        return raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "" : "/"
    }
    let parts = trimmed.split(whereSeparator: { $0 == "/" || $0 == "\\" })
    return parts.last.map(String.init) ?? trimmed
}

/// Shortens verbose agent target names for calm single-line row metadata
/// while preserving custom agent display names unchanged.
public func compactAgentDisplayLabel(_ raw: String?) -> String? {
    guard let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
        return nil
    }
    switch trimmed.lowercased() {
    case "openai codex", "codex":
        return "Codex"
    case "claude code", "claude":
        return "Claude"
    case "antigravity (agy)", "antigravity cli", "antigravity session", "antigravity desktop",
         "antigravity", "antigravity 桌面端", "antigravity 桌面端 (mcp)", "antigravity (mcp)":
        return "Antigravity"
    case "gemini cli":
        return "Gemini"
    case "local shell":
        return "Shell"
    default:
        return trimmed
    }
}

/// Identifies generic runner-generated lifecycle boilerplate notes that add visual clutter
/// without carrying substantive progress, warning, or error information.
public func isBoilerplateProgressNote(_ rawNote: String?, status: TaskStatus) -> Bool {
    if status == .failed {
        return false
    }
    guard let note = rawNote?.trimmingCharacters(in: .whitespacesAndNewlines), !note.isEmpty else {
        return true
    }
    let lower = note.lowercased()
    let exactBoilerplate: Set<String> = [
        "tied cleanly",
        "agent running...",
        "demo agent dispatched...",
        "resumed...",
        "paused by user",
        "paused by mcp agent",
        "resumed by mcp agent",
        "pause requested",
        "resume requested",
        "cancelled",
        "cancelled by user",
        "cancelled by mcp agent",
        "running openai codex",
        "running claude code",
        "running antigravity (agy)",
        "running gemini cli",
        "running local shell",
        "已停止任务追踪（tmux 终端保持打开）",
    ]
    if exactBoilerplate.contains(lower) {
        return true
    }
    if note.hasPrefix("正在 tmux 中启动")
        || note.hasPrefix("正在 tmux 中续接")
        || note.hasPrefix("正在 tmux 持久终端启动")
        || note.hasPrefix("已在 tmux 持久终端")
    {
        return true
    }
    if note.hasPrefix("已向 ") && note.contains("对话发送任务") {
        return true
    }
    if note.hasPrefix("已续接 ") && note.contains("历史对话") {
        return true
    }
    if lower.hasPrefix("running ") && lower.contains(" in tmux") {
        return true
    }
    if lower.hasPrefix("starting ") && lower.contains(" in tmux") {
        return true
    }
    if lower.hasPrefix("resumed ") && lower.contains(" session") {
        return true
    }
    if lower.hasPrefix("dispatched to ") {
        return true
    }
    return false
}

/// Returns the trimmed progress note ONLY when it conveys substantive info
/// (errors, trust/login/timeout warnings, steering feedback, or custom agent progress).
public func substantiveProgressNote(_ rawNote: String?, status: TaskStatus) -> String? {
    guard let trimmed = rawNote?.trimmingCharacters(in: .whitespacesAndNewlines),
          !trimmed.isEmpty,
          !isBoilerplateProgressNote(trimmed, status: status)
    else {
        return nil
    }
    return trimmed
}

public struct InlineAgentOptionsSummary: Sendable, Equatable {
    public let workflow: String?
    public let details: [String]

    public var isEmpty: Bool {
        workflow == nil && details.isEmpty
    }

    public init(workflow: String?, details: [String]) {
        self.workflow = workflow
        self.details = details
    }
}

/// Formats per-task agent launch options into at most one workflow accent token
/// plus calm muted inline detail strings (model · effort · mode · flags).
public func formatInlineAgentOptionsSummary(
    _ opts: AgentLaunchOptions?,
    spec: AgentCapabilitySpec?,
    language: AppLanguage = .en
) -> InlineAgentOptionsSummary {
    guard let opts, !opts.isEmpty else {
        return InlineAgentOptionsSummary(workflow: nil, details: [])
    }
    let workflow: String? = {
        guard let raw = opts.workflow?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
            return nil
        }
        return raw
    }()
    var details: [String] = []
    if let model = opts.model, !model.isEmpty {
        details.append(formatTaskModelLabel(model, in: spec, hasExplicitEffort: opts.effort != nil))
    }
    if let effort = opts.effort, !effort.isEmpty {
        let label = spec?.efforts.first(where: { $0.value == effort })?.label ?? effort
        details.append(label)
    }
    if let mode = opts.permissionMode, !mode.isEmpty {
        let choice = spec?.modes.first(where: { $0.value == mode })
        details.append(choice?.badge ?? choice?.label ?? mode)
    }
    if let flags = opts.extraFlags {
        for flag in flags where !flag.isEmpty {
            switch flag {
            case "--search": details.append(language == .zhCN ? "联网" : "Web Search")
            case "--worktree": details.append("Worktree")
            case "--sandbox": details.append(language == .zhCN ? "沙箱" : "Sandbox")
            default: details.append(flag)
            }
        }
    }
    return InlineAgentOptionsSummary(workflow: workflow, details: details)
}

public func formatRelativeTime(_ iso: String, now: Date = Date(), language: AppLanguage = .en) -> String {
    guard let date = parseISO8601Date(iso) else { return "" }
    let diffSec = max(0, Int(now.timeIntervalSince(date)))
    switch language {
    case .en:
        if diffSec < 10 { return "just now" }
        if diffSec < 60 { return "\(diffSec)s ago" }
        let diffMin = diffSec / 60
        if diffMin < 60 { return "\(diffMin)m ago" }
        let diffHr = diffMin / 60
        if diffHr < 24 { return "\(diffHr)h ago" }
        let diffDays = diffHr / 24
        return "\(diffDays)d ago"
    case .zhCN:
        if diffSec < 10 { return "刚刚" }
        if diffSec < 60 { return "\(diffSec)s 前" }
        let diffMin = diffSec / 60
        if diffMin < 60 { return "\(diffMin)m 前" }
        let diffHr = diffMin / 60
        if diffHr < 24 { return "\(diffHr)h 前" }
        let diffDays = diffHr / 24
        return "\(diffDays)d 前"
    }
}

func normalizeDirectoryPath(_ path: String) -> String {
    var trimmed = path.trimmingCharacters(in: .whitespacesAndNewlines)
    while trimmed.count > 1 && trimmed.hasSuffix("/") {
        trimmed.removeLast()
    }
    return trimmed
}

public func formatISO8601Date(_ date: Date = Date()) -> String {
    Date.ISO8601FormatStyle(includingFractionalSeconds: true).format(date)
}

public func parseISO8601Date(_ value: String) -> Date? {
    if let d = try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(value) {
        return d
    }
    if let d = try? Date.ISO8601FormatStyle(includingFractionalSeconds: false).parse(value) {
        return d
    }
    return nil
}

/// Computes the clamped floating panel window frame in AppKit screen coordinates (bottom-left origin).
/// When expanded, guarantees the entire panel stays cleanly inside `visibleFrame`
/// (`minY >= visibleFrame.minY + 8` and `maxY <= visibleFrame.maxY - 4`).
public func computeFloatingPanelFrame(
    visibleFrame: CGRect,
    isExpanded: Bool,
    dockEdge: DockEdge,
    cordY: Double,
    targetWidth: CGFloat,
    preferredHeight: CGFloat,
    outerPaddingH: CGFloat
) -> CGRect {
    let topMargin: CGFloat = 4
    let bottomMargin: CGFloat = 8
    let maxUsableHeight = max(240, visibleFrame.height - (topMargin + bottomMargin))
    let targetHeight = min(maxUsableHeight, preferredHeight)

    let targetX: CGFloat = (dockEdge == .left)
        ? (visibleFrame.minX - outerPaddingH + 4)
        : (visibleFrame.maxX - targetWidth + outerPaddingH - 4)

    let targetY: CGFloat
    let minY = visibleFrame.minY + bottomMargin
    let maxY = visibleFrame.maxY - topMargin - targetHeight
    if isExpanded {
        let desiredTopOffset = max(topMargin, CGFloat(cordY))
        let rawY = visibleFrame.maxY - desiredTopOffset - targetHeight
        targetY = max(minY, min(maxY, rawY))
    } else {
        let maxTopOffset = max(topMargin, visibleFrame.height - 240)
        let clampedTopOffset = max(topMargin, min(maxTopOffset, CGFloat(cordY)))
        let rawY = visibleFrame.maxY - clampedTopOffset - targetHeight
        targetY = max(minY, min(maxY, rawY))
    }

    return CGRect(x: targetX, y: targetY, width: targetWidth, height: targetHeight)
}

/// Clamps and restores a movable, resizable standalone Task Hub (Overview) window frame across displays.
/// - If `savedFrame` intersects any currently connected display's `visibleFrame`, preserves its
///   user-chosen position and size while enforcing `minSize` and keeping the title/drag strip reachable.
/// - Otherwise places a sleek `defaultSize` frame neatly on `primaryVisibleFrame` with breathing
///   room away from the docked braided cord.
public func computeWorkspacePanelFrame(
    savedFrame: CGRect?,
    availableVisibleFrames: [CGRect],
    primaryVisibleFrame: CGRect,
    defaultSize: CGSize = CGSize(width: 460, height: 600),
    minSize: CGSize = CGSize(width: 380, height: 420),
    dockEdge: DockEdge = .right
) -> CGRect {
    let margin: CGFloat = 16

    func clamp(_ rect: CGRect, inside screen: CGRect) -> CGRect {
        let maxW = max(minSize.width, screen.width - margin * 2)
        let maxH = max(minSize.height, screen.height - margin * 2)
        let width = min(maxW, max(minSize.width, rect.width))
        let height = min(maxH, max(minSize.height, rect.height))
        let minX = screen.minX + margin
        let maxX = max(minX, screen.maxX - width - margin)
        let minY = screen.minY + margin
        let maxY = max(minY, screen.maxY - height - margin)
        let x = min(maxX, max(minX, rect.origin.x))
        let y = min(maxY, max(minY, rect.origin.y))
        return CGRect(x: x.rounded(), y: y.rounded(), width: width.rounded(), height: height.rounded())
    }

    if let saved = savedFrame, saved.width > 100, saved.height > 100 {
        let center = CGPoint(x: saved.midX, y: saved.midY)
        if let containing = availableVisibleFrames.first(where: { $0.contains(center) }) {
            return clamp(saved, inside: containing)
        }
        if let overlapping = availableVisibleFrames.first(where: { $0.intersects(saved) }) {
            return clamp(saved, inside: overlapping)
        }
    }

    let width = min(max(minSize.width, primaryVisibleFrame.width - margin * 2), defaultSize.width)
    let height = min(max(minSize.height, primaryVisibleFrame.height - margin * 2), defaultSize.height)
    let cordReserve: CGFloat = 104
    let defaultX: CGFloat = {
        if dockEdge == .right {
            let rightAligned = primaryVisibleFrame.maxX - width - cordReserve
            return max(primaryVisibleFrame.minX + margin, rightAligned)
        } else {
            let leftAligned = primaryVisibleFrame.minX + cordReserve
            return min(primaryVisibleFrame.maxX - width - margin, leftAligned)
        }
    }()
    let defaultY = primaryVisibleFrame.midY - height / 2.0 + 18
    return clamp(
        CGRect(x: defaultX, y: defaultY, width: width, height: height),
        inside: primaryVisibleFrame
    )
}

/// Computes a smart cascaded frame for a per-task independent `TaskDetailPanel` window
/// in AppKit screen coordinates (bottom-left origin).
/// - When no task windows are open on `screenVisibleFrame`, places the window cleanly in the
///   usable desktop area with room away from the docked braided cord.
/// - When other task windows are already open on `screenVisibleFrame`, offsets cleanly by
///   `+cascadeStep` right and `-cascadeStep` down from the most recently opened task window
///   (wrapping neatly within visible bounds and avoiding exact overlap with existing frames).
public func computeCascadedTaskWindowFrame(
    preferredSize: CGSize = CGSize(width: 680, height: 580),
    minSize: CGSize = CGSize(width: 520, height: 440),
    existingFrames: [CGRect],
    screenVisibleFrame: CGRect,
    dockEdge: DockEdge = .right,
    cascadeStep: CGFloat = 28
) -> CGRect {
    let margin: CGFloat = 16
    let step = max(12, cascadeStep)

    let availableW = max(240, screenVisibleFrame.width - margin * 2)
    let availableH = max(220, screenVisibleFrame.height - margin * 2)
    let clampedMinW = min(minSize.width, availableW)
    let clampedMinH = min(minSize.height, availableH)
    let width = min(availableW, max(clampedMinW, preferredSize.width)).rounded()
    let height = min(availableH, max(clampedMinH, preferredSize.height)).rounded()

    let minX = screenVisibleFrame.minX + margin
    let maxX = max(minX, screenVisibleFrame.maxX - width - margin)
    let minY = screenVisibleFrame.minY + margin
    let maxY = max(minY, screenVisibleFrame.maxY - height - margin)

    func clampOrigin(_ origin: CGPoint) -> CGPoint {
        CGPoint(
            x: min(maxX, max(minX, origin.x)).rounded(),
            y: min(maxY, max(minY, origin.y)).rounded()
        )
    }

    // Natural first-window anchor: upper-center area with breathing room away from the screen-edge cord
    let cordReserve: CGFloat = 112
    let usableMinX = (dockEdge == .left) ? min(maxX, screenVisibleFrame.minX + cordReserve) : minX
    let usableMaxX = (dockEdge == .right) ? max(minX, screenVisibleFrame.maxX - width - cordReserve) : maxX
    let baseX: CGFloat = {
        if usableMaxX >= usableMinX {
            let centered = (usableMinX + usableMaxX) * 0.5 - step * 1.5
            return min(usableMaxX, max(usableMinX, centered))
        }
        return screenVisibleFrame.midX - width * 0.5
    }()
    let baseTopY = screenVisibleFrame.maxY - max(margin + 24, (screenVisibleFrame.height - height) * 0.28)
    let baseOrigin = clampOrigin(CGPoint(x: baseX, y: baseTopY - height))

    let onScreenExisting = existingFrames.filter { $0.intersects(screenVisibleFrame) }
    guard let anchor = onScreenExisting.last else {
        return CGRect(origin: baseOrigin, size: CGSize(width: width, height: height))
    }

    func overlapsExisting(_ origin: CGPoint) -> Bool {
        onScreenExisting.contains { frame in
            abs(frame.origin.x - origin.x) < 10 && abs(frame.maxY - (origin.y + height)) < 10
        }
    }

    // Cascade +step right and -step down from the most recent window's top-left corner
    var candidateX = anchor.minX + step
    var candidateY = (anchor.maxY - step) - height

    // If cascading would overflow past right or bottom edge, wrap cleanly to an upper-left stagger slot
    if candidateX > maxX || candidateY < minY {
        let wrapSlot = CGFloat(onScreenExisting.count % 5)
        candidateX = usableMinX + wrapSlot * step
        candidateY = maxY - wrapSlot * step
    }

    var resolved = clampOrigin(CGPoint(x: candidateX, y: candidateY))

    // Guard against landing directly on top of another open task window after clamping/wrapping
    var attempts = 0
    while overlapsExisting(resolved) && attempts < 12 {
        attempts += 1
        var nextX = resolved.x + step
        var nextY = resolved.y - step
        if nextX > maxX {
            nextX = usableMinX + CGFloat(attempts % 4) * (step * 0.5)
        }
        if nextY < minY {
            nextY = maxY - CGFloat(attempts % 4) * (step * 0.5)
        }
        let nextClamped = clampOrigin(CGPoint(x: nextX, y: nextY))
        if nextClamped == resolved {
            break
        }
        resolved = nextClamped
    }

    return CGRect(origin: resolved, size: CGSize(width: width, height: height))
}

/// Computes a centered frame for the standalone New Task Composer window, preferring alignment
/// over the Workspace Panel when visible, or upper-center of the active screen otherwise.
public func computeCenteredModalFrame(
    size: CGSize,
    anchorFrame: CGRect?,
    screenVisibleFrame: CGRect
) -> CGRect {
    let margin: CGFloat = 16
    let maxW = max(320, screenVisibleFrame.width - margin * 2)
    let maxH = max(260, screenVisibleFrame.height - margin * 2)
    let width = min(maxW, size.width)
    let height = min(maxH, size.height)

    let rawX: CGFloat
    let rawY: CGFloat
    if let anchor = anchorFrame, anchor.width > 200, anchor.height > 200 {
        rawX = anchor.midX - width / 2.0
        rawY = anchor.midY - height / 2.0 + 24
    } else {
        rawX = screenVisibleFrame.midX - width / 2.0
        rawY = screenVisibleFrame.minY + (screenVisibleFrame.height - height) * 0.58
    }

    let minX = screenVisibleFrame.minX + margin
    let maxX = max(minX, screenVisibleFrame.maxX - width - margin)
    let minY = screenVisibleFrame.minY + margin
    let maxY = max(minY, screenVisibleFrame.maxY - height - margin)

    return CGRect(
        x: min(maxX, max(minX, rawX)).rounded(),
        y: min(maxY, max(minY, rawY)).rounded(),
        width: width.rounded(),
        height: height.rounded()
    )
}
