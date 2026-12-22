import AppKit
import KnottyCore

// MARK: - Deterministic Native Window Cycling (`⌘~` / `⌘\`` & `⌘⇧\``)

@MainActor
enum AppWindowCycler {
    /// Returns all visible, non-minimized regular Knotty windows eligible for `⌘\`` / `⌘~` cycling,
    /// explicitly excluding the floating edge braided cord (`FloatingKnotPanel`), hidden windows,
    /// and any window opted out of the Window menu or `.ignoresCycle`.
    /// Sorted stably by `windowNumber` so repeated `⌘\`` presses traverse every open window in
    /// order (A -> B -> C -> A) instead of ping-ponging between the top two windows.
    static func cyclableWindows(from windows: [NSWindow] = NSApp.windows) -> [NSWindow] {
        windows
            .filter { win in
                win.isVisible
                    && !win.isMiniaturized
                    && !win.isExcludedFromWindowsMenu
                    && win.canBecomeKey
                    && !(win is FloatingKnotPanel)
                    && !win.collectionBehavior.contains(.ignoresCycle)
            }
            .sorted { a, b in
                a.windowNumber < b.windowNumber
            }
    }

    /// Advances keyboard focus to the next (or previous when `reverse == true`) visible Knotty window.
    @discardableResult
    static func cycleVisibleWindows(
        reverse: Bool = false,
        from windows: [NSWindow] = NSApp.windows,
        currentKey: NSWindow? = NSApp.keyWindow
    ) -> NSWindow? {
        let candidates = cyclableWindows(from: windows)
        guard !candidates.isEmpty else { return nil }

        let currentIndex = currentKey.flatMap { key in
            candidates.firstIndex(where: { $0 === key })
        }
        guard let nextIdx = computeNextWindowCycleIndex(
            currentIndex: currentIndex,
            count: candidates.count,
            reverse: reverse
        ) else {
            return nil
        }

        let target = candidates[nextIdx]
        if target.isVisible {
            target.makeKeyAndOrderFront(nil)
        }
        return target
    }
}

// MARK: - Guaranteed App / Window Command Shortcuts (Works Even While SwiftTerm Is Focused)

@MainActor
enum WindowShortcutHandler {
    /// ANSI Grave Accent / Tilde (`\` / `~`) hardware key code — matches `⌘\`` and `⌘~`
    /// reliably across US, Chinese (PingFang / Pinyin where char may be `·`), and international layouts.
    static let graveTildeKeyCode: UInt16 = 50

    /// Intercepts core macOS window/app shortcuts in `NSWindow.sendEvent(_:)` BEFORE `SwiftTerm`
    /// or child views can swallow them:
    /// - `⌘\`` / `⌘~` & `⌘⇧\``: cycles visible Knotty windows via `AppWindowCycler`
    /// - `⌘W`: closes the current window (`performClose`)
    /// - `⌘N`: opens the standalone New Task window (`onNewTaskShortcut`)
    /// - `⌘M`: minimizes the current window to Dock (`performMiniaturize`)
    /// - `⌘H`: hides Knotty (`NSApp.hide`)
    /// - `⌘Q`: terminates Knotty (`NSApp.terminate`)
    @discardableResult
    static func handleKeyDownIfNeeded(
        window: NSWindow,
        event: NSEvent,
        onNewTaskShortcut: (() -> Void)? = nil
    ) -> Bool {
        guard event.type == .keyDown else { return false }
        let mods = event.modifierFlags.intersection([.command, .option, .control, .shift])
        guard mods.contains(.command), !mods.contains(.control), !mods.contains(.option) else {
            return false
        }

        // ⌘` / ⌘~ (forward) and ⌘⇧` (reverse) window cycling
        if event.keyCode == Self.graveTildeKeyCode && (mods == .command || mods == [.command, .shift]) {
            AppWindowCycler.cycleVisibleWindows(
                reverse: mods.contains(.shift),
                currentKey: window
            )
            return true
        }

        guard mods == .command else { return false }
        guard let key = event.charactersIgnoringModifiers?.lowercased() else {
            return false
        }

        switch key {
        case "w":
            window.performClose(nil)
            return true
        case "n":
            guard let onNewTaskShortcut else { return false }
            onNewTaskShortcut()
            return true
        case "m":
            guard window.styleMask.contains(.miniaturizable) else { return false }
            window.performMiniaturize(nil)
            return true
        case "h":
            NSApp.hide(nil)
            return true
        case "q":
            NSApp.terminate(nil)
            return true
        default:
            return false
        }
    }
}
