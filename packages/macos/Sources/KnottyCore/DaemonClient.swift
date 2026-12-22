import Foundation

// MARK: - Errors

public enum KnottyClientError: Error, LocalizedError, Sendable, Equatable {
    case invalidURL(String)
    case httpError(statusCode: Int, message: String, code: String?)
    case decodingError(String)
    case transportError(String)

    public var errorDescription: String? {
        switch self {
        case .invalidURL(let url):
            return "Invalid daemon URL: \(url)"
        case .httpError(let statusCode, let message, let code):
            if let code, !code.isEmpty {
                return "\(message) (HTTP \(statusCode), \(code))"
            }
            return "\(message) (HTTP \(statusCode))"
        case .decodingError(let detail):
            return "Failed to decode daemon response: \(detail)"
        case .transportError(let detail):
            return detail
        }
    }
}

private struct DaemonErrorBody: Decodable {
    let error: String?
    let message: String?
    let code: String?
}

private struct EmptyJSONBody: Encodable {}

// MARK: - REST Client

public final class DaemonClient: Sendable {
    public let baseURL: URL
    public let wsURL: URL
    private let session: URLSession

    private static let pathSegmentAllowed: CharacterSet = {
        var set = CharacterSet.urlPathAllowed
        set.remove(charactersIn: "/?#%")
        return set
    }()

    public init(
        baseURL: URL = KnottyConstants.defaultDaemonURL,
        wsURL: URL? = nil,
        session: URLSession? = nil
    ) {
        let normalizedBase: URL
        if baseURL.absoluteString.hasSuffix("/"),
           let stripped = URL(string: String(baseURL.absoluteString.dropLast()))
        {
            normalizedBase = stripped
        } else {
            normalizedBase = baseURL
        }
        self.baseURL = normalizedBase
        self.wsURL = wsURL ?? KnottyConstants.buildDaemonWSURL(from: normalizedBase)

        if let session {
            self.session = session
        } else {
            let config = URLSessionConfiguration.ephemeral
            config.timeoutIntervalForRequest = 15
            config.timeoutIntervalForResource = 30
            config.waitsForConnectivity = false
            config.httpAdditionalHeaders = [
                "Accept": "application/json",
            ]
            self.session = URLSession(configuration: config)
        }
    }

    // MARK: - Health, State & MCP Config

    public func fetchHealth(timeout: TimeInterval = 2.5) async throws -> HealthResponse {
        try await request(path: "/api/health", method: "GET", timeout: timeout)
    }

    public func fetchState() async throws -> AppStateSnapshot {
        try await request(path: "/api/state", method: "GET")
    }

    public func fetchMcpConfig() async throws -> McpClientConfigResponse {
        try await request(path: "/api/mcp/config", method: "GET")
    }

    public func fetchAgentCapabilities(refresh: Bool = false) async throws -> AgentCapabilitiesResponse {
        let queryItems = refresh ? [URLQueryItem(name: "refresh", value: "1")] : []
        return try await request(
            path: "/api/agent-capabilities",
            method: "GET",
            queryItems: queryItems
        )
    }

    // MARK: - Historical Agent Sessions

    public func fetchExternalSessions(
        profileId: String? = nil,
        query: String? = nil,
        limit: Int? = nil
    ) async throws -> ExternalAgentSessionsResponse {
        var queryItems: [URLQueryItem] = []
        if let profileId, !profileId.isEmpty {
            queryItems.append(URLQueryItem(name: "profileId", value: profileId))
        }
        if let query = query?.trimmingCharacters(in: .whitespacesAndNewlines), !query.isEmpty {
            queryItems.append(URLQueryItem(name: "query", value: query))
        }
        if let limit {
            queryItems.append(URLQueryItem(name: "limit", value: String(limit)))
        }
        return try await request(
            path: "/api/agent-sessions",
            method: "GET",
            queryItems: queryItems
        )
    }

    public func importExternalSession(
        _ input: ImportExternalSessionInput
    ) async throws -> TaskMutationResponse {
        try await request(
            path: "/api/agent-sessions/import",
            method: "POST",
            body: input
        )
    }

    // MARK: - Tasks

    public func fetchTasks(
        status: TaskStatus? = nil,
        priority: TaskPriority? = nil,
        workingDir: String? = nil
    ) async throws -> [KnottyTask] {
        var queryItems: [URLQueryItem] = []
        if let status {
            queryItems.append(URLQueryItem(name: "status", value: status.rawValue))
        }
        if let priority {
            queryItems.append(URLQueryItem(name: "priority", value: priority.rawValue))
        }
        if let workingDir, !workingDir.isEmpty {
            queryItems.append(URLQueryItem(name: "workingDir", value: workingDir))
        }
        let response: TasksListResponse = try await request(
            path: "/api/tasks",
            method: "GET",
            queryItems: queryItems
        )
        return response.tasks
    }

    public func createTask(_ input: CreateTaskInput) async throws -> TaskMutationResponse {
        try await request(path: "/api/tasks", method: "POST", body: input)
    }

    public func getTaskDetail(id: String) async throws -> TaskDetailResponse {
        try await request(path: "/api/tasks/\(encodeSegment(id))", method: "GET")
    }

    public func updateTask(id: String, _ input: UpdateTaskInput) async throws -> KnottyTask {
        let response: TaskMutationResponse = try await request(
            path: "/api/tasks/\(encodeSegment(id))",
            method: "PATCH",
            body: input
        )
        return response.task
    }

    public func deleteTask(id: String) async throws -> DeleteResponse {
        try await request(path: "/api/tasks/\(encodeSegment(id))", method: "DELETE")
    }

    public func clearCompleted() async throws -> ClearCompletedResponse {
        try await request(
            path: "/api/tasks/clear-completed",
            method: "POST",
            body: EmptyJSONBody()
        )
    }

    public func reorderTasks(taskIds: [String]) async throws -> [KnottyTask] {
        let response: TasksListResponse = try await request(
            path: "/api/tasks/reorder",
            method: "POST",
            body: ReorderTasksInput(taskIds: taskIds)
        )
        return response.tasks
    }

    public func dispatchTask(
        id: String,
        _ input: DispatchTaskInput = DispatchTaskInput()
    ) async throws -> TaskMutationResponse {
        try await request(
            path: "/api/tasks/\(encodeSegment(id))/dispatch",
            method: "POST",
            body: input
        )
    }

    public func pauseTask(id: String) async throws -> TaskMutationResponse {
        try await request(
            path: "/api/tasks/\(encodeSegment(id))/pause",
            method: "POST",
            body: EmptyJSONBody()
        )
    }

    public func resumeTask(id: String) async throws -> TaskMutationResponse {
        try await request(
            path: "/api/tasks/\(encodeSegment(id))/resume",
            method: "POST",
            body: EmptyJSONBody()
        )
    }

    public func cancelTask(id: String) async throws -> TaskMutationResponse {
        try await request(
            path: "/api/tasks/\(encodeSegment(id))/cancel",
            method: "POST",
            body: EmptyJSONBody()
        )
    }

    public func steerTask(id: String, message: String) async throws -> TaskMutationResponse {
        try await request(
            path: "/api/tasks/\(encodeSegment(id))/steer",
            method: "POST",
            body: SteerTaskInput(message: message)
        )
    }

    public func focusTask(id: String) async throws -> TaskFocusResponse {
        try await request(
            path: "/api/tasks/\(encodeSegment(id))/focus",
            method: "POST",
            body: EmptyJSONBody()
        )
    }

    // MARK: - Workspaces

    public func fetchWorkspaces() async throws -> [WorkspacePreset] {
        let response: WorkspacesListResponse = try await request(
            path: "/api/workspaces",
            method: "GET"
        )
        return response.workspaces
    }

    public func createWorkspace(_ input: CreateWorkspacePresetInput) async throws -> WorkspacePreset {
        let response: WorkspaceResponse = try await request(
            path: "/api/workspaces",
            method: "POST",
            body: input
        )
        return response.workspace
    }

    public func updateWorkspace(
        id: String,
        _ input: UpdateWorkspacePresetInput
    ) async throws -> WorkspacePreset {
        let response: WorkspaceResponse = try await request(
            path: "/api/workspaces/\(encodeSegment(id))",
            method: "PATCH",
            body: input
        )
        return response.workspace
    }

    public func deleteWorkspace(id: String) async throws -> DeleteResponse {
        try await request(path: "/api/workspaces/\(encodeSegment(id))", method: "DELETE")
    }

    // MARK: - Settings

    public func fetchSettings() async throws -> AppearanceSettings {
        let response: SettingsResponse = try await request(path: "/api/settings", method: "GET")
        return response.settings
    }

    public func updateSettings(_ input: UpdateAppearanceSettingsInput) async throws -> AppearanceSettings {
        let response: SettingsResponse = try await request(
            path: "/api/settings",
            method: "PATCH",
            body: input
        )
        return response.settings
    }

    // MARK: - Agent Profiles

    public func fetchAgentProfiles() async throws -> [AgentProfile] {
        let response: AgentProfilesListResponse = try await request(
            path: "/api/agent-profiles",
            method: "GET"
        )
        return response.profiles
    }

    public func createAgentProfile(_ input: CreateAgentProfileInput) async throws -> AgentProfile {
        let response: AgentProfileResponse = try await request(
            path: "/api/agent-profiles",
            method: "POST",
            body: input
        )
        return response.profile
    }

    public func updateAgentProfile(
        id: String,
        _ input: UpdateAgentProfileInput
    ) async throws -> AgentProfile {
        let response: AgentProfileResponse = try await request(
            path: "/api/agent-profiles/\(encodeSegment(id))",
            method: "PATCH",
            body: input
        )
        return response.profile
    }

    public func deleteAgentProfile(id: String) async throws -> DeleteResponse {
        try await request(path: "/api/agent-profiles/\(encodeSegment(id))", method: "DELETE")
    }

    // MARK: - Runs & Logs

    public func fetchRuns(
        taskId: String? = nil,
        status: AgentRunStatus? = nil
    ) async throws -> [AgentRun] {
        var queryItems: [URLQueryItem] = []
        if let taskId {
            queryItems.append(URLQueryItem(name: "taskId", value: taskId))
        }
        if let status {
            queryItems.append(URLQueryItem(name: "status", value: status.rawValue))
        }
        let response: RunsListResponse = try await request(
            path: "/api/runs",
            method: "GET",
            queryItems: queryItems
        )
        return response.runs
    }

    public func fetchRunDetail(runId: String) async throws -> RunDetailResponse {
        try await request(path: "/api/runs/\(encodeSegment(runId))", method: "GET")
    }

    public func fetchRunLogs(
        runId: String,
        limit: Int? = nil,
        afterId: String? = nil
    ) async throws -> [AgentLogEntry] {
        var queryItems: [URLQueryItem] = []
        if let limit {
            queryItems.append(URLQueryItem(name: "limit", value: String(limit)))
        }
        if let afterId {
            queryItems.append(URLQueryItem(name: "afterId", value: afterId))
        }
        let response: RunLogsResponse = try await request(
            path: "/api/runs/\(encodeSegment(runId))/logs",
            method: "GET",
            queryItems: queryItems
        )
        return response.logs
    }

    // MARK: - Connected External MCP Agents & Commands

    public func fetchConnectedAgents() async throws -> [ConnectedAgent] {
        let response: ConnectedAgentsListResponse = try await request(
            path: "/api/agents",
            method: "GET"
        )
        return response.agents
    }

    public func sendAgentCommand(
        agentId: String,
        _ input: CreateControlCommandInput
    ) async throws -> ControlCommand {
        let response: ControlCommandResponse = try await request(
            path: "/api/agents/\(encodeSegment(agentId))/commands",
            method: "POST",
            body: input
        )
        return response.command
    }

    public func fetchCommands(
        agentId: String? = nil,
        taskId: String? = nil,
        status: ControlCommandStatus? = nil
    ) async throws -> [ControlCommand] {
        var queryItems: [URLQueryItem] = []
        if let agentId {
            queryItems.append(URLQueryItem(name: "agentId", value: agentId))
        }
        if let taskId {
            queryItems.append(URLQueryItem(name: "taskId", value: taskId))
        }
        if let status {
            queryItems.append(URLQueryItem(name: "status", value: status.rawValue))
        }
        let response: CommandsListResponse = try await request(
            path: "/api/commands",
            method: "GET",
            queryItems: queryItems
        )
        return response.commands
    }

    // MARK: - Core HTTP Pipeline

    private func encodeSegment(_ segment: String) -> String {
        segment.addingPercentEncoding(withAllowedCharacters: Self.pathSegmentAllowed) ?? segment
    }

    private func buildURL(path: String, queryItems: [URLQueryItem]) throws -> URL {
        let fullString = baseURL.absoluteString + path
        guard var components = URLComponents(string: fullString) else {
            throw KnottyClientError.invalidURL(fullString)
        }
        if !queryItems.isEmpty {
            components.queryItems = queryItems
        }
        guard let url = components.url else {
            throw KnottyClientError.invalidURL(fullString)
        }
        return url
    }

    private func request<Response: Decodable>(
        path: String,
        method: String,
        queryItems: [URLQueryItem] = [],
        timeout: TimeInterval? = nil
    ) async throws -> Response {
        let url = try buildURL(path: path, queryItems: queryItems)
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let timeout {
            req.timeoutInterval = timeout
        }
        return try await execute(req)
    }

    private func request<Body: Encodable, Response: Decodable>(
        path: String,
        method: String,
        queryItems: [URLQueryItem] = [],
        body: Body,
        timeout: TimeInterval? = nil
    ) async throws -> Response {
        let url = try buildURL(path: path, queryItems: queryItems)
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let timeout {
            req.timeoutInterval = timeout
        }
        let encoder = JSONEncoder()
        req.httpBody = try encoder.encode(body)
        return try await execute(req)
    }

    private func execute<Response: Decodable>(_ request: URLRequest) async throws -> Response {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw KnottyClientError.transportError(error.localizedDescription)
        }

        guard let httpResponse = response as? HTTPURLResponse else {
            throw KnottyClientError.transportError("Non-HTTP response from daemon")
        }

        guard (200..<300).contains(httpResponse.statusCode) else {
            var message = "HTTP \(httpResponse.statusCode)"
            var code: String?
            if let errBody = try? JSONDecoder().decode(DaemonErrorBody.self, from: data) {
                if let errMsg = errBody.error, !errMsg.isEmpty {
                    message = errMsg
                } else if let errMsg = errBody.message, !errMsg.isEmpty {
                    message = errMsg
                }
                code = errBody.code
            } else if let rawText = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines),
                      !rawText.isEmpty
            {
                message = rawText
            }
            throw KnottyClientError.httpError(
                statusCode: httpResponse.statusCode,
                message: message,
                code: code
            )
        }

        do {
            return try JSONDecoder().decode(Response.self, from: data)
        } catch {
            throw KnottyClientError.decodingError(error.localizedDescription)
        }
    }
}

// MARK: - Live WebSocket Client

public enum DaemonWebSocketUpdate: Sendable, Equatable {
    case connected
    case disconnected
    case event(WebSocketServerEvent)
}

private final class WebSocketDelegateBox: NSObject, URLSessionWebSocketDelegate, @unchecked Sendable {
    private let lock = NSLock()
    private var onOpenHandler: (@Sendable () -> Void)?
    private var onCloseHandler: (@Sendable (URLSessionWebSocketTask.CloseCode) -> Void)?

    func setHandlers(
        onOpen: @escaping @Sendable () -> Void,
        onClose: @escaping @Sendable (URLSessionWebSocketTask.CloseCode) -> Void
    ) {
        lock.lock()
        onOpenHandler = onOpen
        onCloseHandler = onClose
        lock.unlock()
    }

    func urlSession(
        _ session: URLSession,
        webSocketTask: URLSessionWebSocketTask,
        didOpenWithProtocol protocol: String?
    ) {
        lock.lock()
        let handler = onOpenHandler
        lock.unlock()
        handler?()
    }

    func urlSession(
        _ session: URLSession,
        webSocketTask: URLSessionWebSocketTask,
        didCloseWith closeCode: URLSessionWebSocketTask.CloseCode,
        reason: Data?
    ) {
        lock.lock()
        let handler = onCloseHandler
        lock.unlock()
        handler?(closeCode)
    }
}

public actor DaemonWebSocketClient {
    public let wsURL: URL
    private let initialRetryDelay: TimeInterval
    private let maxRetryDelay: TimeInterval
    private let pingInterval: TimeInterval

    private var isRunning = false
    private var loopTask: Task<Void, Never>?
    private var activeTask: URLSessionWebSocketTask?
    private var session: URLSession?
    private let delegate = WebSocketDelegateBox()
    private var subscribers: [UUID: AsyncStream<DaemonWebSocketUpdate>.Continuation] = [:]

    public init(
        wsURL: URL = KnottyConstants.defaultDaemonWSURL,
        initialRetryDelay: TimeInterval = 0.5,
        maxRetryDelay: TimeInterval = 8.0,
        pingInterval: TimeInterval = 20.0
    ) {
        self.wsURL = wsURL
        self.initialRetryDelay = initialRetryDelay
        self.maxRetryDelay = maxRetryDelay
        self.pingInterval = pingInterval
    }

    /// Returns an `AsyncStream` of connection changes and decoded `WebSocketServerEvent`s.
    /// Automatically starts the reconnect loop if not already running.
    public func updates() -> AsyncStream<DaemonWebSocketUpdate> {
        let id = UUID()
        return AsyncStream { continuation in
            subscribers[id] = continuation
            continuation.onTermination = { [weak self] _ in
                Task {
                    await self?.removeSubscriber(id: id)
                }
            }
            if !isRunning {
                start()
            }
        }
    }

    public func start() {
        guard !isRunning else { return }
        isRunning = true

        let config = URLSessionConfiguration.ephemeral
        config.waitsForConnectivity = false
        let newSession = URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
        self.session = newSession

        delegate.setHandlers(
            onOpen: { [weak self] in
                Task { await self?.handleOpened() }
            },
            onClose: { [weak self] _ in
                Task { await self?.handleClosed() }
            }
        )

        loopTask = Task { [weak self] in
            await self?.runConnectionLoop()
        }
    }

    public func disconnect() {
        isRunning = false
        loopTask?.cancel()
        loopTask = nil

        activeTask?.cancel(with: .goingAway, reason: nil)
        activeTask = nil

        session?.invalidateAndCancel()
        session = nil

        let currentSubscribers = Array(subscribers.values)
        subscribers.removeAll()
        for continuation in currentSubscribers {
            continuation.finish()
        }
    }

    public func send(_ message: WebSocketClientMessage) async throws {
        guard let activeTask else {
            throw KnottyClientError.transportError("WebSocket is not connected")
        }
        let data = try JSONEncoder().encode(message)
        guard let text = String(data: data, encoding: .utf8) else {
            throw KnottyClientError.transportError("Failed to encode WebSocket message as UTF-8")
        }
        try await activeTask.send(.string(text))
    }

    // MARK: - Internal Loop

    private func removeSubscriber(id: UUID) {
        subscribers.removeValue(forKey: id)
    }

    private func broadcast(_ update: DaemonWebSocketUpdate) {
        for continuation in subscribers.values {
            continuation.yield(update)
        }
    }

    private func handleOpened() {
        broadcast(.connected)
    }

    private func handleClosed() {
        // Loop handles disconnect notification & backoff reconnect.
    }

    private func runConnectionLoop() async {
        var retryDelay = initialRetryDelay

        while isRunning && !Task.isCancelled {
            guard let session else { break }

            var request = URLRequest(url: wsURL)
            request.timeoutInterval = 15
            let task = session.webSocketTask(with: request)
            activeTask = task
            task.resume()

            let pingTask = Task { [weak self, pingInterval] in
                let intervalNs = UInt64(max(1.0, pingInterval) * 1_000_000_000)
                while !Task.isCancelled {
                    do {
                        try await Task.sleep(nanoseconds: intervalNs)
                    } catch {
                        break
                    }
                    guard !Task.isCancelled else { break }
                    await self?.sendKeepalivePing(on: task)
                }
            }

            var receivedAnyMessage = false
            do {
                while isRunning && !Task.isCancelled {
                    let message = try await task.receive()
                    if !receivedAnyMessage {
                        receivedAnyMessage = true
                        retryDelay = initialRetryDelay
                    }
                    if let event = decodeWebSocketMessage(message) {
                        broadcast(.event(event))
                    }
                }
            } catch {
                // Socket closed or failed to connect; fall through to cleanup and reconnect.
            }

            pingTask.cancel()
            task.cancel(with: .goingAway, reason: nil)
            if activeTask === task {
                activeTask = nil
            }

            if !isRunning || Task.isCancelled {
                break
            }

            broadcast(.disconnected)

            let sleepNs = UInt64(retryDelay * 1_000_000_000)
            retryDelay = min(maxRetryDelay, retryDelay * 1.7)
            do {
                try await Task.sleep(nanoseconds: sleepNs)
            } catch {
                break
            }
        }
    }

    private func sendKeepalivePing(on task: URLSessionWebSocketTask) async {
        guard activeTask === task else { return }
        task.sendPing { error in
            if error != nil {
                task.cancel(with: .abnormalClosure, reason: nil)
            }
        }
        if let data = try? JSONEncoder().encode(WebSocketClientMessage.ping),
           let text = String(data: data, encoding: .utf8)
        {
            try? await task.send(.string(text))
        }
    }

    private func decodeWebSocketMessage(_ message: URLSessionWebSocketTask.Message) -> WebSocketServerEvent? {
        let data: Data?
        switch message {
        case .string(let text):
            data = text.data(using: .utf8)
        case .data(let raw):
            data = raw
        @unknown default:
            data = nil
        }
        guard let data else { return nil }
        return try? JSONDecoder().decode(WebSocketServerEvent.self, from: data)
    }
}
