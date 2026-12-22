import AppKit
import Darwin
import Foundation
import KnottyCore
import SwiftTerm

/// Automated live verification harness invoked via `--verify-terminal`.
/// Spawns an isolated `knotty-swiftterm-test-<pid>` tmux session with three windows (`W0` primary,
/// `W1`, `W2`), opens TWO simultaneous `TaskDetailPanel` windows attached to `W1` and `W2` in the
/// same tmux session group, and verifies:
/// 1. Simultaneous 2-window isolation (Window 1 renders W1's exact VT100 in-place redraw + CJK with
///    zero stale spinner lines; Window 2 simultaneously renders W2's exact marker with zero cross-
///    contamination; primary session `S` stays untouched on `W0`; tmux 3.8a `status=off` &
///    `window-size=latest` applied cleanly on both view sessions).
/// 2. Escape key passthrough on `TaskDetailPanel` (0 closes while terminal focused; 1 close outside).
/// 3. Scroll-wheel & trackpad momentum forwarding to enclosing `NSScrollView` on `TaskDetailPanel`.
/// 4. Independent teardown: closing Window 1 tears down ONLY Window 1's `knotty-view-*` session
///    while Window 2 stays alive and intact!
/// 5. Closing Window 2 leaves zero leaked `knotty-view-*` sessions while all underlying windows
///    `W0`, `W1`, `W2` in `S` stay alive!
@MainActor
enum TerminalSelfTest {
    private final class SpyScrollView: NSScrollView {
        var receivedScrollEvents: [NSEvent] = []

        override func scrollWheel(with event: NSEvent) {
            receivedScrollEvents.append(event)
        }
    }

    private static func makeScrollEvent(
        deltaLines: Int32,
        isContinuous: Bool = false,
        phase: NSEvent.Phase = [],
        momentumPhase: NSEvent.Phase = [],
        modifiers: CGEventFlags = []
    ) throws -> NSEvent {
        guard let cgEvent = CGEvent(
            scrollWheelEvent2Source: nil,
            units: isContinuous ? .pixel : .line,
            wheelCount: 1,
            wheel1: deltaLines,
            wheel2: 0,
            wheel3: 0
        ) else {
            try fail("Failed to synthesize CGEvent scroll wheel event")
        }
        cgEvent.setIntegerValueField(.scrollWheelEventIsContinuous, value: isContinuous ? 1 : 0)
        // CoreGraphics scroll/momentum phase enums use different bit values than `NSEvent.Phase`!
        let cgPhase: Int64 = {
            if phase.contains(.began) { return 1 }
            if phase.contains(.changed) { return 2 }
            if phase.contains(.ended) { return 4 }
            if phase.contains(.cancelled) { return 8 }
            if phase.contains(.mayBegin) { return 128 }
            return 0
        }()
        let cgMomentum: Int64 = {
            if momentumPhase.contains(.began) { return 1 }
            if momentumPhase.contains(.changed) { return 2 }
            if momentumPhase.contains(.ended) { return 3 }
            return 0
        }()
        cgEvent.setIntegerValueField(.scrollWheelEventScrollPhase, value: cgPhase)
        cgEvent.setIntegerValueField(.scrollWheelEventMomentumPhase, value: cgMomentum)
        cgEvent.flags = modifiers
        guard let nsEvent = NSEvent(cgEvent: cgEvent) else {
            try fail("Failed to wrap CGEvent into NSEvent")
        }
        guard nsEvent.phase == phase && nsEvent.momentumPhase == momentumPhase else {
            try fail("Synthetic NSEvent phase mismatch: got phase=\(nsEvent.phase.rawValue) momentum=\(nsEvent.momentumPhase.rawValue), expected phase=\(phase.rawValue) momentum=\(momentumPhase.rawValue)")
        }
        return nsEvent
    }

    private static func runCommand(_ executable: String, args: [String]) -> (status: Int32, stdout: String, stderr: String) {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: executable)
        proc.arguments = args
        var env = ProcessInfo.processInfo.environment
        env.removeValue(forKey: "TMUX")
        env.removeValue(forKey: "TMUX_PANE")
        proc.environment = env

        let outPipe = Pipe()
        let errPipe = Pipe()
        proc.standardOutput = outPipe
        proc.standardError = errPipe

        do {
            try proc.run()
            proc.waitUntilExit()
        } catch {
            return (-1, "", error.localizedDescription)
        }

        let out = String(data: outPipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
        let err = String(data: errPipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
        return (proc.terminationStatus, out, err)
    }

    private static func fail(_ message: String) throws -> Never {
        throw NSError(
            domain: "KnottyTerminalSelfTest",
            code: 1,
            userInfo: [NSLocalizedDescriptionKey: message]
        )
    }

    static func runLiveVerification() throws {
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)

        guard let tmuxPath = TmuxAttachHelper.resolveTmuxPath() else {
            try fail("tmux binary not found on host")
        }

        let testSession = "knotty-swiftterm-test-\(getpid())"
        let exactTestSession = "=\(testSession)"
        defer {
            EmbeddedTerminalRegistry.shared.cleanupAllSynchronously()
            _ = runCommand(tmuxPath, args: ["kill-session", "-t", exactTestSession])
        }

        // 1. Spawn isolated tmux session with W0 (primary anchor), W1 (in-place ANSI TUI redraw + CJK),
        //    and W2 (second independent task window), keeping primary session `=S:` pinned on W0.
        let primaryScript = """
        printf '\\033[2J\\033[HPRIMARY-SESSION-W0-ANCHOR\\n'
        sleep 45
        """
        let createRes = runCommand(
            tmuxPath,
            args: ["new-session", "-d", "-s", testSession, "-n", "primary-w0", "/bin/sh", "-lc", primaryScript]
        )
        guard createRes.status == 0 else {
            try fail("Failed to create isolated tmux session \(testSession): \(createRes.stderr)")
        }

        let win0Res = runCommand(tmuxPath, args: ["display-message", "-p", "-t", "\(exactTestSession):", "#{window_id} #{window_index}"])
        let win0Parts = win0Res.stdout.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: " ")
        guard win0Res.status == 0, win0Parts.count == 2 else {
            try fail("Failed to resolve W0 in \(testSession): \(win0Res.stderr)")
        }
        let window0Id = String(win0Parts[0])
        let window0Idx = String(win0Parts[1])

        let win1Script = """
        printf '\\033[2J\\033[H\\033[1;34mWINDOW-ONE-MARKER · 分析一下这个项目架构\\033[0m\\n'
        for s in 55 56 57 58; do
          printf '\\r\\033[36m• Inspecting project architecture components (%ss • esc to interrupt)\\033[K' "$s"
          sleep 0.12
        done
        sleep 45
        """
        let newWin1Res = runCommand(
            tmuxPath,
            args: [
                "new-window", "-d", "-P", "-F", "#{window_id}",
                "-t", "\(exactTestSession):",
                "-n", "codex-win1",
                "/bin/sh", "-lc", win1Script,
            ]
        )
        let window1Id = newWin1Res.stdout.trimmingCharacters(in: .whitespacesAndNewlines)
        guard newWin1Res.status == 0, !window1Id.isEmpty, window1Id != window0Id else {
            try fail("Failed to create W1 in \(testSession): \(newWin1Res.stderr)")
        }

        let win2Script = """
        printf '\\033[2J\\033[H\\033[1;32mWINDOW-TWO-TARGET-MARKER · 窗口二独立终端输出\\033[0m\\n'
        sleep 45
        """
        let newWin2Res = runCommand(
            tmuxPath,
            args: [
                "new-window", "-d", "-P", "-F", "#{window_id}",
                "-t", "\(exactTestSession):",
                "-n", "agy-win2",
                "/bin/sh", "-lc", win2Script,
            ]
        )
        let window2Id = newWin2Res.stdout.trimmingCharacters(in: .whitespacesAndNewlines)
        guard newWin2Res.status == 0, !window2Id.isEmpty, window2Id != window0Id, window2Id != window1Id else {
            try fail("Failed to create W2 in \(testSession): \(newWin2Res.stderr)")
        }

        // Pin primary session explicitly to W0 before opening both independent task windows
        _ = runCommand(tmuxPath, args: ["select-window", "-t", "\(exactTestSession):\(window0Idx)"])
        let prePrimaryActive = runCommand(
            tmuxPath,
            args: ["display-message", "-p", "-t", "\(exactTestSession):", "#{window_id}"]
        ).stdout.trimmingCharacters(in: .whitespacesAndNewlines)
        guard prePrimaryActive == window0Id else {
            try fail("Expected primary session \(testSession) pinned to W0 (\(window0Id)), got \(prePrimaryActive)")
        }
        print("[verify-terminal] Created isolated tmux session \(testSession) with W0=\(window0Id), W1=\(window1Id), W2=\(window2Id)")

        // 2. Open TWO simultaneous real TaskDetailPanel windows (panel1 -> W1, panel2 -> W2)
        let panel1 = TaskDetailPanel(
            contentRect: NSRect(x: -14000, y: -14000, width: 680, height: 580),
            title: "Task Window 1"
        )
        let panel2 = TaskDetailPanel(
            contentRect: NSRect(x: -13280, y: -14028, width: 680, height: 580),
            title: "Task Window 2"
        )
        defer {
            panel1.contentView = nil
            panel1.close()
            panel2.contentView = nil
            panel2.close()
        }

        let term1 = KnottyTerminalView(frame: NSRect(x: 0, y: 0, width: 640, height: 380))
        let term2 = KnottyTerminalView(frame: NSRect(x: 0, y: 0, width: 640, height: 380))
        panel1.contentView = term1
        panel2.contentView = term2
        panel1.layoutIfNeeded()
        panel2.layoutIfNeeded()

        guard let attach1 = term1.attachToTmuxWindow(session: testSession, windowId: window1Id) else {
            try fail("TaskDetailPanel 1 failed to attach to \(testSession):\(window1Id)")
        }
        guard let attach2 = term2.attachToTmuxWindow(session: testSession, windowId: window2Id) else {
            try fail("TaskDetailPanel 2 failed to attach to \(testSession):\(window2Id)")
        }
        let viewSession1 = attach1.viewSessionName
        let viewSession2 = attach2.viewSessionName
        let exactView1 = "=\(viewSession1)"
        let exactView2 = "=\(viewSession2)"
        print("[verify-terminal] Opened 2 simultaneous TaskDetailPanels: \(viewSession1)->\(window1Id) & \(viewSession2)->\(window2Id)")

        // 3. Pump RunLoop until BOTH Window 1 (58s in-place redraw + CJK) and Window 2 render simultaneously
        let deadline = Date().addingTimeInterval(7.0)
        var buf1 = ""
        var buf2 = ""
        var sawBothViewSessions = false

        while Date() < deadline {
            RunLoop.main.run(until: Date().addingTimeInterval(0.1))
            if !sawBothViewSessions {
                let sessSet = Set(
                    runCommand(tmuxPath, args: ["list-sessions", "-F", "#{session_name}"])
                        .stdout.split(separator: "\n").map(String.init)
                )
                if sessSet.contains(viewSession1) && sessSet.contains(viewSession2) {
                    sawBothViewSessions = true
                }
            }
            buf1 = String(data: term1.getBufferAsData(kind: .active, encoding: .utf8), encoding: .utf8) ?? ""
            buf2 = String(data: term2.getBufferAsData(kind: .active, encoding: .utf8), encoding: .utf8) ?? ""

            let win1Ready = buf1.contains("WINDOW-ONE-MARKER")
                && buf1.contains("分析一下")
                && buf1.contains("58s • esc to interrupt")
            let win2Ready = buf2.contains("WINDOW-TWO-TARGET-MARKER")
                && buf2.contains("窗口二独立终端输出")
            if sawBothViewSessions && win1Ready && win2Ready {
                break
            }
        }

        guard sawBothViewSessions else {
            try fail("Expected both simultaneous grouped view sessions \(viewSession1) and \(viewSession2) in tmux list-sessions")
        }
        guard buf1.contains("WINDOW-ONE-MARKER") && buf1.contains("58s • esc to interrupt") && buf1.contains("分析一下") else {
            try fail("Window 1 did not render exact W1 VT100+CJK content; got:\n\(buf1)")
        }
        if buf1.contains("55s") || buf1.contains("56s") || buf1.contains("57s") {
            try fail("Window 1 showed duplicate stale spinner frames (in-place ANSI redraw failed)!\n\(buf1)")
        }
        if buf1.contains("WINDOW-TWO-TARGET-MARKER") || buf1.contains("PRIMARY-SESSION-W0") {
            try fail("Window 1 cross-contaminated with W2/W0 content!\n\(buf1)")
        }
        guard buf2.contains("WINDOW-TWO-TARGET-MARKER") && buf2.contains("窗口二独立终端输出") else {
            try fail("Window 2 did not render exact W2 content; got:\n\(buf2)")
        }
        if buf2.contains("WINDOW-ONE-MARKER") || buf2.contains("PRIMARY-SESSION-W0") {
            try fail("Window 2 cross-contaminated with W1/W0 content!\n\(buf2)")
        }

        // Verify primary session `=S:` stayed untouched on W0!
        let postPrimaryActive = runCommand(
            tmuxPath,
            args: ["display-message", "-p", "-t", "\(exactTestSession):", "#{window_id}"]
        ).stdout.trimmingCharacters(in: .whitespacesAndNewlines)
        guard postPrimaryActive == window0Id else {
            try fail("Cross-session hijacking! Primary session \(testSession) switched from W0 (\(window0Id)) to \(postPrimaryActive)!")
        }

        // Verify tmux 3.8a options (`status=off`, `window-size=latest`) & active window IDs on BOTH view sessions
        for (exactView, expectedWin) in [(exactView1, window1Id), (exactView2, window2Id)] {
            let activeWin = runCommand(
                tmuxPath,
                args: ["display-message", "-p", "-t", "\(exactView):", "#{window_id}"]
            ).stdout.trimmingCharacters(in: .whitespacesAndNewlines)
            guard activeWin == expectedWin else {
                try fail("Grouped view \(exactView) active window mismatch: expected \(expectedWin), got \(activeWin)")
            }

            let statusOpt = runCommand(
                tmuxPath,
                args: ["show-options", "-t", "\(exactView):", "-v", "status"]
            ).stdout.trimmingCharacters(in: .whitespacesAndNewlines)
            guard statusOpt == "off" else {
                try fail("Expected \(exactView) status=off, got '\(statusOpt)'")
            }

            let winSizeOpt = runCommand(
                tmuxPath,
                args: ["show-options", "-w", "-t", "\(exactView):", "-v", "window-size"]
            ).stdout.trimmingCharacters(in: .whitespacesAndNewlines)
            guard winSizeOpt == "latest" else {
                try fail("Expected \(exactView) window-size=latest, got '\(winSizeOpt)'")
            }
        }
        print("[verify-terminal] PASS 1/8: 2 simultaneous TaskDetailPanel windows isolated (W1 VT100+CJK & W2 rendered concurrently, primary S untouched on W0, status=off & window-size=latest!)")

        // 4. Verify Escape key passthrough & ⌘W close shortcut while terminal is focused
        var escapeCloseCount = 0
        var cmdWCloseCount = 0
        panel1.onEscapePressed = {
            escapeCloseCount += 1
            return true
        }
        panel1.onCloseRequested = {
            cmdWCloseCount += 1
        }

        guard let escEvent = NSEvent.keyEvent(
            with: .keyDown,
            location: .zero,
            modifierFlags: [],
            timestamp: ProcessInfo.processInfo.systemUptime,
            windowNumber: panel1.windowNumber,
            context: nil,
            characters: "\u{1b}",
            charactersIgnoringModifiers: "\u{1b}",
            isARepeat: false,
            keyCode: 53
        ) else {
            try fail("Failed to synthesize Escape NSEvent")
        }
        guard let cmdWEvent = NSEvent.keyEvent(
            with: .keyDown,
            location: .zero,
            modifierFlags: [.command],
            timestamp: ProcessInfo.processInfo.systemUptime,
            windowNumber: panel1.windowNumber,
            context: nil,
            characters: "w",
            charactersIgnoringModifiers: "w",
            isARepeat: false,
            keyCode: 13
        ) else {
            try fail("Failed to synthesize Cmd+W NSEvent")
        }

        guard panel1.makeFirstResponder(term1) else {
            try fail("KnottyTerminalView inside TaskDetailPanel refused to become firstResponder")
        }
        panel1.sendEvent(escEvent)
        panel1.cancelOperation(nil)
        guard escapeCloseCount == 0 else {
            try fail("Escape pressed while terminal focused inside TaskDetailPanel closed window (\(escapeCloseCount)x)!")
        }

        // ⌘W MUST close the window cleanly EVEN WHILE SwiftTerm is focused!
        panel1.sendEvent(cmdWEvent)
        guard cmdWCloseCount == 1 else {
            try fail("Cmd+W pressed while terminal focused did NOT trigger performClose (count=\(cmdWCloseCount))")
        }

        panel1.makeFirstResponder(nil)
        panel1.sendEvent(escEvent)
        guard escapeCloseCount == 1 else {
            try fail("Escape pressed outside terminal inside TaskDetailPanel failed to trigger close (count=\(escapeCloseCount))")
        }
        print("[verify-terminal] PASS 2/8: TaskDetailPanel Esc passthrough & Cmd+W while terminal focused verified!")

        // 5. Verify Independent Window 1 Teardown leaves Window 2 ALIVE & INTACT!
        EmbeddedTerminalRegistry.shared.unregisterAndKillAsync(sessionName: viewSession1, fallbackTmuxPath: tmuxPath)
        term1.terminate()
        panel1.contentView = nil
        RunLoop.main.run(until: Date().addingTimeInterval(0.45))

        let midSessions = Set(
            runCommand(tmuxPath, args: ["list-sessions", "-F", "#{session_name}"])
                .stdout.split(separator: "\n").map(String.init)
        )
        if midSessions.contains(viewSession1) {
            try fail("Window 1 grouped view \(viewSession1) leaked after closing Window 1!")
        }
        guard midSessions.contains(viewSession2) else {
            try fail("Closing Window 1 killed Window 2's grouped view \(viewSession2)!")
        }
        guard midSessions.contains(testSession) else {
            try fail("Closing Window 1 killed primary session \(testSession)!")
        }

        let win2StillActive = runCommand(
            tmuxPath,
            args: ["display-message", "-p", "-t", "\(exactView2):", "#{window_id}"]
        ).stdout.trimmingCharacters(in: .whitespacesAndNewlines)
        guard win2StillActive == window2Id else {
            try fail("Window 2 lost its active window after Window 1 closed: expected \(window2Id), got \(win2StillActive)")
        }
        let win2AfterBuf = String(data: term2.getBufferAsData(kind: .active, encoding: .utf8), encoding: .utf8) ?? ""
        guard win2AfterBuf.contains("WINDOW-TWO-TARGET-MARKER") else {
            try fail("Window 2 terminal buffer corrupted after Window 1 closed")
        }
        print("[verify-terminal] PASS 3/8: Closing Window 1 tore down ONLY \(viewSession1) while Window 2 (\(viewSession2)) stayed 100% alive!")

        // 6. Verify Always-Active Terminal (immediate scroll without click-to-activate gate + auto-focus)
        let spyScrollView = SpyScrollView(frame: NSRect(x: 0, y: 0, width: 640, height: 380))
        let scrollTerm = KnottyTerminalView(frame: NSRect(x: 0, y: 0, width: 600, height: 340))
        scrollTerm.autoFocusOnAttach = false
        spyScrollView.documentView = scrollTerm
        panel1.contentView = spyScrollView
        panel1.layoutIfNeeded()

        guard scrollTerm.alwaysCaptureScrollWheel == true else {
            try fail("Expected KnottyTerminalView.alwaysCaptureScrollWheel == true in standalone TaskDetailPanel")
        }

        // Even when NOT yet clicked/focused, scroll wheel & trackpad events go straight to SwiftTerm!
        panel1.makeFirstResponder(nil)
        let discreteWheel = try makeScrollEvent(deltaLines: -3, isContinuous: false)
        let tpBegan = try makeScrollEvent(deltaLines: -12, isContinuous: true, phase: .began)
        let tpChanged = try makeScrollEvent(deltaLines: -16, isContinuous: true, phase: .changed)
        let tpEnded = try makeScrollEvent(deltaLines: 0, isContinuous: true, phase: .ended)
        let tpMomentum = try makeScrollEvent(deltaLines: -10, isContinuous: true, momentumPhase: .changed)
        for ev in [discreteWheel, tpBegan, tpChanged, tpEnded, tpMomentum] {
            guard !panel1.interceptTerminalScrollWheelIfNeeded(ev, hitView: scrollTerm) else {
                try fail("Standalone always-active terminal should capture scroll events directly without click-to-activate!")
            }
        }
        guard spyScrollView.receivedScrollEvents.isEmpty else {
            try fail("Expected 0 events diverted away from standalone terminal; got \(spyScrollView.receivedScrollEvents.count)")
        }

        // Auto-focus activates embedded terminal by default while respecting active text inputs (Steer)
        guard panel1.focusEmbeddedTerminalIfAvailable(preserveTextInput: true),
              panel1.firstResponder === scrollTerm
        else {
            try fail("TaskDetailPanel.focusEmbeddedTerminalIfAvailable() failed to auto-focus embedded KnottyTerminalView")
        }

        let steerField = NSTextField(frame: NSRect(x: 0, y: 0, width: 200, height: 24))
        spyScrollView.addSubview(steerField)
        if panel1.makeFirstResponder(steerField) {
            let stoleFocus = panel1.focusEmbeddedTerminalIfAvailable(preserveTextInput: true)
            guard !stoleFocus else {
                try fail("focusEmbeddedTerminalIfAvailable(preserveTextInput: true) stole focus from active text input!")
            }
        }
        print("[verify-terminal] PASS 4/8: Always-active terminal verified (immediate scroll without click gate + auto-focus preserving text inputs!)")

        // 7. Close Window 2 and verify ZERO leftover grouped view sessions while W0, W1, W2 all stay alive in S
        EmbeddedTerminalRegistry.shared.unregisterAndKillAsync(sessionName: viewSession2, fallbackTmuxPath: tmuxPath)
        term2.terminate()
        panel2.contentView = nil
        RunLoop.main.run(until: Date().addingTimeInterval(0.45))

        let finalSessions = Set(
            runCommand(tmuxPath, args: ["list-sessions", "-F", "#{session_name}"])
                .stdout.split(separator: "\n").map(String.init)
        )
        if finalSessions.contains(viewSession1) || finalSessions.contains(viewSession2) {
            try fail("Leftover grouped view session detected after closing both task windows!")
        }
        let finalWindows = Set(
            runCommand(tmuxPath, args: ["list-windows", "-t", exactTestSession, "-F", "#{window_id}"])
                .stdout.split(separator: "\n").map(String.init)
        )
        guard finalWindows.contains(window0Id) && finalWindows.contains(window1Id) && finalWindows.contains(window2Id) else {
            try fail("Expected W0, W1, W2 to remain alive in \(testSession); got \(finalWindows)")
        }
        print("[verify-terminal] PASS 5/8: Zero leftover knotty-view-* sessions after closing both windows while W0/W1/W2 stayed alive!")

        // 8. Live AppKit Full-Header Window Drag Hit-Test Verification across TaskDetailPanel,
        //    WorkspacePanel, and CreateTaskPanel!
        try verifyFullHeaderWindowDragging()
        print("[verify-terminal] PASS 6/8: Live AppKit full-header window drag hit-test verified across TaskDetailPanel (title+metadata drag, all header buttons excluded, resize edge preserved), WorkspacePanel, and CreateTaskPanel!")

        // 9. Real NSWindow + Dock/Windows-Menu Eligibility + Cmd+~ (`AppWindowCycler`) Verification!
        try verifyNativeWindowClassAndCycling()
        print("[verify-terminal] PASS 7/8: Real NSWindow Dock/Window-menu flags & Cmd+~ AppWindowCycler verified (TaskDetail/Workspace/Create included, FloatingKnotPanel excluded)!")

        // 10. Strict ClippedTerminalContainerView bounds, hidden NSTitlebarContainerView (upper+lower × Close
        //     routing cleanly to contentView), FirstMouseHostingView, and orphan mouseDragged guard!
        try verifyCloseButtonHitTestingAndTerminalClipping()
        print("[verify-terminal] PASS 8/8: ClippedTerminalContainerView bounds, hidden NSTitlebarContainerView (upper y=16 & lower y=36 × Close routing to contentView), FirstMouseHostingView, and orphan mouseDragged guard verified!")
    }

    private static func makeMouseEvent(
        type: NSEvent.EventType,
        topLeftPoint: CGPoint,
        in window: NSWindow
    ) throws -> NSEvent {
        guard let contentView = window.contentView else {
            try fail("Window has no contentView for synthetic \(type)")
        }
        let localInContent = contentView.isFlipped
            ? topLeftPoint
            : CGPoint(x: topLeftPoint.x, y: contentView.bounds.height - topLeftPoint.y)
        let locInWindow = contentView.convert(localInContent, to: nil)
        guard let event = NSEvent.mouseEvent(
            with: type,
            location: locInWindow,
            modifierFlags: [],
            timestamp: ProcessInfo.processInfo.systemUptime,
            windowNumber: window.windowNumber,
            context: nil,
            eventNumber: 1,
            clickCount: 1,
            pressure: 1.0
        ) else {
            try fail("Failed to synthesize \(type) NSEvent")
        }
        return event
    }

    private static func makeLeftMouseDownEvent(
        topLeftPoint: CGPoint,
        in window: NSWindow
    ) throws -> NSEvent {
        try makeMouseEvent(type: .leftMouseDown, topLeftPoint: topLeftPoint, in: window)
    }

    private static func pumpSwiftUILayout(for window: NSWindow, duration: TimeInterval = 0.25) {
        window.layoutIfNeeded()
        window.contentView?.layoutSubtreeIfNeeded()
        let deadline = Date().addingTimeInterval(duration)
        while Date() < deadline {
            RunLoop.main.run(until: Date().addingTimeInterval(0.03))
            window.layoutIfNeeded()
            window.contentView?.layoutSubtreeIfNeeded()
        }
    }

    private static func verifyFullHeaderWindowDragging() throws {
        let store = KnottyStore(autoStartDaemon: false)
        let uiState = KnottyUIState()
        uiState.isSnapshotMode = true

        // Prepare a realistic multi-line high-priority running task with workingDir + tmux badge
        guard var task = store.tasks.first else {
            try fail("Demo store had no tasks for header drag verification")
        }
        task.title = "Audit full-stack multi-window architecture and verify full-header drag hit-testing"
        task.status = .inProgress
        task.priority = .high
        task.workingDir = "/Users/demo/workspace/acme-api"
        task.agentTarget = .cli(profileId: "antigravity")
        task.agentOptions = AgentLaunchOptions(model: "gemini-2.5-pro", effort: "xhigh", workflow: "/swarm")
        let mockRun = AgentRun(
            id: "drag-test-run",
            taskId: task.id,
            targetKind: .cli,
            targetId: "antigravity",
            workingDir: "/Users/demo/workspace/acme-api",
            pid: 99999,
            status: .running,
            startedAt: task.createdAt,
            tmuxSession: "knotty",
            tmuxWindowId: "@99",
            tmuxWindowName: "agy-drag-test",
            tmuxPaneId: "%99"
        )
        store.applySnapshotOverridesForPreview(task: task, run: mockRun, logs: [])

        // A. TaskDetailPanel live SwiftUI layout & hit-testing
        let taskCtrl = TaskDetailPanelController(
            taskId: task.id,
            initialTitle: task.title,
            initialFrame: NSRect(x: -14000, y: -14000, width: 680, height: 580),
            store: store,
            uiState: uiState
        )
        defer { taskCtrl.closeWindow() }

        let taskPanel = taskCtrl.panel
        pumpSwiftUILayout(for: taskPanel, duration: 0.35)

        let headerRect = taskPanel.headerDragRect
        let excludedRects = taskPanel.excludedHeaderControlRects
        guard headerRect.width >= 600, headerRect.height >= 60 else {
            try fail("TaskDetailPanel headerDragRect not populated properly (expected >=600x60, got \(headerRect))")
        }
        guard excludedRects.count >= 4 else {
            try fail("Expected >=4 excluded header control rects on TaskDetailPanel (status, dir, tmux, pin/close), got \(excludedRects.count): \(excludedRects)")
        }

        var taskDragCount = 0
        taskPanel.onPerformWindowDrag = { _ in
            taskDragCount += 1
        }

        // 1. Click right on the 2-line Title center -> MUST initiate window drag!
        let titleCenter = CGPoint(x: headerRect.midX, y: headerRect.minY + 26)
        taskPanel.sendEvent(try makeLeftMouseDownEvent(topLeftPoint: titleCenter, in: taskPanel))
        guard taskDragCount == 1 else {
            try fail("Clicking TaskDetailPanel title center \(titleCenter) did NOT trigger window drag (headerRect=\(headerRect), excluded=\(excludedRects))")
        }

        // 2. Click on trailing metadata strip empty space -> MUST initiate window drag!
        let metaTrailing = CGPoint(x: headerRect.maxX - 110, y: headerRect.maxY - 14)
        taskPanel.sendEvent(try makeLeftMouseDownEvent(topLeftPoint: metaTrailing, in: taskPanel))
        guard taskDragCount == 2 else {
            try fail("Clicking TaskDetailPanel metadata strip \(metaTrailing) did NOT trigger window drag (headerRect=\(headerRect), excluded=\(excludedRects))")
        }

        // 3. Click center of EVERY excluded header control (Status, Dir, tmux, Pin/Close) -> MUST NOT drag!
        for (idx, ctrlRect) in excludedRects.enumerated() {
            let center = CGPoint(x: ctrlRect.midX, y: ctrlRect.midY)
            taskPanel.sendEvent(try makeLeftMouseDownEvent(topLeftPoint: center, in: taskPanel))
            guard taskDragCount == 2 else {
                try fail("Clicking excluded header control #\(idx) at \(center) (rect=\(ctrlRect)) erroneously triggered window drag!")
            }
        }

        // 4. Click inside 5pt top resize border -> MUST NOT drag (preserves native macOS resize)!
        taskPanel.sendEvent(try makeLeftMouseDownEvent(topLeftPoint: CGPoint(x: headerRect.midX, y: 2), in: taskPanel))
        guard taskDragCount == 2 else {
            try fail("Clicking inside top 5pt resize border on TaskDetailPanel erroneously triggered window drag!")
        }

        // 5. Click below header body -> MUST NOT drag!
        taskPanel.sendEvent(try makeLeftMouseDownEvent(topLeftPoint: CGPoint(x: headerRect.midX, y: headerRect.maxY + 40), in: taskPanel))
        guard taskDragCount == 2 else {
            try fail("Clicking below TaskDetailPanel header erroneously triggered window drag!")
        }

        // B. WorkspacePanel (Compact Task Hub) live SwiftUI layout & hit-testing
        let wsCtrl = WorkspacePanelController(store: store, uiState: uiState)
        defer { wsCtrl.close() }
        wsCtrl.panel.setFrameOrigin(NSPoint(x: -14000, y: -14000))
        pumpSwiftUILayout(for: wsCtrl.panel, duration: 0.30)

        let wsHeader = wsCtrl.panel.headerDragRect
        let wsExcluded = wsCtrl.panel.excludedHeaderControlRects
        guard wsHeader.width >= 380, wsHeader.height >= 40, !wsExcluded.isEmpty else {
            try fail("WorkspacePanel header drag geometry not populated: header=\(wsHeader), excluded=\(wsExcluded)")
        }
        var wsDragCount = 0
        wsCtrl.panel.onPerformWindowDrag = { _ in wsDragCount += 1 }

        // Click over "Knotty" brand area -> MUST drag
        wsCtrl.panel.sendEvent(try makeLeftMouseDownEvent(topLeftPoint: CGPoint(x: 68, y: wsHeader.midY), in: wsCtrl.panel))
        guard wsDragCount == 1 else {
            try fail("Clicking WorkspacePanel header brand area did NOT trigger drag (header=\(wsHeader), excluded=\(wsExcluded))")
        }
        // Click over right action buttons -> MUST NOT drag
        for ctrlRect in wsExcluded {
            wsCtrl.panel.sendEvent(try makeLeftMouseDownEvent(topLeftPoint: CGPoint(x: ctrlRect.midX, y: ctrlRect.midY), in: wsCtrl.panel))
        }
        guard wsDragCount == 1 else {
            try fail("Clicking WorkspacePanel header buttons erroneously triggered drag!")
        }

        // C. CreateTaskPanel (Standalone New Task Composer, non-resizable -> resizeEdgeInset: 0)
        let createCtrl = CreateTaskPanelController(store: store, uiState: uiState)
        defer { createCtrl.close() }
        createCtrl.panel.setFrameOrigin(NSPoint(x: -14000, y: -14000))
        pumpSwiftUILayout(for: createCtrl.panel, duration: 0.30)

        let createHeader = createCtrl.panel.headerDragRect
        let createExcluded = createCtrl.panel.excludedHeaderControlRects
        guard createHeader.width >= 500, createHeader.height >= 40, !createExcluded.isEmpty else {
            try fail("CreateTaskPanel header drag geometry not populated: header=\(createHeader), excluded=\(createExcluded)")
        }
        var createDragCount = 0
        createCtrl.panel.onPerformWindowDrag = { _ in createDragCount += 1 }

        // Click over "新建任务" title & even top edge (y=2pt, non-resizable) -> MUST drag!
        createCtrl.panel.sendEvent(try makeLeftMouseDownEvent(topLeftPoint: CGPoint(x: 90, y: createHeader.midY), in: createCtrl.panel))
        createCtrl.panel.sendEvent(try makeLeftMouseDownEvent(topLeftPoint: CGPoint(x: createHeader.midX, y: 2), in: createCtrl.panel))
        guard createDragCount == 2 else {
            try fail("Clicking CreateTaskPanel header did NOT trigger drag (count=\(createDragCount), header=\(createHeader))")
        }
        // Click over Pin/Close buttons -> MUST NOT drag
        for ctrlRect in createExcluded {
            createCtrl.panel.sendEvent(try makeLeftMouseDownEvent(topLeftPoint: CGPoint(x: ctrlRect.midX, y: ctrlRect.midY), in: createCtrl.panel))
        }
        guard createDragCount == 2 else {
            try fail("Clicking CreateTaskPanel Pin/Close buttons erroneously triggered drag!")
        }

        print("[verify-terminal] Header drag details: TaskDetail=\(Int(headerRect.width))x\(Int(headerRect.height))pt (\(excludedRects.count) controls excluded), Hub=\(Int(wsHeader.width))x\(Int(wsHeader.height))pt, Composer=\(Int(createHeader.width))x\(Int(createHeader.height))pt")
    }

    private static func verifyNativeWindowClassAndCycling() throws {
        let taskWinA = TaskDetailPanel(contentRect: NSRect(x: -14000, y: -14000, width: 680, height: 580), title: "Task A")
        let taskWinB = TaskDetailPanel(contentRect: NSRect(x: -13300, y: -14000, width: 680, height: 580), title: "Task B")
        let hubWin = WorkspacePanel(contentRect: NSRect(x: -12600, y: -14000, width: 460, height: 600))
        let createWin = CreateTaskPanel(contentRect: NSRect(x: -12000, y: -14000, width: 580, height: 468))
        let cordPanel = FloatingKnotPanel(contentRect: NSRect(x: -11400, y: -14000, width: 320, height: 420))
        defer {
            for win in [taskWinA, taskWinB, hubWin, createWin, cordPanel] as [NSWindow] {
                win.orderOut(nil)
                win.close()
            }
        }

        // 1. Verify TaskDetailPanel, WorkspacePanel, CreateTaskPanel are real NSWindows (NOT NSPanel)
        //    with Windows-menu participation enabled and no `.ignoresCycle`.
        for regularWin in [taskWinA, taskWinB, hubWin, createWin] as [NSWindow] {
            if regularWin is NSPanel {
                try fail("\(type(of: regularWin)) should be a regular NSWindow (not NSPanel) for Dock & Cmd+~ support!")
            }
            guard !regularWin.isExcludedFromWindowsMenu else {
                try fail("\(type(of: regularWin)) must have isExcludedFromWindowsMenu == false")
            }
            guard !regularWin.collectionBehavior.contains(.ignoresCycle) else {
                try fail("\(type(of: regularWin)) must NOT have .ignoresCycle in collectionBehavior")
            }
        }

        // 2. Verify FloatingKnotPanel stays NSPanel excluded from Windows menu & Cmd+~ cycle!
        guard cordPanel.isExcludedFromWindowsMenu,
              cordPanel.collectionBehavior.contains(.ignoresCycle)
        else {
            try fail("FloatingKnotPanel must remain excluded from Windows menu and Cmd+~ cycle!")
        }

        // 3. Order windows offscreen so isVisible == true, then verify AppWindowCycler includes
        //    Task A, Task B, Hub, Composer and strictly excludes FloatingKnotPanel!
        taskWinA.orderFront(nil)
        taskWinB.orderFront(nil)
        hubWin.orderFront(nil)
        cordPanel.orderFrontRegardless()

        let allPool: [NSWindow] = [taskWinA, taskWinB, hubWin, createWin, cordPanel]
        let cyclable = AppWindowCycler.cyclableWindows(from: allPool)
        guard cyclable.count == 3,
              cyclable.contains(where: { $0 === taskWinA }),
              cyclable.contains(where: { $0 === taskWinB }),
              cyclable.contains(where: { $0 === hubWin }),
              !cyclable.contains(where: { $0 === cordPanel }),
              !cyclable.contains(where: { $0 === createWin })
        else {
            try fail("AppWindowCycler.cyclableWindows mismatch: got \(cyclable.map(\.title))")
        }

        // 4. Verify forward & reverse wrap cycling cleanly through all 3 visible windows
        let first = cyclable[0]
        let second = cyclable[1]
        let third = cyclable[2]

        guard AppWindowCycler.cycleVisibleWindows(reverse: false, from: allPool, currentKey: first) === second,
              AppWindowCycler.cycleVisibleWindows(reverse: false, from: allPool, currentKey: second) === third,
              AppWindowCycler.cycleVisibleWindows(reverse: false, from: allPool, currentKey: third) === first,
              AppWindowCycler.cycleVisibleWindows(reverse: true, from: allPool, currentKey: first) === third
        else {
            try fail("AppWindowCycler forward/reverse cycling did not wrap cleanly across [\(first.title), \(second.title), \(third.title)]")
        }

        // 5. Verify WindowShortcutHandler intercepts Cmd+` (keyCode 50) even when SwiftTerm is firstResponder!
        let term = KnottyTerminalView(frame: NSRect(x: 0, y: 0, width: 600, height: 300))
        term.autoFocusOnAttach = false
        taskWinA.contentView = term
        _ = taskWinA.makeFirstResponder(term)
        guard let cmdGrave = NSEvent.keyEvent(
            with: .keyDown,
            location: .zero,
            modifierFlags: [.command],
            timestamp: ProcessInfo.processInfo.systemUptime,
            windowNumber: taskWinA.windowNumber,
            context: nil,
            characters: "`",
            charactersIgnoringModifiers: "`",
            isARepeat: false,
            keyCode: WindowShortcutHandler.graveTildeKeyCode
        ) else {
            try fail("Failed to synthesize Cmd+` NSEvent")
        }
        guard WindowShortcutHandler.handleKeyDownIfNeeded(window: taskWinA, event: cmdGrave) else {
            try fail("WindowShortcutHandler failed to intercept Cmd+` while SwiftTerm was focused!")
        }
    }

    private static func verifyCloseButtonHitTestingAndTerminalClipping() throws {
        // 1. Verify ClippedTerminalContainerView strictly clips KnottyTerminalView & rejects outside hitTest
        let hostWindow = TaskDetailPanel(
            contentRect: NSRect(x: -14000, y: -14000, width: 680, height: 580),
            title: "Clipping Verification"
        )
        defer {
            hostWindow.contentView = nil
            hostWindow.orderOut(nil)
            hostWindow.close()
        }

        let rootContainer = NSView(frame: NSRect(x: 0, y: 0, width: 680, height: 580))
        let innerTerminal = KnottyTerminalView(frame: NSRect(x: 0, y: 0, width: 640, height: 320))
        innerTerminal.autoFocusOnAttach = false
        let clippedBox = ClippedTerminalContainerView(
            frame: NSRect(x: 20, y: 40, width: 640, height: 320),
            terminalView: innerTerminal
        )
        rootContainer.addSubview(clippedBox)
        hostWindow.contentView = rootContainer
        hostWindow.layoutIfNeeded()
        clippedBox.layoutSubtreeIfNeeded()

        guard clippedBox.clipsToBounds,
              clippedBox.layer?.masksToBounds == true,
              innerTerminal.clipsToBounds,
              innerTerminal.layer?.masksToBounds == true,
              innerTerminal.frame == clippedBox.bounds
        else {
            try fail("ClippedTerminalContainerView failed strict clipping invariants (container.clips=\(clippedBox.clipsToBounds), masks=\(String(describing: clippedBox.layer?.masksToBounds)), termFrame=\(innerTerminal.frame), bounds=\(clippedBox.bounds))")
        }

        // Points outside clippedBox (e.g. above its top edge where the console header bar sits) MUST return nil!
        let aboveBoxPt = NSPoint(x: 300, y: clippedBox.frame.maxY + 12)
        let belowBoxPt = NSPoint(x: 300, y: clippedBox.frame.minY - 12)
        let insideBoxPt = NSPoint(x: 300, y: clippedBox.frame.midY)
        guard clippedBox.hitTest(aboveBoxPt) == nil,
              clippedBox.hitTest(belowBoxPt) == nil,
              clippedBox.hitTest(insideBoxPt) != nil
        else {
            try fail("ClippedTerminalContainerView.hitTest leaked outside its frame bounds!")
        }

        // 2. Verify orphaned mouseDragged sent directly to KnottyTerminalView without in-bounds mouseDown is ignored!
        guard innerTerminal.didBeginMouseDownInsideTerminal == false,
              innerTerminal.ignoredOrphanDragCount == 0
        else {
            try fail("Unexpected initial terminal drag state")
        }
        let orphanDrag = try makeMouseEvent(
            type: .leftMouseDragged,
            topLeftPoint: CGPoint(x: 300, y: 360),
            in: hostWindow
        )
        innerTerminal.mouseDragged(with: orphanDrag)
        guard innerTerminal.didBeginMouseDownInsideTerminal == false,
              innerTerminal.ignoredOrphanDragCount == 1
        else {
            try fail("Orphaned mouseDragged was NOT ignored by KnottyTerminalView (ignoredCount=\(innerTerminal.ignoredOrphanDragCount))!")
        }

        // Out-of-bounds mouseDown on KnottyTerminalView must NOT arm drag state either!
        let outOfBoundsDown = try makeMouseEvent(
            type: .leftMouseDown,
            topLeftPoint: CGPoint(x: 300, y: 120), // well above clippedBox
            in: hostWindow
        )
        innerTerminal.mouseDown(with: outOfBoundsDown)
        guard innerTerminal.didBeginMouseDownInsideTerminal == false else {
            try fail("Out-of-bounds mouseDown erroneously armed KnottyTerminalView drag tracking!")
        }

        // 3. Verify TaskDetailPanel, WorkspacePanel & CreateTaskPanel:
        //    - isMovableByWindowBackground == false
        //    - FirstMouseHostingView acceptsFirstMouse == true
        //    - Invisible NSTitlebarContainerView hidden so BOTH upper half (y=16) and lower half (y=36)
        //      of top-right × Close route straight into contentView and NEVER initiate window drag!
        let store = KnottyStore(autoStartDaemon: false)
        let uiState = KnottyUIState()
        uiState.isSnapshotMode = true
        guard let firstTask = store.tasks.first else {
            try fail("Demo store missing tasks for close-button hit-test verification")
        }

        let taskCtrl = TaskDetailPanelController(
            taskId: firstTask.id,
            initialTitle: firstTask.title,
            initialFrame: NSRect(x: -14000, y: -14000, width: 680, height: 580),
            store: store,
            uiState: uiState
        )
        let wsCtrl = WorkspacePanelController(store: store, uiState: uiState)
        let createCtrl = CreateTaskPanelController(store: store, uiState: uiState)
        defer {
            taskCtrl.closeWindow()
            wsCtrl.close()
            createCtrl.close()
        }
        wsCtrl.panel.setFrameOrigin(NSPoint(x: -13200, y: -14000))
        createCtrl.panel.setFrameOrigin(NSPoint(x: -12600, y: -14000))

        for (label, panel) in [
            ("TaskDetailPanel", taskCtrl.panel as NSWindow),
            ("WorkspacePanel", wsCtrl.panel as NSWindow),
            ("CreateTaskPanel", createCtrl.panel as NSWindow),
        ] {
            pumpSwiftUILayout(for: panel, duration: 0.28)
            guard panel.isMovableByWindowBackground == false else {
                try fail("\(label) must have isMovableByWindowBackground == false")
            }
            guard let contentView = panel.contentView, contentView.acceptsFirstMouse(for: nil) else {
                try fail("\(label).contentView must accept first mouse (FirstMouseHostingView)!")
            }
            guard panel.styleMask.contains(.titled), !panel.isExcludedFromWindowsMenu else {
                try fail("\(label) lost .titled or Windows-menu participation after hiding titlebar container!")
            }
            if let titlebarContainer = panel.standardWindowButton(.closeButton)?.superview?.superview,
               titlebarContainer !== contentView.superview
            {
                guard titlebarContainer.isHidden else {
                    try fail("\(label) still has visible NSTitlebarContainerView covering y=0..28!")
                }
            }
        }

        // Verify upper half (y=16) AND lower half (y=36) of TaskDetailPanel's top-right × Close button!
        let taskPanel = taskCtrl.panel
        taskPanel.orderFront(nil)
        pumpSwiftUILayout(for: taskPanel, duration: 0.15)
        guard let contentView = taskPanel.contentView, let themeFrame = contentView.superview else {
            try fail("TaskDetailPanel missing contentView or NSThemeFrame")
        }
        var dragStartedCount = 0
        var closeButtonFiredCount = 0
        taskPanel.onPerformWindowDrag = { _ in dragStartedCount += 1 }
        taskCtrl.windowState.onClose = { closeButtonFiredCount += 1 }

        // Top-right × button sits at right margin (680 - 16 - 14 = 650), vertical range y = 14..42
        let closeUpperPt = CGPoint(x: taskPanel.frame.width - 30, y: 16)
        let closeLowerPt = CGPoint(x: taskPanel.frame.width - 30, y: 36)

        for (index, (halfName, pt)) in [("upper (y=16)", closeUpperPt), ("lower (y=36)", closeLowerPt)].enumerated() {
            // Confirm NSThemeFrame.hitTest routes into contentView (NOT swallowed by NSTitlebarContainerView or NSThemeFrame!)
            let localInContent = contentView.isFlipped
                ? pt
                : CGPoint(x: pt.x, y: contentView.bounds.height - pt.y)
            let ptInThemeFrame = contentView.convert(localInContent, to: themeFrame)
            let ptInThemeSuper = themeFrame.superview?.convert(ptInThemeFrame, from: themeFrame) ?? ptInThemeFrame
            let hit = themeFrame.hitTest(ptInThemeSuper)
            guard let hit, hit === contentView || hit.isDescendant(of: contentView) else {
                try fail("TaskDetailPanel × Close \(halfName) hitTest was stolen by \(String(describing: hit)) instead of routing into contentView!")
            }

            // Confirm clicking × Close does NOT initiate window drag AND actually invokes the SwiftUI × button action!
            taskPanel.sendEvent(try makeMouseEvent(type: .leftMouseDown, topLeftPoint: pt, in: taskPanel))
            taskPanel.sendEvent(try makeMouseEvent(type: .leftMouseUp, topLeftPoint: pt, in: taskPanel))
            RunLoop.main.run(until: Date().addingTimeInterval(0.03))
            guard dragStartedCount == 0 else {
                try fail("TaskDetailPanel × Close \(halfName) erroneously triggered window drag!")
            }
            guard closeButtonFiredCount == index + 1 else {
                try fail("TaskDetailPanel × Close \(halfName) click was NOT delivered to SwiftUI × Close button (fired=\(closeButtonFiredCount), expected=\(index + 1))!")
            }
        }

        // Verify header drag sets isWindowDragInProgress and swallows stray leftMouseDragged / leftMouseUp!
        let headerCenter = CGPoint(x: taskPanel.headerDragRect.midX, y: taskPanel.headerDragRect.minY + 24)
        taskPanel.sendEvent(try makeLeftMouseDownEvent(topLeftPoint: headerCenter, in: taskPanel))
        guard dragStartedCount == 1, taskPanel.isWindowDragInProgress == true else {
            try fail("Expected header drag to set isWindowDragInProgress == true")
        }
        taskPanel.sendEvent(try makeMouseEvent(type: .leftMouseDragged, topLeftPoint: CGPoint(x: 300, y: 300), in: taskPanel))
        guard taskPanel.isWindowDragInProgress == true else {
            try fail("Expected stray leftMouseDragged to be swallowed while isWindowDragInProgress == true")
        }
        taskPanel.sendEvent(try makeMouseEvent(type: .leftMouseUp, topLeftPoint: CGPoint(x: 300, y: 300), in: taskPanel))
        guard taskPanel.isWindowDragInProgress == false else {
            try fail("Expected stray leftMouseUp to reset isWindowDragInProgress == false")
        }
    }
}
