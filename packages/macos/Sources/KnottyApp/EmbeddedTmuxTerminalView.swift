import AppKit
import Darwin
import Foundation
import KnottyCore
import SwiftTerm
import SwiftUI

// MARK: - Embedded tmux Grouped View Session Registry

/// Tracks all active `knotty-view-*` grouped tmux sessions spawned by embedded terminal views
/// so closing a console or quitting Knotty ALWAYS cleans up view sessions without touching the
/// underlying task window inside the primary `knotty` tmux session.
@MainActor
final class EmbeddedTerminalRegistry {
    static let shared = EmbeddedTerminalRegistry()

    private var activeViewSessions: [String: String] = [:] // viewSessionName -> tmuxPath

    private init() {}

    var activeSessionNames: Set<String> {
        Set(activeViewSessions.keys)
    }

    func register(sessionName: String, tmuxPath: String) {
        activeViewSessions[sessionName] = tmuxPath
    }

    func unregister(sessionName: String) {
        activeViewSessions.removeValue(forKey: sessionName)
    }

    /// Unregisters and asynchronously kills a single grouped view session so collapsing a console
    /// immediately detaches and removes `knotty-view-*` without blocking the main thread.
    func unregisterAndKillAsync(sessionName: String, fallbackTmuxPath: String? = nil) {
        let tmuxPath = activeViewSessions.removeValue(forKey: sessionName)
            ?? fallbackTmuxPath
            ?? TmuxAttachHelper.resolveTmuxPath()
        guard let tmuxPath else { return }
        DispatchQueue.global(qos: .userInitiated).async {
            Self.runTmuxKillSession(tmuxPath: tmuxPath, sessionName: sessionName)
        }
    }

    /// Synchronously tears down every remaining `knotty-view-*` grouped session during
    /// `AppDelegate.applicationWillTerminate` so zero orphaned view sessions linger after quit.
    func cleanupAllSynchronously() {
        let remaining = activeViewSessions
        activeViewSessions.removeAll()
        for (sessionName, tmuxPath) in remaining {
            Self.runTmuxKillSession(tmuxPath: tmuxPath, sessionName: sessionName)
        }
    }

    private nonisolated static func runTmuxKillSession(tmuxPath: String, sessionName: String) {
        let exactTarget = sessionName.hasPrefix("=") ? sessionName : "=\(sessionName)"
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: tmuxPath)
        proc.arguments = ["kill-session", "-t", exactTarget]
        proc.standardOutput = FileHandle.nullDevice
        proc.standardError = FileHandle.nullDevice
        do {
            try proc.run()
            proc.waitUntilExit()
        } catch {
            // Best-effort cleanup; session may already have been closed by trap EXIT
        }
    }
}

// MARK: - tmux Discovery, Script & Environment Builder

enum TmuxAttachHelper {
    static func resolveTmuxPath(
        environment: [String: String] = ProcessInfo.processInfo.environment
    ) -> String? {
        let fm = FileManager.default
        let preferred = [
            "/opt/homebrew/bin/tmux",
            "/usr/local/bin/tmux",
            "/usr/bin/tmux",
        ]
        for path in preferred where fm.isExecutableFile(atPath: path) {
            return path
        }
        if let rawPath = environment["PATH"] {
            for dir in rawPath.split(separator: ":") {
                let candidate = "\(dir)/tmux"
                if fm.isExecutableFile(atPath: candidate) {
                    return candidate
                }
            }
        }
        return nil
    }

    static func shellSingleQuote(_ value: String) -> String {
        "'\(value.replacingOccurrences(of: "'", with: "'\\''"))'"
    }

    static func makeViewSessionName(shortUid: String? = nil) -> String {
        let raw = shortUid ?? String(UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(8))
        let sanitized = raw.lowercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_" || $0 == "-") }
        let suffix = sanitized.isEmpty ? "view" : String(sanitized.prefix(12))
        return "knotty-view-\(suffix)"
    }

    /// Builds a clean `/bin/sh -lc` script that creates a dedicated grouped tmux view session
    /// (`knotty-view-<uid>`) pinned strictly to exact session `=<session>`, hides the tmux status
    /// bar (`status off`), enables `window-size latest` + `aggressive-resize on`, resolves the exact
    /// `window_index` for `windowId` inside `=<viewSessionName>` (never falling back to session-less
    /// bare `select-window -t @id` which can hijack iTerm2's primary session!), attaches, and traps cleanup.
    static func buildAttachScript(
        tmuxPath: String,
        session: String,
        windowId: String,
        viewSessionName: String
    ) -> String {
        let cleanSession = session.hasPrefix("=") ? String(session.dropFirst()) : session
        let cleanView = viewSessionName.hasPrefix("=") ? String(viewSessionName.dropFirst()) : viewSessionName
        let qTmux = shellSingleQuote(tmuxPath)
        let qSession = shellSingleQuote(cleanSession)
        let qWindow = shellSingleQuote(windowId)
        let qView = shellSingleQuote(cleanView)

        return """
        TMUX_BIN=\(qTmux)
        TARGET_SESS=\(qSession)
        TARGET_WIN=\(qWindow)
        VIEW_SESS=\(qView)
        cleanup() { "$TMUX_BIN" kill-session -t "=$VIEW_SESS" 2>/dev/null || true; }
        trap cleanup EXIT HUP INT TERM
        "$TMUX_BIN" new-session -d -t "=$TARGET_SESS" -s "$VIEW_SESS" 2>/dev/null || exit 1
        "$TMUX_BIN" set-option -t "=$VIEW_SESS:" status off 2>/dev/null || true
        WIN_IDX=$("$TMUX_BIN" list-windows -t "=$VIEW_SESS" -F '#{window_id} #{window_index}' 2>/dev/null | awk -v id="$TARGET_WIN" '$1 == id { print $2; exit }')
        if [ -n "$WIN_IDX" ]; then
          "$TMUX_BIN" select-window -t "=$VIEW_SESS:$WIN_IDX" 2>/dev/null || true
        fi
        "$TMUX_BIN" set-option -t "=$VIEW_SESS:" window-size latest 2>/dev/null || true
        "$TMUX_BIN" set-window-option -t "=$VIEW_SESS:" aggressive-resize on 2>/dev/null || true
        "$TMUX_BIN" attach-session -t "=$VIEW_SESS"
        """
    }

    /// Builds a UTF-8 truecolor terminal environment with `TMUX` / `TMUX_PANE` stripped
    /// so attaching inside a dev shell already running tmux never refuses with nested-session errors.
    static func buildTerminalEnvironment(
        base: [String: String] = ProcessInfo.processInfo.environment
    ) -> [String] {
        var env = base
        env.removeValue(forKey: "TMUX")
        env.removeValue(forKey: "TMUX_PANE")

        var pathParts: [String] = []
        if let existing = env["PATH"], !existing.isEmpty {
            pathParts.append(contentsOf: existing.split(separator: ":").map(String.init))
        }
        for extra in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"] {
            if !pathParts.contains(extra) {
                pathParts.append(extra)
            }
        }
        env["PATH"] = pathParts.joined(separator: ":")
        env["TERM"] = "xterm-256color"
        env["COLORTERM"] = "truecolor"
        env["LANG"] = "en_US.UTF-8"
        env["LC_ALL"] = "en_US.UTF-8"

        return env.keys.sorted().map { key in
            "\(key)=\(env[key] ?? "")"
        }
    }
}

// MARK: - Knotty Native VT100/XTerm Terminal NSView

@MainActor
final class KnottyTerminalView: LocalProcessTerminalView {
    static let surfaceHex = "#131824"
    static let foregroundHex = "#E5EAF5"
    static let caretHex = "#7B94FF"

    /// 16-color ANSI palette tailored for Knotty's `#131824` console surface.
    static let knottyAnsiPalette: [SwiftTerm.Color] = [
        // Standard 0–7
        SwiftTerm.Color(red8: 0x1D, green8: 0x24, blue8: 0x36), // black
        SwiftTerm.Color(red8: 0xEF, green8: 0x6D, blue8: 0x6D), // red
        SwiftTerm.Color(red8: 0x5C, green8: 0xDC, blue8: 0x92), // green
        SwiftTerm.Color(red8: 0xF4, green8: 0xBC, blue8: 0x68), // yellow
        SwiftTerm.Color(red8: 0x7B, green8: 0x94, blue8: 0xFF), // blue
        SwiftTerm.Color(red8: 0xC7, green8: 0x92, blue8: 0xEA), // magenta
        SwiftTerm.Color(red8: 0x64, green8: 0xD2, blue8: 0xE6), // cyan
        SwiftTerm.Color(red8: 0xD8, green8: 0xE0, blue8: 0xF0), // white
        // Bright 8–15
        SwiftTerm.Color(red8: 0x6E, green8: 0x7B, blue8: 0x96), // bright black
        SwiftTerm.Color(red8: 0xFF, green8: 0x8A, blue8: 0x8A), // bright red
        SwiftTerm.Color(red8: 0x82, green8: 0xF2, blue8: 0xB0), // bright green
        SwiftTerm.Color(red8: 0xFF, green8: 0xD5, blue8: 0x80), // bright yellow
        SwiftTerm.Color(red8: 0x9B, green8: 0xB1, blue8: 0xFF), // bright blue
        SwiftTerm.Color(red8: 0xDF, green8: 0xB3, blue8: 0xFF), // bright magenta
        SwiftTerm.Color(red8: 0x8F, green8: 0xE8, blue8: 0xF7), // bright cyan
        SwiftTerm.Color(red8: 0xF5, green8: 0xF7, blue8: 0xFC), // bright white
    ]

    private var shouldScrollTerminalInCurrentGesture: Bool = false
    private var inActiveTerminalTrackpadPhase: Bool = false
    private var lastTerminalPhaseEndedTimestamp: TimeInterval = 0
    private var isTerminalFocused: Bool = false
    private(set) var didBeginMouseDownInsideTerminal: Bool = false
    private(set) var ignoredOrphanDragCount: Int = 0

    /// Standalone task windows have no outer task-list `ScrollView`, so embedded terminals stay
    /// always-active by default: scroll wheel / trackpad scrolls immediately without clicking first!
    var alwaysCaptureScrollWheel: Bool = true

    /// Automatically becomes key window firstResponder when attached inside a dedicated task window
    /// (unless a text input such as the Steer `TextField` already owns focus).
    var autoFocusOnAttach: Bool = true

    var onFocusChanged: ((Bool) -> Void)?

    /// Exposed internally for scroll-forwarding and focus verification.
    var isCurrentlyFocused: Bool {
        window?.firstResponder === self
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        applyKnottyTheme()
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
        applyKnottyTheme()
    }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool {
        true
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        guard autoFocusOnAttach, window != nil else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self, let win = self.window, win.attachedSheet == nil else { return }
            if !FloatingKnotPanel.isTextInputView(win.firstResponder as? NSView) {
                win.makeFirstResponder(self)
            }
        }
    }

    override func mouseDown(with event: NSEvent) {
        let localPt = convert(event.locationInWindow, from: nil)
        guard bounds.contains(localPt) else {
            didBeginMouseDownInsideTerminal = false
            return
        }
        didBeginMouseDownInsideTerminal = true
        if !NSApp.isActive {
            NSApp.activate(ignoringOtherApps: true)
        }
        if let window {
            if window.canBecomeKey && !window.isKeyWindow {
                window.makeKeyAndOrderFront(nil)
            }
            window.makeFirstResponder(self)
        }
        super.mouseDown(with: event)
    }

    override func mouseDragged(with event: NSEvent) {
        guard didBeginMouseDownInsideTerminal else {
            ignoredOrphanDragCount += 1
            return
        }
        super.mouseDragged(with: event)
    }

    override func mouseUp(with event: NSEvent) {
        guard didBeginMouseDownInsideTerminal else {
            return
        }
        didBeginMouseDownInsideTerminal = false
        super.mouseUp(with: event)
    }

    /// Synchronizes focus state from `FloatingKnotPanel.makeFirstResponder(_:)` (since SwiftTerm's
    /// `becomeFirstResponder` / `resignFirstResponder` are non-open in Swift 6) and resets any
    /// in-flight trackpad scroll capture state upon losing focus.
    func syncFocusState(isFocused: Bool) {
        if !isFocused {
            didBeginMouseDownInsideTerminal = false
            resetScrollGestureState()
        }
        guard isTerminalFocused != isFocused else { return }
        isTerminalFocused = isFocused
        onFocusChanged?(isFocused)
    }

    /// Walks the `superview` chain to locate the enclosing `NSScrollView` (e.g. SwiftUI's task list `ScrollView`).
    func findEnclosingScrollView() -> NSScrollView? {
        var current = superview
        while let view = current {
            if let scrollView = view as? NSScrollView {
                return scrollView
            }
            current = view.superview
        }
        return nil
    }

    /// Forwards a scroll wheel or inertial momentum event directly to the enclosing `NSScrollView`,
    /// bypassing SwiftTerm so outer task-list scrolling never traps or stalls over embedded terminals.
    func forwardScrollWheelToEnclosingContainer(_ event: NSEvent) {
        if let enclosing = findEnclosingScrollView() {
            enclosing.scrollWheel(with: event)
        } else {
            nextResponder?.scrollWheel(with: event)
        }
    }

    private func resetScrollGestureState() {
        shouldScrollTerminalInCurrentGesture = false
        inActiveTerminalTrackpadPhase = false
        lastTerminalPhaseEndedTimestamp = 0
    }

    /// Decides whether `FloatingKnotPanel.sendEvent(_:)` should deliver this `.scrollWheel` event
    /// to SwiftTerm (`true`) or forward it straight to the enclosing `NSScrollView` (`false`).
    ///
    /// Rules:
    /// 1. Option+Scroll ALWAYS forwards out (never trapped inside terminal).
    /// 2. Discrete mouse wheel captures ONLY if this terminal is actively focused.
    /// 3. Trackpad touch gestures capture ONLY if the gesture `.began`/`.mayBegin` on THIS focused terminal;
    ///    a gesture that began outside in the task list and glides over this terminal mid-`.changed`
    ///    ALWAYS forwards out.
    /// 4. Trackpad inertial momentum NEVER steals outer scrolling; it continues inside the terminal
    ///    ONLY when immediately following a gesture that began & ended on THIS focused terminal.
    func shouldCaptureScrollWheel(_ event: NSEvent) -> Bool {
        // Standalone dedicated task windows have zero outer task-list ScrollView:
        // always scroll the terminal immediately with zero click-to-activate gate!
        if alwaysCaptureScrollWheel {
            return true
        }

        if event.modifierFlags.contains(.option) {
            resetScrollGestureState()
            return false
        }

        let phase = event.phase
        let momentumPhase = event.momentumPhase

        // Discrete mouse wheel (no trackpad phases)
        if phase == [] && momentumPhase == [] {
            inActiveTerminalTrackpadPhase = false
            shouldScrollTerminalInCurrentGesture = false
            return isCurrentlyFocused
        }

        // Active trackpad touch phase
        if phase != [] {
            if phase.contains(.mayBegin) || phase.contains(.began) {
                let capture = isCurrentlyFocused
                shouldScrollTerminalInCurrentGesture = capture
                inActiveTerminalTrackpadPhase = capture
            } else if !inActiveTerminalTrackpadPhase {
                shouldScrollTerminalInCurrentGesture = false
            }

            if shouldScrollTerminalInCurrentGesture && isCurrentlyFocused {
                if phase.contains(.ended) {
                    inActiveTerminalTrackpadPhase = false
                    lastTerminalPhaseEndedTimestamp = event.timestamp
                } else if phase.contains(.cancelled) {
                    resetScrollGestureState()
                }
                return true
            } else {
                inActiveTerminalTrackpadPhase = false
                shouldScrollTerminalInCurrentGesture = false
                return false
            }
        }

        // Inertial momentum phase (phase == [] && momentumPhase != [])
        inActiveTerminalTrackpadPhase = false
        if momentumPhase.contains(.began) {
            let isImmediateContinuation =
                shouldScrollTerminalInCurrentGesture
                && isCurrentlyFocused
                && abs(event.timestamp - lastTerminalPhaseEndedTimestamp) <= 0.25
            shouldScrollTerminalInCurrentGesture = isImmediateContinuation
        }

        if shouldScrollTerminalInCurrentGesture && isCurrentlyFocused {
            if momentumPhase.contains(.ended) || momentumPhase.contains(.cancelled) {
                resetScrollGestureState()
            }
            return true
        } else {
            resetScrollGestureState()
            return false
        }
    }

    func applyKnottyTheme() {
        let terminalFont = NSFont.monospacedSystemFont(ofSize: 10.5, weight: .regular)
        font = terminalFont
        nativeBackgroundColor = NSColor(hex: Self.surfaceHex)
        nativeForegroundColor = NSColor(hex: Self.foregroundHex)
        caretColor = NSColor(hex: Self.caretHex)
        installColors(Self.knottyAnsiPalette)
        allowMouseReporting = true
        optionAsMetaKey = false
        caretViewTracksFocus = true
        // Smooth out trackpad wheel sensitivity inside tmux copy-mode so fractional trackpad deltas
        // accumulate cleanly in SwiftTerm's WheelDistanceAccumulator instead of jumping wildly.
        scrollSensitivity = 0.36
        clipsToBounds = true
        wantsLayer = true
        layer?.masksToBounds = true
        layer?.backgroundColor = NSColor(hex: Self.surfaceHex).cgColor
    }

    /// Launches a grouped tmux view session inside this terminal's PTY and registers it
    /// with `EmbeddedTerminalRegistry` for guaranteed cleanup.
    @discardableResult
    func attachToTmuxWindow(
        session: String,
        windowId: String,
        explicitViewSessionName: String? = nil,
        language: AppLanguage = .en
    ) -> (viewSessionName: String, tmuxPath: String)? {
        guard let tmuxPath = TmuxAttachHelper.resolveTmuxPath() else {
            let msg = L10n.tr(
                "[Knotty] tmux executable not found — unable to attach native terminal.",
                "[Knotty] 未检测到 tmux 可执行文件，无法挂载原生终端。",
                lang: language
            )
            feed(text: "\r\n\u{1b}[31m\(msg)\u{1b}[0m\r\n")
            return nil
        }

        let viewSessionName = explicitViewSessionName ?? TmuxAttachHelper.makeViewSessionName()
        let script = TmuxAttachHelper.buildAttachScript(
            tmuxPath: tmuxPath,
            session: session,
            windowId: windowId,
            viewSessionName: viewSessionName
        )
        let env = TmuxAttachHelper.buildTerminalEnvironment()

        EmbeddedTerminalRegistry.shared.register(sessionName: viewSessionName, tmuxPath: tmuxPath)
        startProcess(
            executable: "/bin/sh",
            args: ["-lc", script],
            environment: env,
            execName: "sh"
        )
        return (viewSessionName, tmuxPath)
    }
}

// MARK: - Strict Clipping Container for Embedded SwiftTerm Terminal

/// Enforces hard AppKit & CoreAnimation clipping (`clipsToBounds` + `layer.masksToBounds`)
/// AND strict `hitTest(_:)` boundary checks around `KnottyTerminalView` so the terminal canvas
/// can NEVER visually overflow onto the dark console header bar or steal mouse drags outside its frame.
@MainActor
final class ClippedTerminalContainerView: NSView {
    let terminalView: KnottyTerminalView

    init(frame: CGRect, terminalView: KnottyTerminalView) {
        self.terminalView = terminalView
        super.init(frame: frame)
        clipsToBounds = true
        wantsLayer = true
        layer?.masksToBounds = true
        layer?.backgroundColor = NSColor(hex: KnottyTerminalView.surfaceHex).cgColor

        terminalView.clipsToBounds = true
        terminalView.wantsLayer = true
        terminalView.layer?.masksToBounds = true
        terminalView.frame = bounds
        terminalView.autoresizingMask = [.width, .height]
        addSubview(terminalView)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override var intrinsicContentSize: NSSize {
        NSSize(width: NSView.noIntrinsicMetric, height: NSView.noIntrinsicMetric)
    }

    override func layout() {
        super.layout()
        terminalView.frame = bounds
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        let localPoint = superview != nil ? convert(point, from: superview) : point
        guard bounds.contains(localPoint) else { return nil }
        return super.hitTest(point)
    }
}

// MARK: - SwiftUI NSViewRepresentable Wrapper

struct EmbeddedTmuxTerminalView: NSViewRepresentable {
    let tmuxSession: String
    let tmuxWindowId: String
    let isWide: Bool
    let reconnectNonce: Int
    var language: AppLanguage = .en
    var autoFocusOnAttach: Bool = true
    var onConnectionStateChanged: ((Bool) -> Void)? = nil
    var onFocusChanged: ((Bool) -> Void)? = nil

    func makeCoordinator() -> Coordinator {
        Coordinator(
            language: language,
            onConnectionStateChanged: onConnectionStateChanged,
            onFocusChanged: onFocusChanged
        )
    }

    func makeNSView(context: Context) -> ClippedTerminalContainerView {
        let initialWidth: CGFloat = isWide ? 600 : 352
        let initialHeight: CGFloat = isWide ? KnottyMetrics.wideTerminalHeight : KnottyMetrics.compactTerminalHeight
        let initialFrame = NSRect(x: 0, y: 0, width: initialWidth, height: initialHeight)
        let terminalView = KnottyTerminalView(frame: initialFrame)
        terminalView.alwaysCaptureScrollWheel = true
        terminalView.autoFocusOnAttach = autoFocusOnAttach
        terminalView.processDelegate = context.coordinator
        terminalView.onFocusChanged = { [weak coordinator = context.coordinator] focused in
            coordinator?.handleFocusChanged(focused)
        }
        let container = ClippedTerminalContainerView(frame: initialFrame, terminalView: terminalView)
        context.coordinator.attach(
            view: terminalView,
            session: tmuxSession,
            windowId: tmuxWindowId,
            reconnectNonce: reconnectNonce
        )
        return container
    }

    func updateNSView(_ nsView: ClippedTerminalContainerView, context: Context) {
        let terminalView = nsView.terminalView
        let coordinator = context.coordinator
        coordinator.language = language
        coordinator.onConnectionStateChanged = onConnectionStateChanged
        coordinator.onFocusChanged = onFocusChanged
        terminalView.autoFocusOnAttach = autoFocusOnAttach

        // Fast no-op exit when target session/window/reconnectNonce are unchanged (zero scroll overhead!).
        guard coordinator.attachedSession != tmuxSession
            || coordinator.attachedWindowId != tmuxWindowId
            || coordinator.attachedNonce != reconnectNonce
        else {
            return
        }

        coordinator.teardown(view: terminalView, intentional: true)
        // Recreate fresh attach only when previous PTY has wound down; if still unwinding,
        // briefly defer so LocalProcess accepts the new fork cleanly.
        if terminalView.process.running || terminalView.process.windingDown {
            let targetSession = tmuxSession
            let targetWindow = tmuxWindowId
            let targetNonce = reconnectNonce
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) { [weak terminalView] in
                guard let terminalView else { return }
                guard !coordinator.isDismantled else { return }
                coordinator.attach(
                    view: terminalView,
                    session: targetSession,
                    windowId: targetWindow,
                    reconnectNonce: targetNonce
                )
            }
        } else {
            coordinator.attach(
                view: terminalView,
                session: tmuxSession,
                windowId: tmuxWindowId,
                reconnectNonce: reconnectNonce
            )
        }
    }

    static func dismantleNSView(_ nsView: ClippedTerminalContainerView, coordinator: Coordinator) {
        let terminalView = nsView.terminalView
        coordinator.isDismantled = true
        terminalView.onFocusChanged = nil
        if terminalView.window?.firstResponder === terminalView {
            terminalView.window?.makeFirstResponder(nil)
        }
        terminalView.processDelegate = nil
        coordinator.teardown(view: terminalView, intentional: true)
    }

    @MainActor
    final class Coordinator: NSObject, LocalProcessTerminalViewDelegate {
        var attachedSession: String?
        var attachedWindowId: String?
        var attachedNonce: Int = -1
        var viewSessionName: String?
        var tmuxPath: String?
        var isDismantled: Bool = false
        var intentionalTeardown: Bool = false
        var language: AppLanguage
        var onConnectionStateChanged: ((Bool) -> Void)?
        var onFocusChanged: ((Bool) -> Void)?

        init(
            language: AppLanguage = .en,
            onConnectionStateChanged: ((Bool) -> Void)?,
            onFocusChanged: ((Bool) -> Void)?
        ) {
            self.language = language
            self.onConnectionStateChanged = onConnectionStateChanged
            self.onFocusChanged = onFocusChanged
        }

        func handleFocusChanged(_ focused: Bool) {
            guard !isDismantled else { return }
            DispatchQueue.main.async { [weak self] in
                guard let self, !self.isDismantled else { return }
                self.onFocusChanged?(focused)
            }
        }

        func attach(
            view: KnottyTerminalView,
            session: String,
            windowId: String,
            reconnectNonce: Int
        ) {
            intentionalTeardown = false
            attachedSession = session
            attachedWindowId = windowId
            attachedNonce = reconnectNonce

            if let info = view.attachToTmuxWindow(session: session, windowId: windowId, language: language) {
                viewSessionName = info.viewSessionName
                tmuxPath = info.tmuxPath
                onConnectionStateChanged?(true)
            } else {
                viewSessionName = nil
                tmuxPath = nil
                onConnectionStateChanged?(false)
            }
        }

        func teardown(view: KnottyTerminalView, intentional: Bool) {
            intentionalTeardown = intentional
            if let sess = viewSessionName {
                let path = tmuxPath
                viewSessionName = nil
                EmbeddedTerminalRegistry.shared.unregisterAndKillAsync(
                    sessionName: sess,
                    fallbackTmuxPath: path
                )
            }
            view.terminate()
        }

        // MARK: - LocalProcessTerminalViewDelegate

        func sizeChanged(source: LocalProcessTerminalView, newCols: Int, newRows: Int) {}

        func setTerminalTitle(source: LocalProcessTerminalView, title: String) {}

        func hostCurrentDirectoryUpdate(source: TerminalView, directory: String?) {}

        func processTerminated(source: TerminalView, exitCode: Int32?) {
            if let sess = viewSessionName {
                let path = tmuxPath
                viewSessionName = nil
                EmbeddedTerminalRegistry.shared.unregisterAndKillAsync(
                    sessionName: sess,
                    fallbackTmuxPath: path
                )
            }
            guard !isDismantled && !intentionalTeardown else { return }
            onConnectionStateChanged?(false)
            let disconnectMsg = L10n.tr(
                "[tmux view disconnected — click Reconnect above or switch to Logs]",
                "[tmux 视图已断开 — 点击上方「重连」或切换至「日志」]",
                lang: language
            )
            source.feed(text: "\r\n\u{1b}[90m\(disconnectMsg)\u{1b}[0m\r\n")
        }

        func processFailedToStart(source: TerminalView, error: LocalProcessError) {
            if let sess = viewSessionName {
                let path = tmuxPath
                viewSessionName = nil
                EmbeddedTerminalRegistry.shared.unregisterAndKillAsync(
                    sessionName: sess,
                    fallbackTmuxPath: path
                )
            }
            guard !isDismantled else { return }
            onConnectionStateChanged?(false)
        }
    }
}
