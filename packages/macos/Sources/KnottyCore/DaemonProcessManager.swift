import Foundation

public struct KnottyInstallConfig: Codable, Sendable, Equatable {
    public var nodePath: String?
    public var nodeBin: String?
    public var repoPath: String?
    public var repoRoot: String?
    public var daemonScript: String?

    public init(
        nodePath: String? = nil,
        nodeBin: String? = nil,
        repoPath: String? = nil,
        repoRoot: String? = nil,
        daemonScript: String? = nil
    ) {
        self.nodePath = nodePath
        self.nodeBin = nodeBin
        self.repoPath = repoPath
        self.repoRoot = repoRoot
        self.daemonScript = daemonScript
    }
}

public enum DaemonEnsureResult: Sendable, Equatable {
    case alreadyRunning(HealthResponse)
    case startedByApp(HealthResponse, pid: Int32)
}

public enum DaemonProcessError: Error, LocalizedError, Sendable, Equatable {
    case nodeBinaryNotFound
    case daemonScriptNotFound
    case launchFailed(String)
    case exitedPrematurely(status: Int32, stderr: String)
    case healthCheckTimedOut(stderr: String)

    public var errorDescription: String? {
        switch self {
        case .nodeBinaryNotFound:
            return "Could not locate a Node.js executable (checked KNOTTY_NODE_BIN, Info.plist, ~/.knotty/install.json, Homebrew, and ~/.nvm)."
        case .daemonScriptNotFound:
            return "Could not locate packages/daemon/dist/cli.js. Build @knotty/daemon or configure KnottyRepoPath / ~/.knotty/install.json."
        case .launchFailed(let message):
            return "Failed to launch @knotty/daemon: \(message)"
        case .exitedPrematurely(let status, let stderr):
            let tail = stderr.trimmingCharacters(in: .whitespacesAndNewlines)
            return tail.isEmpty
                ? "@knotty/daemon exited prematurely with code \(status)."
                : "@knotty/daemon exited prematurely with code \(status): \(tail)"
        case .healthCheckTimedOut(let stderr):
            let tail = stderr.trimmingCharacters(in: .whitespacesAndNewlines)
            return tail.isEmpty
                ? "Timed out waiting for @knotty/daemon /api/health."
                : "Timed out waiting for @knotty/daemon /api/health: \(tail)"
        }
    }
}

/// Probes an existing `@knotty/daemon` or spawns & owns a local child instance
/// with a Finder/Spotlight-safe Node.js & CLI-agent `PATH`.
public final class DaemonProcessManager: @unchecked Sendable {
    public let host: String
    public let port: Int
    public let statePath: String?
    public let defaultWorkingDir: String?
    public let startupTimeout: TimeInterval

    private let lock = NSLock()
    private var ownedProcess: Process?
    private var stderrPipe: Pipe?
    private var stderrBuffer = ""
    private let maxStderrChars = 4096

    public init(
        host: String = KnottyConstants.defaultDaemonHost,
        port: Int = KnottyConstants.defaultDaemonPort,
        statePath: String? = nil,
        defaultWorkingDir: String? = nil,
        startupTimeout: TimeInterval = 6.0
    ) {
        self.host = host
        self.port = port
        self.statePath = statePath
        self.defaultWorkingDir = defaultWorkingDir
        self.startupTimeout = startupTimeout
    }

    deinit {
        terminateIfOwned()
    }

    public var ownsDaemonProcess: Bool {
        lock.lock()
        defer { lock.unlock() }
        return ownedProcess?.isRunning == true
    }

    public var daemonPID: Int32? {
        lock.lock()
        defer { lock.unlock() }
        guard let proc = ownedProcess, proc.isRunning else { return nil }
        return proc.processIdentifier
    }

    public var lastStderrTail: String {
        lock.lock()
        defer { lock.unlock() }
        return stderrBuffer
    }

    /// Probes `/api/health` first. If offline, resolves `node` + `packages/daemon/dist/cli.js`,
    /// spawns the daemon with an enriched `PATH`, and waits up to `startupTimeout` (default 6s).
    public func ensureRunning(client: DaemonClient? = nil) async throws -> DaemonEnsureResult {
        let probeClient = client ?? DaemonClient(
            baseURL: KnottyConstants.buildDaemonURL(host: host, port: port)
        )

        // 1. Reuse an already-running daemon without spawning a duplicate.
        if let health = try? await probeClient.fetchHealth(timeout: 1.2), health.ok {
            return .alreadyRunning(health)
        }

        // 2. Locate node binary & daemon CLI script.
        guard let nodeBinary = Self.resolveNodeBinary() else {
            throw DaemonProcessError.nodeBinaryNotFound
        }
        guard let daemonScript = Self.resolveDaemonScriptPath() else {
            throw DaemonProcessError.daemonScriptNotFound
        }

        // 3. Spawn child process with enriched PATH (so Finder-launched apps still detect claude/codex/gemini).
        let process = Process()
        process.executableURL = URL(fileURLWithPath: nodeBinary)
        process.arguments = [daemonScript]

        let nodeDir = URL(fileURLWithPath: nodeBinary).deletingLastPathComponent().path
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = Self.buildEnrichedPATH(existingPATH: env["PATH"], nodeDir: nodeDir)
        env["KNOTTY_HOST"] = host
        env["KNOTTY_PORT"] = String(port)
        if let statePath, !statePath.isEmpty {
            env["KNOTTY_STATE_PATH"] = statePath
        }
        if let defaultWorkingDir, !defaultWorkingDir.isEmpty {
            env["KNOTTY_WORKDIR"] = defaultWorkingDir
        }
        process.environment = env
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = FileHandle.nullDevice

        let errPipe = Pipe()
        process.standardError = errPipe

        try startProcessIfNeeded(process: process, errPipe: errPipe)

        // 4. Poll /api/health up to startupTimeout (default 6s).
        let deadline = Date().addingTimeInterval(startupTimeout)
        while Date() < deadline {
            if let health = try? await probeClient.fetchHealth(timeout: 0.8), health.ok {
                let pid = daemonPID ?? Int32(health.pid)
                return .startedByApp(health, pid: pid)
            }

            if !process.isRunning {
                let status = process.terminationStatus
                let stderr = lastStderrTail
                cleanupOwnedProcessReference(matching: process)
                throw DaemonProcessError.exitedPrematurely(status: status, stderr: stderr)
            }

            try await Task.sleep(nanoseconds: 150_000_000)
        }

        let stderr = lastStderrTail
        terminateIfOwned()
        throw DaemonProcessError.healthCheckTimedOut(stderr: stderr)
    }

    private func startProcessIfNeeded(process: Process, errPipe: Pipe) throws {
        let shouldLaunch: Bool = lock.withLock {
            if let existing = ownedProcess, existing.isRunning {
                return false
            }
            stderrBuffer = ""
            stderrPipe = errPipe
            ownedProcess = process
            return true
        }
        guard shouldLaunch else { return }

        errPipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let chunk = handle.availableData
            guard !chunk.isEmpty, let text = String(data: chunk, encoding: .utf8) else {
                return
            }
            self?.appendStderr(text)
        }

        do {
            try process.run()
        } catch {
            errPipe.fileHandleForReading.readabilityHandler = nil
            lock.withLock {
                if ownedProcess === process {
                    ownedProcess = nil
                    stderrPipe = nil
                }
            }
            throw DaemonProcessError.launchFailed(error.localizedDescription)
        }
    }

    /// Cleanly terminates the child daemon process with `SIGTERM` if owned by this app.
    /// Safe to invoke synchronously from `NSApplicationDelegate.applicationWillTerminate(_:)`.
    public func terminateIfOwned() {
        lock.lock()
        let process = ownedProcess
        let pipe = stderrPipe
        ownedProcess = nil
        stderrPipe = nil
        lock.unlock()

        pipe?.fileHandleForReading.readabilityHandler = nil
        try? pipe?.fileHandleForReading.close()

        guard let process, process.isRunning else { return }
        process.terminate() // SIGTERM

        let deadline = Date().addingTimeInterval(1.5)
        while process.isRunning && Date() < deadline {
            Thread.sleep(forTimeInterval: 0.05)
        }

        if process.isRunning {
            kill(process.processIdentifier, SIGKILL)
        }
    }

    private func cleanupOwnedProcessReference(matching process: Process) {
        lock.lock()
        if ownedProcess === process {
            stderrPipe?.fileHandleForReading.readabilityHandler = nil
            ownedProcess = nil
            stderrPipe = nil
        }
        lock.unlock()
    }

    private func appendStderr(_ text: String) {
        lock.lock()
        stderrBuffer.append(text)
        if stderrBuffer.count > maxStderrChars {
            stderrBuffer = String(stderrBuffer.suffix(maxStderrChars))
        }
        lock.unlock()
    }

    // MARK: - Discovery & PATH Helpers

    public static func loadInstallConfig(homeDirectory: String = NSHomeDirectory()) -> KnottyInstallConfig? {
        let path = URL(fileURLWithPath: homeDirectory)
            .appendingPathComponent(".knotty/install.json")
        guard let data = try? Data(contentsOf: path) else { return nil }
        return try? JSONDecoder().decode(KnottyInstallConfig.self, from: data)
    }

    public static func resolveNodeBinary(
        environment: [String: String] = ProcessInfo.processInfo.environment,
        bundle: Bundle = .main,
        homeDirectory: String = NSHomeDirectory()
    ) -> String? {
        // 1. Explicit env override
        if let envNode = environment["KNOTTY_NODE_BIN"]?.trimmingCharacters(in: .whitespacesAndNewlines),
           !envNode.isEmpty,
           isExecutableFile(envNode)
        {
            return envNode
        }

        // 2. App Bundle Info.plist key (KnottyNodePath)
        if let plistNode = (bundle.object(forInfoDictionaryKey: "KnottyNodePath") as? String)?
            .trimmingCharacters(in: .whitespacesAndNewlines),
           !plistNode.isEmpty,
           isExecutableFile(plistNode)
        {
            return plistNode
        }

        // 3. ~/.knotty/install.json
        if let install = loadInstallConfig(homeDirectory: homeDirectory) {
            for candidate in [install.nodePath, install.nodeBin].compactMap({ $0?.trimmingCharacters(in: .whitespacesAndNewlines) }) {
                if !candidate.isEmpty && isExecutableFile(candidate) {
                    return candidate
                }
            }
        }

        // 4. Current process PATH (honors active terminal/shell Node version when launched from CLI)
        if let pathEnv = environment["PATH"] {
            for dir in pathEnv.split(separator: ":") {
                let candidate = URL(fileURLWithPath: String(dir)).appendingPathComponent("node").path
                if isExecutableFile(candidate) {
                    return candidate
                }
            }
        }

        // 5. Common macOS locations & version managers (critical for Finder/Spotlight .app launches!)
        var candidates: [String] = [
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
        ]
        candidates.append(contentsOf: discoverNvmNodeBinaries(homeDirectory: homeDirectory))
        candidates.append(contentsOf: [
            "\(homeDirectory)/.volta/bin/node",
            "\(homeDirectory)/.fnm/current/bin/node",
            "\(homeDirectory)/.local/share/mise/shims/node",
            "\(homeDirectory)/.asdf/shims/node",
            "\(homeDirectory)/.nodenv/shims/node",
        ])

        for candidate in candidates {
            if isExecutableFile(candidate) {
                return candidate
            }
        }

        return nil
    }

    public static func resolveDaemonScriptPath(
        environment: [String: String] = ProcessInfo.processInfo.environment,
        bundle: Bundle = .main,
        homeDirectory: String = NSHomeDirectory(),
        currentDirectory: String = FileManager.default.currentDirectoryPath
    ) -> String? {
        let fm = FileManager.default

        // 1. Explicit daemon script override
        if let envScript = environment["KNOTTY_DAEMON_SCRIPT"]?.trimmingCharacters(in: .whitespacesAndNewlines),
           !envScript.isEmpty,
           fm.fileExists(atPath: envScript)
        {
            return envScript
        }

        // 2. Explicit repo root override
        if let envRepo = environment["KNOTTY_REPO_ROOT"]?.trimmingCharacters(in: .whitespacesAndNewlines),
           !envRepo.isEmpty
        {
            let candidate = URL(fileURLWithPath: envRepo)
                .appendingPathComponent("packages/daemon/dist/cli.js").path
            if fm.fileExists(atPath: candidate) {
                return candidate
            }
        }

        // 3. App Bundle Info.plist key (KnottyRepoPath)
        if let plistRepo = (bundle.object(forInfoDictionaryKey: "KnottyRepoPath") as? String)?
            .trimmingCharacters(in: .whitespacesAndNewlines),
           !plistRepo.isEmpty
        {
            let candidate = URL(fileURLWithPath: plistRepo)
                .appendingPathComponent("packages/daemon/dist/cli.js").path
            if fm.fileExists(atPath: candidate) {
                return candidate
            }
        }

        // 4. ~/.knotty/install.json
        if let install = loadInstallConfig(homeDirectory: homeDirectory) {
            if let script = install.daemonScript?.trimmingCharacters(in: .whitespacesAndNewlines),
               !script.isEmpty,
               fm.fileExists(atPath: script)
            {
                return script
            }
            for repo in [install.repoPath, install.repoRoot].compactMap({ $0?.trimmingCharacters(in: .whitespacesAndNewlines) }) {
                if !repo.isEmpty {
                    let candidate = URL(fileURLWithPath: repo)
                        .appendingPathComponent("packages/daemon/dist/cli.js").path
                    if fm.fileExists(atPath: candidate) {
                        return candidate
                    }
                }
            }
        }

        // 5. Bundled inside .app/Contents/Resources/daemon/dist/cli.js
        if let resourceURL = bundle.resourceURL {
            let bundled = resourceURL.appendingPathComponent("daemon/dist/cli.js").path
            if fm.fileExists(atPath: bundled) {
                return bundled
            }
        }

        // 6. Walk upward from currentDirectory, bundleURL, and executableURL (works in repo dev builds & swift test!)
        var searchRoots: [URL] = [
            URL(fileURLWithPath: currentDirectory),
            bundle.bundleURL,
        ]
        if let execURL = bundle.executableURL {
            searchRoots.append(execURL.deletingLastPathComponent())
        }

        for root in searchRoots {
            var cursor = root.standardizedFileURL
            for _ in 0..<8 {
                let candidate = cursor.appendingPathComponent("packages/daemon/dist/cli.js").path
                if fm.fileExists(atPath: candidate) {
                    return candidate
                }
                let parent = cursor.deletingLastPathComponent()
                if parent.path == cursor.path { break }
                cursor = parent
            }
        }

        return nil
    }

    public static func resolveRepoRoot(
        environment: [String: String] = ProcessInfo.processInfo.environment,
        bundle: Bundle = .main,
        homeDirectory: String = NSHomeDirectory(),
        currentDirectory: String = FileManager.default.currentDirectoryPath
    ) -> String? {
        if let scriptPath = resolveDaemonScriptPath(
            environment: environment,
            bundle: bundle,
            homeDirectory: homeDirectory,
            currentDirectory: currentDirectory
        ) {
            // <repo>/packages/daemon/dist/cli.js -> <repo>
            let url = URL(fileURLWithPath: scriptPath)
            let parent3 = url
                .deletingLastPathComponent() // dist
                .deletingLastPathComponent() // daemon
                .deletingLastPathComponent() // packages
                .deletingLastPathComponent() // repo root
            if FileManager.default.fileExists(
                atPath: parent3.appendingPathComponent("packages/daemon/dist/cli.js").path
            ) {
                return parent3.path
            }
        }
        return nil
    }

    public static func buildEnrichedPATH(
        existingPATH: String? = ProcessInfo.processInfo.environment["PATH"],
        nodeDir: String? = nil,
        homeDirectory: String = NSHomeDirectory()
    ) -> String {
        var entries: [String] = []
        var seen = Set<String>()

        func add(_ dir: String) {
            let trimmed = dir.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty, !seen.contains(trimmed) else { return }
            seen.insert(trimmed)
            entries.append(trimmed)
        }

        if let nodeDir {
            add(nodeDir)
        }

        // Standard locations for CLI coding agents (agy, claude, codex, gemini, aider) & Homebrew tools
        add("\(homeDirectory)/.local/bin")
        add("\(homeDirectory)/.npm-global/bin")
        add("\(homeDirectory)/.bun/bin")
        add("\(homeDirectory)/.volta/bin")
        add("\(homeDirectory)/.fnm/current/bin")
        add("\(homeDirectory)/.cargo/bin")
        add("/opt/homebrew/bin")
        add("/opt/homebrew/sbin")
        add("/usr/local/bin")

        if let existingPATH {
            for part in existingPATH.split(separator: ":") {
                add(String(part))
            }
        }

        add("/usr/bin")
        add("/bin")
        add("/usr/sbin")
        add("/sbin")

        return entries.joined(separator: ":")
    }

    private static func discoverNvmNodeBinaries(homeDirectory: String) -> [String] {
        let versionsRoot = URL(fileURLWithPath: homeDirectory)
            .appendingPathComponent(".nvm/versions/node")
        guard let entries = try? FileManager.default.contentsOfDirectory(
            at: versionsRoot,
            includingPropertiesForKeys: nil,
            options: [.skipsHiddenFiles]
        ) else {
            return []
        }

        let sorted = entries.sorted { lhs, rhs in
            compareSemVerDescending(lhs.lastPathComponent, rhs.lastPathComponent)
        }
        return sorted.map { $0.appendingPathComponent("bin/node").path }
    }

    private static func compareSemVerDescending(_ lhs: String, _ rhs: String) -> Bool {
        func parts(_ version: String) -> [Int] {
            let clean = version.hasPrefix("v") ? String(version.dropFirst()) : version
            return clean.split(separator: ".").map { Int($0) ?? 0 }
        }
        let a = parts(lhs)
        let b = parts(rhs)
        let maxLen = max(a.count, b.count)
        for i in 0..<maxLen {
            let av = i < a.count ? a[i] : 0
            let bv = i < b.count ? b[i] : 0
            if av != bv { return av > bv }
        }
        return lhs > rhs
    }

    private static func isExecutableFile(_ path: String) -> Bool {
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: path, isDirectory: &isDir), !isDir.boolValue else {
            return false
        }
        return FileManager.default.isExecutableFile(atPath: path)
    }
}
